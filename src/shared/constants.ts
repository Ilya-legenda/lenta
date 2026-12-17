/** Height of the shell's top bar; tab views are laid out below it. Mirrored as a CSS variable. */
export const TOPBAR_HEIGHT = 40;

/** Width of the focus ring drawn in the gap around the focused tab. */
export const FOCUS_RING_WIDTH = 2;

/** IPC channels between main and the shell renderer. */
export const IPC = {
  focusRing: 'shell:focus-ring',
} as const;
