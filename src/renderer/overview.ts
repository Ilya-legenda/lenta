import * as layout from '../core/layout/index.ts';
import type { Layout, LayoutState, TabId, TabRect } from '../core/layout/index.ts';
import type { OverviewPayload } from '../shared/shell-api.ts';
import { matchesQuery } from './tab-search.ts';

const PADDING = 32;
const MIN_SCALE = 0.1;
const MAX_SCALE = 0.5;
/** Same curve as the main-process animator (easeOutCubic). */
const EASING = 'cubic-bezier(0.215, 0.61, 0.355, 1)';

/**
 * Zoomed-out view of the whole strip, drawn from snapshots only. Selection runs on a copy of the
 * layout state using the same engine as main, so arrows move exactly like Mod+H/J/K/L would.
 */
export class Overview {
  readonly #root: HTMLElement;
  readonly #strip: HTMLElement;
  readonly #title: HTMLElement;
  readonly #url: HTMLElement;
  readonly #search: HTMLInputElement;
  readonly #onPick: (id: TabId) => void;
  readonly #tiles = new Map<TabId, HTMLElement>();
  #payload: OverviewPayload | undefined;
  #layout: Layout | undefined;
  #selection: LayoutState | undefined;
  #scale = 1;
  #tx = 0;
  #ty = 0;
  #closing = false;
  /** Search query; tiles that don't match are dimmed and skipped by the arrows. */
  #query = '';

  constructor(root: HTMLElement, onPick: (id: TabId) => void) {
    this.#root = root;
    this.#strip = root.querySelector<HTMLElement>('.ov-strip')!;
    this.#title = root.querySelector<HTMLElement>('.ov-title')!;
    this.#url = root.querySelector<HTMLElement>('.ov-url')!;
    this.#search = root.querySelector<HTMLInputElement>('.ov-search')!;
    this.#onPick = onPick;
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
    this.#selection = payload.state;
    this.#closing = false;
    this.#layout = layout.computeLayout(payload.state, payload.viewportW, payload.viewportH, payload.gap);
    this.#renderTiles(payload, this.#layout);

    // Start exactly where the live views were, then zoom out.
    this.#setTransform(-payload.viewOffset, 0, 1, false);
    this.#root.hidden = false;
    this.#strip.getBoundingClientRect(); // commit the start transform before transitioning
    this.#fit(true, true);
    this.#select(payload.state);
    this.#query = '';
    this.#search.value = '';
    this.#search.hidden = true;
    if (payload.startSearch) this.startSearch();
  }

