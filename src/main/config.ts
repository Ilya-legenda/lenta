import { DEFAULT_MOD, type ModKey } from './keybindings.ts';

export interface Config {
  readonly mod: ModKey;
  /** Gap between columns/tabs and around the strip, in px. */
  readonly gap: number;
  readonly animationMs: number;
  /** Search URL template; `%s` is replaced by the URI-encoded query. */
  readonly searchUrl: string;
}

// Loaded from userData in step 6; defaults only for now.
export const DEFAULT_CONFIG: Config = {
  mod: DEFAULT_MOD,
  gap: 8,
  animationMs: 200,
  searchUrl: 'https://duckduckgo.com/?q=%s',
};
