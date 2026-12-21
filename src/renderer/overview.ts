import * as layout from '../core/layout/index.ts';
import type { DropTarget, Layout, TabId, TabRect, WorkspaceId, WorkspacesState } from '../core/layout/index.ts';
import type { OverviewPayload, PageResult } from '../shared/shell-api.ts';
import { matchesQuery } from './tab-search.ts';

const PADDING = 32;
const MIN_SCALE = 0.1;
const MAX_SCALE = 0.5;
/** Space between workspaces, in unscaled px (like niri's overview, they read as separate rows). */
const ROW_GAP = 96;
/** A press on a tile becomes a drag once the pointer moves this far (else it's a click). */
const DRAG_THRESHOLD_PX = 5;
/** Dragging within this distance of the overview's edges pans it that way. */
const DRAG_EDGE_PX = 40;
const DRAG_EDGE_SPEED_PX = 12;
/** Same curve as the main-process animator (easeOutCubic). */
const EASING = 'cubic-bezier(0.215, 0.61, 0.355, 1)';

/** One workspace as drawn: its own strip, at `y` in the overview's coordinates. */
interface Row {
  readonly id: WorkspaceId;
  readonly y: number;
  readonly layout: Layout;
}

/**
 * Zoomed-out view of every workspace, stacked top to bottom like niri's overview, drawn from
 * snapshots only. Selection runs on a copy of the workspaces using the same engine as main, so
 * the keys move exactly like Mod+H/J/K/L would (J/K going on to the next workspace at a column's
 * end).
 */
export class Overview {
  readonly #root: HTMLElement;
  readonly #strip: HTMLElement;
  readonly #title: HTMLElement;
  readonly #url: HTMLElement;
  readonly #search: HTMLInputElement;
  readonly #onPick: (workspaceId: WorkspaceId, tabId: TabId | null) => void;
  readonly #tiles = new Map<TabId, HTMLElement>();
  /** The placeholder of each empty workspace (the trailing one, or an emptied active one). */
  readonly #empties = new Map<WorkspaceId, HTMLElement>();
  #payload: OverviewPayload | undefined;
  #rows: Row[] = [];
  #selection: WorkspacesState | undefined;
  #scale = 1;
  #tx = 0;
  #ty = 0;
  #closing = false;
  /** Search query; tiles that don't match are dimmed and skipped by the arrows. */
  #query = '';
  readonly #onMove: (tabId: TabId, workspaceId: WorkspaceId, target: DropTarget) => void;
  readonly #onCloseTab: (tabId: TabId) => void;
  readonly #searchPages: (query: string) => Promise<PageResult[]>;
  readonly #openUrl: (url: string) => void;
  /** Bookmarks and history pages found by the search, listed under the field. */
  readonly #results: HTMLElement;
  #pages: PageResult[] = [];
  /** The selected page in that list; undefined while a tile is selected. */
  #pageIndex: number | undefined;
  /** Ignores answers to searches typed over since. */
  #searchToken = 0;
  /** A tile pressed with the left button: a click, or a drag once it moves. */
  #press:
    | { readonly tabId: TabId; readonly tile: HTMLElement; readonly x: number; readonly y: number; dragging: boolean; drop: { workspaceId: WorkspaceId; target: DropTarget } | undefined }
    | undefined;
  /** Where a dragged tile would land: a bar in a gap (strip coordinates). */
  readonly #marker: HTMLElement;

