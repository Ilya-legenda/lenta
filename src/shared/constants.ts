/** Height of the shell's top bar; tab views are laid out below it. Mirrored as a CSS variable. */
export const TOPBAR_HEIGHT = 40;

/** Width of the focus ring drawn in the gap around the focused tab. */
export const FOCUS_RING_WIDTH = 2;

/** IPC channels between main and the shell renderer. */
export const IPC = {
  // main → renderer
  focusRing: 'shell:focus-ring',
  state: 'shell:state',
  focusUrl: 'shell:focus-url',
  overviewOpen: 'shell:overview-open',
  overviewClose: 'shell:overview-close',
  findOpen: 'shell:find-open',
  findClose: 'shell:find-close',
  findResult: 'shell:find-result',
  download: 'shell:download',
  // renderer → main
  navigate: 'shell:navigate',
  cancelEdit: 'shell:cancel-edit',
  overviewPick: 'shell:overview-pick',
  find: 'shell:find',
  findStop: 'shell:find-stop',
  downloadReveal: 'shell:download-reveal',
} as const;
