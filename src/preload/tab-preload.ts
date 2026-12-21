// Preload for web tabs. Runs before the page's own scripts, in the main frame only, sandboxed.
// It exposes nothing to the page. On lenta's new-tab page it also fills in the cheat sheet from
// the key bindings in effect. Otherwise it only corrects how undecided permissions read. Electron's
// permission checks are yes/no, so an undecided permission would read as "denied" and sites
// like webmail would never offer to enable notifications; here it reads as "default" /
// "prompt", as in Chrome. Main answers from the remembered decisions for the frame's origin.
// It also hands wheel gestures and Mod-drags to main (see wheel.ts, drag.ts) and reports the
// mouse's back / forward buttons.
import { contextBridge, ipcRenderer } from 'electron';
import { IPC } from '../shared/constants.ts';
import { listenForDrag } from './drag.ts';
import { listenForWheel } from './wheel.ts';

/** `native` = leave the browser's own answer (unknown permission, insecure page). */
type State = 'granted' | 'denied' | 'prompt' | 'native';

const stateOf = (name: string): State => ipcRenderer.sendSync(IPC.permissionState, name) as State;

if (location.protocol === 'file:' && location.pathname.endsWith('/renderer/newtab.html')) {
  // lenta's own page (no scripts of its own): main answers only for this exact URL.
  const rows = ipcRenderer.sendSync(IPC.cheatSheet) as { keys: string; does: string }[];
  window.addEventListener('DOMContentLoaded', () => {
    const list = document.getElementById('keys');
    if (!list || rows.length === 0) return;
    list.replaceChildren(
      ...rows.flatMap(({ keys, does }) => {
        const term = document.createElement('dt');
        const kbd = document.createElement('kbd');
        kbd.textContent = keys;
        term.append(kbd);
        const description = document.createElement('dd');
        description.textContent = does;
        return [term, description];
      }),
    );
  });
}

listenForWheel();
listenForDrag();

// The mouse's back / forward side buttons.
window.addEventListener('mouseup', (event) => {
  if (event.button === 3 || event.button === 4) ipcRenderer.send(IPC.mouseHistory, event.button === 3 ? 'back' : 'forward');
});

contextBridge.executeInMainWorld({
  // Serialized into the page's world: must be self-contained. `state` is a bridged function
  // captured in this closure only, never put on `window`.
  func: (state: (name: string) => State) => {
    const NotificationCtor = window.Notification as typeof Notification | undefined;
    if (typeof NotificationCtor === 'function') {
      const native = Object.getOwnPropertyDescriptor(NotificationCtor, 'permission');
      Object.defineProperty(NotificationCtor, 'permission', {
        configurable: true,
        enumerable: true,
        get() {
          const s = state('notifications');
          if (s === 'native') return native?.get?.call(NotificationCtor);
          return s === 'prompt' ? 'default' : s;
        },
      });
    }

    const permissions = navigator.permissions as Permissions | undefined;
    if (permissions && typeof permissions.query === 'function') {
      const nativeQuery = permissions.query;
      Object.defineProperty(permissions, 'query', {
        configurable: true,
        writable: true,
        value: function query(this: Permissions, descriptor: PermissionDescriptor): Promise<PermissionStatus> {
          return nativeQuery.call(this, descriptor).then((status) => {
            const name: unknown = descriptor?.name;
            const s = typeof name === 'string' ? state(name) : 'native';
            // An own property shadows the prototype's getter; the status keeps its events.
            if (s !== 'native' && s !== status.state) Object.defineProperty(status, 'state', { configurable: true, value: s });
            return status;
          });
        },
      });
    }
  },
  args: [stateOf],
});