  constructor(
    root: HTMLElement,
    onPick: (workspaceId: WorkspaceId, tabId: TabId | null) => void,
    onMove: (tabId: TabId, workspaceId: WorkspaceId, target: DropTarget) => void,
    onCloseTab: (tabId: TabId) => void,
    searchPages: (query: string) => Promise<PageResult[]>,
    openUrl: (url: string) => void,
  ) {
    this.#root = root;
    this.#strip = root.querySelector<HTMLElement>('.ov-strip')!;
    this.#title = root.querySelector<HTMLElement>('.ov-title')!;
    this.#url = root.querySelector<HTMLElement>('.ov-url')!;
    this.#search = root.querySelector<HTMLInputElement>('.ov-search')!;
    this.#onPick = onPick;
    this.#onMove = onMove;
    this.#onCloseTab = onCloseTab;
    this.#searchPages = searchPages;
    this.#openUrl = openUrl;
    this.#results = document.createElement('div');
    this.#results.className = 'ov-results';
    this.#results.hidden = true;
    root.append(this.#results);
    this.#marker = document.createElement('div');
    this.#marker.className = 'ov-marker';
    this.#root.addEventListener('pointermove', (event) => this.#dragMove(event));
    this.#root.addEventListener('pointerup', (event) => this.#release(event));
    this.#root.addEventListener('pointercancel', () => this.#endPress());
    this.#search.addEventListener('input', () => this.#setQuery(this.#search.value));
    window.addEventListener('resize', () => {
      if (this.isOpen && !this.#closing) this.#fit(false);
    });
  }

  get isOpen(): boolean {
    return this.#payload !== undefined;
  }

  open(payload: OverviewPayload): void {
    this.#payload = payload;
    this.#selection = payload.workspaces;
    this.#closing = false;
    const rowH = payload.viewportH + ROW_GAP;
    this.#rows = payload.workspaces.workspaces.map((ws, index) => ({
      id: ws.id,
      y: index * rowH,
      layout: layout.computeLayout(ws.layout, payload.viewportW, payload.viewportH, payload.gap),
    }));
    this.#render(payload);

