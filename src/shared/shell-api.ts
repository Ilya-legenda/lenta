/** API the preload exposes to the shell renderer as `window.shell`. Grows with each step. */
export interface ShellApi {
  readonly platform: string;
}
