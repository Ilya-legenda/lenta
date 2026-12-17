// Preload for web tabs. Runs before the page's own scripts, in the main frame only, sandboxed.
// It exposes nothing to the page: it only corrects how undecided permissions read. Electron's
// permission checks are yes/no, so an undecided permission would read as "denied" and sites
// like webmail would never offer to enable notifications; here it reads as "default" /
// "prompt", as in Chrome. Main answers from the remembered decisions for the frame's origin.
import { contextBridge, ipcRenderer } from 'electron';
import { IPC } from '../shared/constants.ts';

/** `native` = leave the browser's own answer (unknown permission, insecure page). */
type State = 'granted' | 'denied' | 'prompt' | 'native';

const stateOf = (name: string): State => ipcRenderer.sendSync(IPC.permissionState, name) as State;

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
