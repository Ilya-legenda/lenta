import type { SwitchTile, WorkspaceSwitchPayload } from '../shared/shell-api.ts';

/** Same curve as the main-process animator and the overview (easeOutCubic). */
const EASING = 'cubic-bezier(0.215, 0.61, 0.355, 1)';

/**
 * The vertical slide between workspaces, drawn from snapshots under the top bar (live tab views
 * would slide over it: they're drawn above the shell). Main hides the live views while it runs
 * and ends it once the new workspace's views are back.
 */
export class WorkspaceSwitch {
  readonly #root: HTMLElement;

  constructor(root: HTMLElement) {
    this.#root = root;
  }

  get isRunning(): boolean {
    return !this.#root.hidden;
  }

  start(payload: WorkspaceSwitchPayload): void {
    const { direction, durationMs, top, height, gap } = payload;
    const shift = height + gap;
    const from = layer(payload.from);
    const to = layer(payload.to);
    this.#root.style.top = `${top}px`;
    this.#root.replaceChildren(from, to);
    // The new workspace starts one workspace away, on the side we're moving to.
    to.style.transform = `translateY(${direction * shift}px)`;
    this.#root.hidden = false;
    this.#root.getBoundingClientRect(); // commit the start positions before transitioning
    for (const el of [from, to]) el.style.transition = `transform ${durationMs}ms ${EASING}`;
    from.style.transform = `translateY(${-direction * shift}px)`;
    to.style.transform = 'translateY(0)';
  }

  end(): void {
    this.#root.hidden = true;
    this.#root.replaceChildren();
  }
}

function layer(tiles: readonly SwitchTile[]): HTMLElement {
  const el = document.createElement('div');
  el.className = 'ws-layer';
  el.append(
    ...tiles.map((tile) => {
      const div = document.createElement('div');
      div.className = 'ws-tile';
      Object.assign(div.style, { left: `${tile.x}px`, top: `${tile.y}px`, width: `${tile.width}px`, height: `${tile.height}px` });
      if (tile.snapshot) {
        const img = document.createElement('img');
        img.src = tile.snapshot;
        img.alt = '';
        img.draggable = false;
        div.append(img);
      } else {
        const label = document.createElement('div');
        label.className = 'ws-placeholder';
        label.textContent = tile.label;
        div.append(label);
      }
      return div;
    }),
  );
  return el;
}