  /** Shows the search field and puts the cursor in it (Mod+/, or `/` inside the overview). */
  startSearch(): void {
    if (!this.isOpen || this.#closing) return;
    this.#search.hidden = false;
    this.#search.focus();
    this.#search.select();
  }

  /** Zooms back in on the selection (or the originally focused tab if `cancel`), then picks it. */
  close(cancel = false): void {
    const payload = this.#payload;
    if (!payload || this.#closing) return;
    this.#closing = true;
    this.#search.blur();
    this.#search.hidden = true;
    const target = cancel ? payload.state : this.#selection!;
    const id = layout.focusedTabId(target);
    const { scrollOffset } = layout.computeLayout(target, payload.viewportW, payload.viewportH, payload.gap);
    this.#setTransform(-scrollOffset, 0, 1, true);
    setTimeout(() => {
      this.#root.hidden = true;
      this.#strip.replaceChildren();
      this.#tiles.clear();
      this.#payload = this.#layout = this.#selection = undefined;
      if (id !== undefined) this.#onPick(id);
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
    const moves: Record<string, (state: LayoutState) => LayoutState> = {
      ArrowLeft: layout.focusLeft,
      KeyH: layout.focusLeft,
      ArrowRight: layout.focusRight,
      KeyL: layout.focusRight,
      ArrowUp: layout.focusUp,
      KeyK: layout.focusUp,
      ArrowDown: layout.focusDown,
      KeyJ: layout.focusDown,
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
      const id = this.#selection && layout.focusedTabId(this.#selection);
      if (id !== undefined && this.#matches().includes(id)) this.close();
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

  /** Tabs matching the query, in strip order (column by column, top to bottom). */
  #matches(): TabId[] {
    const payload = this.#payload;
    if (!payload || !this.#layout) return [];
    return this.#layout.tabs
      .map((rect) => rect.tabId)
      .filter((id) => matchesQuery(this.#query, payload.tabs[id]?.title ?? '', payload.tabs[id]?.url ?? ''));
  }

  #setQuery(query: string): void {
    this.#query = query;
    const matches = this.#matches();
    const matching = new Set(matches);
    for (const [id, tile] of this.#tiles) tile.classList.toggle('dim', query.trim() !== '' && !matching.has(id));
    const selected = this.#selection && layout.focusedTabId(this.#selection);
    if (this.#selection && matches.length > 0 && (selected === undefined || !matching.has(selected))) {
      this.#select(layout.focusTab(this.#selection, matches[0]!));
    }
  }

  /** Moves the selection to the previous / next matching tab, wrapping around. */
  #step(direction: 1 | -1): void {
    const matches = this.#matches();
    if (!this.#selection || matches.length === 0) return;
    const current = matches.indexOf(layout.focusedTabId(this.#selection) ?? '');
    const next = current === -1 ? (direction > 0 ? 0 : matches.length - 1) : (current + direction + matches.length) % matches.length;
    this.#select(layout.focusTab(this.#selection, matches[next]!));
  }

  #renderTiles(payload: OverviewPayload, computed: Layout): void {
    this.#tiles.clear();
    this.#strip.replaceChildren(
      ...computed.tabs.map((rect) => {
        const tile = document.createElement('div');
        tile.className = 'ov-tile';
        Object.assign(tile.style, {
          left: `${rect.x}px`,
          top: `${rect.y}px`,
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
        tile.addEventListener('click', () => {
          if (!this.#selection || this.#closing) return;
          this.#select(layout.focusTab(this.#selection, rect.tabId));
          this.close();
        });
        this.#tiles.set(rect.tabId, tile);
        return tile;
      }),
    );
  }

  #select(state: LayoutState): void {
    this.#selection = state;
    const id = layout.focusedTabId(state);
    for (const [tabId, tile] of this.#tiles) tile.classList.toggle('selected', tabId === id);
    const info = id === undefined ? undefined : this.#payload?.tabs[id];
    this.#title.textContent = info?.title || 'New tab';
    this.#url.textContent = info?.url ?? '';
    this.#revealSelected(true);
  }

  /**
   * Scales the strip to fit (clamped), centers it vertically, and horizontally either centers it
   * or, if still too wide, pans so the current viewport region is in the middle.
   */
  #fit(animate: boolean, fromViewport = false): void {
    const payload = this.#payload!;
    const computed = this.#layout!;
    const areaW = this.#root.clientWidth;
    const areaH = this.#root.clientHeight - labelHeight(this.#root);
    const stripW = Math.max(computed.stripWidth, 1);
    const scale = clamp(Math.min((areaW - 2 * PADDING) / stripW, (areaH - 2 * PADDING) / payload.viewportH), MIN_SCALE, MAX_SCALE);

    this.#scale = scale;
    this.#ty = (areaH - payload.viewportH * scale) / 2;
    if (fromViewport) this.#tx = areaW / 2 - (payload.viewOffset + payload.viewportW / 2) * scale;
    this.#tx = this.#clampPan(this.#tx);
    this.#revealSelected(animate);
  }

  /** Pans as little as possible to keep the selected tile inside the padded area. */
  #revealSelected(animate: boolean): void {
    const id = this.#selection && layout.focusedTabId(this.#selection);
    const rect: TabRect | undefined = this.#layout?.tabs.find((r) => r.tabId === id);
    if (rect) {
      const areaW = this.#root.clientWidth;
      const left = rect.x * this.#scale + this.#tx;
      const right = (rect.x + rect.width) * this.#scale + this.#tx;
      if (left < PADDING) this.#tx += PADDING - left;
      else if (right > areaW - PADDING) this.#tx -= right - (areaW - PADDING);
      this.#tx = this.#clampPan(this.#tx);
    }
    this.#setTransform(this.#tx, this.#ty, this.#scale, animate);
  }

  /** Centers a strip narrower than the area; otherwise keeps its ends within the padding. */
  #clampPan(tx: number): number {
    const areaW = this.#root.clientWidth;
    const contentW = (this.#layout?.stripWidth ?? 0) * this.#scale;
    if (contentW <= areaW - 2 * PADDING) return (areaW - contentW) / 2;
    return clamp(tx, areaW - PADDING - contentW, PADDING);
  }

  #setTransform(tx: number, ty: number, scale: number, animate: boolean): void {
    const ms = this.#payload?.animationMs ?? 0;
    this.#strip.style.transition = animate && ms > 0 ? `transform ${ms}ms ${EASING}` : 'none';
    this.#strip.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
    // Keeps borders/outlines a constant on-screen width regardless of zoom.
    this.#strip.style.setProperty('--ov-scale', String(scale));
  }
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