    // Start exactly where the live views were, then zoom out.
    this.#setTransform(-payload.viewOffset, -this.#rowY(activeId(payload.workspaces)), 1, false);
    this.#root.hidden = false;
    this.#strip.getBoundingClientRect(); // commit the start transform before transitioning
    this.#fit(true, true);
    this.#select(payload.workspaces);
    this.#query = '';
    this.#search.value = '';
    this.#search.hidden = true;
    if (payload.startSearch) this.startSearch();
  }

  /**
   * Redraws with new workspaces (a tile moved or closed) where the overview is, without zooming:
   * `tabId` becomes the selection (or the current one stays, if it still exists).
   */
  update(payload: OverviewPayload, tabId: TabId | null): void {
    if (!this.#payload || this.#closing) return;
    const keep = tabId ?? this.#selectedTab();
    this.#payload = payload;
    const rowH = payload.viewportH + ROW_GAP;
    this.#rows = payload.workspaces.workspaces.map((ws, index) => ({
      id: ws.id,
      y: index * rowH,
      layout: layout.computeLayout(ws.layout, payload.viewportW, payload.viewportH, payload.gap),
    }));
    this.#render(payload);
    const exists = keep !== undefined && layout.findTabWorkspace(payload.workspaces, keep) !== undefined;
    this.#setQuery(this.#query);
    this.#select(exists ? layout.focusTabAnywhere(payload.workspaces, keep) : payload.workspaces);
  }

  /** Shows the search field and puts the cursor in it (Mod+/, or `/` inside the overview). */
  startSearch(): void {
    if (!this.isOpen || this.#closing) return;
    this.#search.hidden = false;
    this.#search.focus();
    this.#search.select();
  }

  /**
   * Zooms back in on the selection (or where it started if `cancel`), then picks it; with
   * `openUrl`, opens that page in a new column once back.
   */
  close(cancel = false, openUrl?: string): void {
    const payload = this.#payload;
    if (!payload || this.#closing) return;
    this.#closing = true;
    this.#search.blur();
    this.#search.hidden = true;
    this.#showPages([]);
    const target = cancel ? payload.workspaces : this.#selection!;
    const workspaceId = activeId(target);
    const id = layout.focusedTabId(layout.activeLayout(target)) ?? null;
    const { scrollOffset } = layout.computeLayout(layout.activeLayout(target), payload.viewportW, payload.viewportH, payload.gap);
    this.#setTransform(-scrollOffset, -this.#rowY(workspaceId), 1, true);
    setTimeout(() => {
      this.#root.hidden = true;
      this.#endPress();
      this.#strip.replaceChildren();
      this.#tiles.clear();
      this.#empties.clear();
      this.#payload = this.#selection = undefined;
      this.#rows = [];
      this.#onPick(workspaceId, id);
      if (openUrl !== undefined) this.#openUrl(openUrl);
    }, payload.animationMs + 20);
  }

  /** Handles a keydown while open; returns true if it was consumed. */
  handleKey(event: KeyboardEvent): boolean {
    if (!this.#selection || this.#closing) return false;
    if (document.activeElement === this.#search) return this.#handleSearchKey(event);
    if (event.altKey || event.metaKey || event.ctrlKey) return false;
    if (event.key === '/') {
      this.startSearch();
      return true;
    }
    const strip = (op: (state: layout.LayoutState) => layout.LayoutState) => (state: WorkspacesState) => layout.updateActive(state, op);
    const moves: Record<string, (state: WorkspacesState) => WorkspacesState> = {
      ArrowLeft: strip(layout.focusLeft),
      KeyH: strip(layout.focusLeft),
      ArrowRight: strip(layout.focusRight),
      KeyL: strip(layout.focusRight),
      ArrowUp: layout.focusTabOrWorkspaceUp,
      KeyK: layout.focusTabOrWorkspaceUp,
      ArrowDown: layout.focusTabOrWorkspaceDown,
      KeyJ: layout.focusTabOrWorkspaceDown,
      PageUp: layout.focusWorkspaceUp,
      PageDown: layout.focusWorkspaceDown,
    };
    const move = moves[event.code];
    if (move) {
      this.#select(move(this.#selection));
      return true;
    }
    if (event.key === 'Enter') {
      this.close();
      return true;
    }
    if (event.key === 'Escape') {
      this.close(true);
      return true;
    }
    return false;
  }

  /**
   * Keys while typing a search: letters go into the field; arrows / Tab step through matching
   * tabs; Enter opens the selected match; Escape clears the query, then closes the overview.
   */
  #handleSearchKey(event: KeyboardEvent): boolean {
    if (event.isComposing) return false;
    const back = event.key === 'ArrowLeft' || event.key === 'ArrowUp' || (event.key === 'Tab' && event.shiftKey);
    const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown' || (event.key === 'Tab' && !event.shiftKey);
    if (back || forward) {
      this.#step(back ? -1 : 1);
      return true;
    }
    if (event.key === 'Enter') {
      const page = this.#pageIndex === undefined ? undefined : this.#pages[this.#pageIndex];
      if (page) this.close(true, page.url);
      else if (this.#matches().includes(this.#selectedTab() ?? '')) this.close();
      return true;
    }
    if (event.key === 'Escape') {
      if (this.#query) {
        this.#search.value = '';
        this.#setQuery('');
      } else {
        this.close(true);
      }
      return true;
    }
    return false;
  }

  #selectedTab(): TabId | undefined {
    return this.#selection && layout.focusedTabId(layout.activeLayout(this.#selection));
  }

  /** Tabs matching the query, in order: workspace by workspace, column by column, top to bottom. */
  #matches(): TabId[] {
    const payload = this.#payload;
    if (!payload) return [];
    return this.#rows
      .flatMap((row) => row.layout.tabs.map((rect) => rect.tabId))
      .filter((id) => matchesQuery(this.#query, payload.tabs[id]?.title ?? '', payload.tabs[id]?.url ?? ''));
  }

  #setQuery(query: string): void {
    this.#query = query;
    const matches = this.#matches();
    const matching = new Set(matches);
    const searching = query.trim() !== '';
    for (const [id, tile] of this.#tiles) tile.classList.toggle('dim', searching && !matching.has(id));
    for (const empty of this.#empties.values()) empty.classList.toggle('dim', searching);
    const selected = this.#selectedTab();
    if (this.#selection && matches.length > 0 && (selected === undefined || !matching.has(selected))) {
      this.#select(layout.focusTabAnywhere(this.#selection, matches[0]!));
    }
    // Bookmarks and history pages not open in a tab, listed under the field.
    const token = ++this.#searchToken;
    if (!searching) {
      this.#showPages([]);
      return;
    }
    void this.#searchPages(query).then((pages) => {
      if (token !== this.#searchToken || !this.isOpen || this.#closing) return;
      this.#showPages(pages);
      // No open tab matches: start on the first page found, so Enter opens it.
      if (matches.length === 0 && pages.length > 0) this.#selectPage(0);
    });
  }

  #showPages(pages: PageResult[]): void {
    this.#pages = pages;
    this.#pageIndex = undefined;
    this.#results.hidden = pages.length === 0;
    this.#results.replaceChildren(
      ...pages.map((page, index) => {
        const row = document.createElement('div');
        row.className = 'ov-result';
        const icon = document.createElement('span');
        icon.className = 'ov-result-icon';
        icon.textContent = page.bookmarked ? '★' : '↺';
        const title = document.createElement('span');
        title.className = 'ov-result-title';
        title.textContent = page.title || hostOf(page.url) || page.url;
        const url = document.createElement('span');
        url.className = 'ov-result-url';
        url.textContent = page.url.replace(/^https?:\/\//, '');
        row.append(icon, title, url);
        row.addEventListener('mousedown', (event) => event.preventDefault()); // keep the search field focused
        row.addEventListener('click', () => !this.#closing && this.close(true, page.url));
        row.addEventListener('mouseenter', () => this.#selectPage(index));
        return row;
      }),
    );
  }

  /** Selects a page in the list (no tile selected meanwhile). */
  #selectPage(index: number): void {
    this.#pageIndex = index;
    [...this.#results.children].forEach((row, i) => row.classList.toggle('selected', i === index));
    for (const tile of this.#tiles.values()) tile.classList.remove('selected');
    this.#title.textContent = this.#pages[index]?.title ?? '';
    this.#url.textContent = this.#pages[index]?.url ?? '';
  }

  /** Moves the selection to the previous / next matching tab, wrapping around. */
  /** Moves the selection to the previous / next match, wrapping around: open tabs first, then the pages found. */
  #step(direction: 1 | -1): void {
    const matches = this.#matches();
    const total = matches.length + this.#pages.length;
    if (!this.#selection || total === 0) return;
    const current = this.#pageIndex !== undefined ? matches.length + this.#pageIndex : matches.indexOf(this.#selectedTab() ?? '');
    const next = current === -1 ? (direction > 0 ? 0 : total - 1) : (current + direction + total) % total;
    if (next < matches.length) {
      this.#pageIndex = undefined;
      [...this.#results.children].forEach((row) => row.classList.remove('selected'));
      this.#select(layout.focusTabAnywhere(this.#selection, matches[next]!));
    } else {
      this.#selectPage(next - matches.length);
    }
  }

  #render(payload: OverviewPayload): void {
    this.#tiles.clear();
    this.#empties.clear();
    const children: HTMLElement[] = [];
    for (const row of this.#rows) {
      const name = payload.workspaces.workspaces.find((ws) => ws.id === row.id)?.name;
      if (name !== undefined) {
        const label = document.createElement('div');
        label.className = 'ov-row-label';
        label.textContent = name;
        Object.assign(label.style, { left: `${payload.gap}px`, top: `${row.y - ROW_GAP / 2}px` });
        children.push(label);
      }
      if (row.layout.tabs.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'ov-empty';
        Object.assign(empty.style, {
          left: `${payload.gap}px`,
          top: `${row.y + payload.gap}px`,
          width: `${payload.viewportW - 2 * payload.gap}px`,
          height: `${payload.viewportH - 2 * payload.gap}px`,
        });
        empty.textContent = 'Empty workspace';
        empty.addEventListener('click', () => this.#pick((state) => focusWorkspaceById(state, row.id)));
        this.#empties.set(row.id, empty);
        children.push(empty);
        continue;
      }
      for (const rect of row.layout.tabs) children.push(this.#renderTile(payload, row, rect));
    }
    this.#strip.replaceChildren(...children);
  }

  #renderTile(payload: OverviewPayload, row: Row, rect: TabRect): HTMLElement {
    const tile = document.createElement('div');
    tile.className = 'ov-tile';
    Object.assign(tile.style, {
      left: `${rect.x}px`,
      top: `${row.y + rect.y}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    });
    const info = payload.tabs[rect.tabId];
    if (info?.snapshot) {
      const img = document.createElement('img');
      img.src = info.snapshot;
      img.alt = '';
      img.draggable = false;
      tile.append(img);
    } else {
      const placeholder = document.createElement('div');
      placeholder.className = 'ov-placeholder';
      placeholder.textContent = hostOf(info?.url ?? '') || info?.title || 'New tab';
      tile.append(placeholder);
    }
    tile.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || this.#closing) return;
      event.preventDefault();
      try {
        this.#root.setPointerCapture(event.pointerId); // keep getting moves outside the tile
      } catch {
        // the pointer is already gone: the release still arrives on the root
      }
      this.#press = { tabId: rect.tabId, tile, x: event.clientX, y: event.clientY, dragging: false, drop: undefined };
    });
    // Middle click closes the tab, as on tabs in other browsers.
    tile.addEventListener('auxclick', (event) => {
      if (event.button === 1 && !this.#closing) this.#onCloseTab(rect.tabId);
    });
    tile.addEventListener('mousedown', (event) => {
      if (event.button === 1) event.preventDefault(); // no autoscroll
    });
    this.#tiles.set(rect.tabId, tile);
    return tile;
  }

  /** A pressed tile follows the pointer once it moved a little; the marker shows where it would land. */
  #dragMove(event: PointerEvent): void {
    const press = this.#press;
    const payload = this.#payload;
    if (!press || !payload) return;
    const dx = event.clientX - press.x;
    const dy = event.clientY - press.y;
    if (!press.dragging) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      press.dragging = true;
      press.tile.classList.add('dragging');
      this.#strip.append(this.#marker);
    }
    // Near an edge: pan that way, to reach workspaces and columns out of sight.
    const box = this.#root.getBoundingClientRect();
    const { areaH } = this.#area();
    const panX = event.clientX - box.left < DRAG_EDGE_PX ? 1 : box.right - event.clientX < DRAG_EDGE_PX ? -1 : 0;
    const panY = event.clientY - box.top < DRAG_EDGE_PX ? 1 : box.top + areaH - event.clientY < DRAG_EDGE_PX ? -1 : 0;
    if (panX !== 0 || panY !== 0) {
      this.#tx = this.#clampPan(this.#tx + panX * DRAG_EDGE_SPEED_PX, 'x');
      this.#ty = this.#clampPan(this.#ty + panY * DRAG_EDGE_SPEED_PX, 'y');
      this.#setTransform(this.#tx, this.#ty, this.#scale, false);
    }
    press.tile.style.transform = `translate(${dx / this.#scale}px, ${dy / this.#scale}px)`;

    // The workspace row and the spot within it under the pointer, in strip coordinates.
    const x = (event.clientX - box.left - this.#tx) / this.#scale;
    const y = (event.clientY - box.top - this.#ty) / this.#scale;
    const rowH = payload.viewportH + ROW_GAP;
    const row = this.#rows[Math.min(this.#rows.length - 1, Math.max(0, Math.floor((y + ROW_GAP / 2) / rowH)))]!;
    for (const [id, empty] of this.#empties) empty.classList.toggle('drop', id === row.id);
    if (row.layout.tabs.length === 0) {
      press.drop = { workspaceId: row.id, target: { kind: 'column', index: 0 } };
      this.#marker.hidden = true;
      return;
    }
    const target = layout.dropTarget(row.layout, x, y - row.y);
    press.drop = { workspaceId: row.id, target };
    const marker = layout.dropMarker(row.layout, target, payload.viewportH, payload.gap, 6 / this.#scale);
    this.#marker.hidden = false;
    Object.assign(this.#marker.style, { left: `${marker.x}px`, top: `${row.y + marker.y}px`, width: `${marker.width}px`, height: `${marker.height}px` });
  }

  /** Releasing a tile: drop it where the marker was, or (it never moved) pick it like a click. */
  #release(event: PointerEvent): void {
    const press = this.#press;
    if (!press || event.button !== 0) return;
    this.#endPress();
    if (!press.dragging) this.#pick((state) => layout.focusTabAnywhere(state, press.tabId));
    else if (press.drop) this.#onMove(press.tabId, press.drop.workspaceId, press.drop.target);
  }

  #endPress(): void {
    const press = this.#press;
    this.#press = undefined;
    if (!press) return;
    press.tile.classList.remove('dragging');
    press.tile.style.transform = '';
    this.#marker.remove();
    for (const empty of this.#empties.values()) empty.classList.remove('drop');
  }

  /** A click: select, then zoom in on it. */
  #pick(op: (state: WorkspacesState) => WorkspacesState): void {
    if (!this.#selection || this.#closing) return;
    this.#select(op(this.#selection));
    this.close();
  }

  #select(state: WorkspacesState): void {
    this.#selection = state;
    const id = layout.focusedTabId(layout.activeLayout(state));
    const workspace = activeId(state);
    for (const [tabId, tile] of this.#tiles) tile.classList.toggle('selected', tabId === id);
    for (const [wsId, empty] of this.#empties) empty.classList.toggle('selected', id === undefined && wsId === workspace);
    const info = id === undefined ? undefined : this.#payload?.tabs[id];
    this.#title.textContent = id === undefined ? 'Empty workspace' : info?.title || 'New tab';
    this.#url.textContent = info?.url ?? '';
    this.#revealSelected(true);
  }

  #rowY(id: WorkspaceId): number {
    return this.#rows.find((row) => row.id === id)?.y ?? 0;
  }

  /** Width of the widest workspace strip; height of the whole stack. */
  #contentSize(): { width: number; height: number } {
    const payload = this.#payload!;
    const width = Math.max(1, ...this.#rows.map((row) => row.layout.stripWidth));
    const height = this.#rows.length * (payload.viewportH + ROW_GAP) - ROW_GAP;
    return { width, height };
  }

  /**
   * Scales so the widest strip and one workspace fit (clamped), then either centers the stack or,
   * if it's still too big, pans so the region the live views showed is in the middle.
   */
  #fit(animate: boolean, fromViewport = false): void {
    const payload = this.#payload!;
    const { areaW, areaH } = this.#area();
    const { width } = this.#contentSize();
    const scale = clamp(Math.min((areaW - 2 * PADDING) / width, (areaH - 2 * PADDING) / payload.viewportH), MIN_SCALE, MAX_SCALE);

    this.#scale = scale;
    if (fromViewport) {
      this.#tx = areaW / 2 - (payload.viewOffset + payload.viewportW / 2) * scale;
      this.#ty = areaH / 2 - (this.#rowY(activeId(payload.workspaces)) + payload.viewportH / 2) * scale;
    }
    this.#tx = this.#clampPan(this.#tx, 'x');
    this.#ty = this.#clampPan(this.#ty, 'y');
    this.#revealSelected(animate);
  }

  /** Pans as little as possible to keep the selected tile (or empty workspace) inside the padded area. */
  #revealSelected(animate: boolean): void {
    const selection = this.#selection;
    const payload = this.#payload;
    if (selection && payload) {
      const { areaW, areaH } = this.#area();
      const rowY = this.#rowY(activeId(selection));
      const id = layout.focusedTabId(layout.activeLayout(selection));
      const rect = this.#rows.find((row) => row.id === activeId(selection))?.layout.tabs.find((r) => r.tabId === id);
      const box = rect
        ? { x: rect.x, y: rowY + rect.y, width: rect.width, height: rect.height }
        : { x: payload.gap, y: rowY + payload.gap, width: payload.viewportW - 2 * payload.gap, height: payload.viewportH - 2 * payload.gap };
      const left = box.x * this.#scale + this.#tx;
      const right = (box.x + box.width) * this.#scale + this.#tx;
      if (left < PADDING) this.#tx += PADDING - left;
      else if (right > areaW - PADDING) this.#tx -= right - (areaW - PADDING);
      const top = box.y * this.#scale + this.#ty;
      const bottom = (box.y + box.height) * this.#scale + this.#ty;
      if (top < PADDING) this.#ty += PADDING - top;
      else if (bottom > areaH - PADDING) this.#ty -= bottom - (areaH - PADDING);
      this.#tx = this.#clampPan(this.#tx, 'x');
      this.#ty = this.#clampPan(this.#ty, 'y');
    }
    this.#setTransform(this.#tx, this.#ty, this.#scale, animate);
  }

  /** Centers content smaller than the area on that axis; otherwise keeps its ends within the padding. */
  #clampPan(t: number, axis: 'x' | 'y'): number {
    const { areaW, areaH } = this.#area();
    const area = axis === 'x' ? areaW : areaH;
    const size = this.#contentSize();
    const content = (axis === 'x' ? size.width : size.height) * this.#scale;
    if (content <= area - 2 * PADDING) return (area - content) / 2;
    return clamp(t, area - PADDING - content, PADDING);
  }

  #area(): { areaW: number; areaH: number } {
    return { areaW: this.#root.clientWidth, areaH: this.#root.clientHeight - labelHeight(this.#root) };
  }

  #setTransform(tx: number, ty: number, scale: number, animate: boolean): void {
    const ms = this.#payload?.animationMs ?? 0;
    this.#strip.style.transition = animate && ms > 0 ? `transform ${ms}ms ${EASING}` : 'none';
    this.#strip.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
    // Keeps borders/outlines a constant on-screen width regardless of zoom.
    this.#strip.style.setProperty('--ov-scale', String(scale));
  }
}

function activeId(state: WorkspacesState): WorkspaceId {
  return state.workspaces[state.active]!.id;
}

function focusWorkspaceById(state: WorkspacesState, id: WorkspaceId): WorkspacesState {
  const index = state.workspaces.findIndex((ws) => ws.id === id);
  return index === -1 ? state : layout.focusWorkspace(state, index);
}

function labelHeight(root: HTMLElement): number {
  return root.querySelector<HTMLElement>('.ov-label')?.offsetHeight ?? 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}
