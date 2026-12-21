/** Height of the shell's top bar; tab views are laid out below it. Mirrored as a CSS variable. */
export const TOPBAR_HEIGHT = 40;

/** Height of the bar shown under the top bar (permission questions, sign-in notice). */
export const PROMPT_BAR_HEIGHT = 40;

/** Width of the focus ring drawn in the gap around the focused tab. */
export const FOCUS_RING_WIDTH = 2;

/** IPC channels between main and the shell renderer. */
export const IPC = {
  // main → renderer
  focusRing: 'shell:focus-ring',
  state: 'shell:state',
  focusUrl: 'shell:focus-url',
  focusShell: 'shell:focus-shell',
  dropMarker: 'shell:drop-marker',
  overviewOpen: 'shell:overview-open',
  overviewClose: 'shell:overview-close',
  overviewUpdate: 'shell:overview-update',
  workspaceSwitch: 'shell:workspace-switch',
  workspaceSwitchEnd: 'shell:workspace-switch-end',
  overviewSearch: 'shell:overview-search',
  findOpen: 'shell:find-open',
  findClose: 'shell:find-close',
  findResult: 'shell:find-result',
  download: 'shell:download',
  bar: 'shell:bar',
  // renderer → main
  navigate: 'shell:navigate',
  cancelEdit: 'shell:cancel-edit',
  overviewPick: 'shell:overview-pick',
  overviewMove: 'shell:overview-move',
  overviewCloseTab: 'shell:overview-close-tab',
  find: 'shell:find',
  findStop: 'shell:find-stop',
  downloadReveal: 'shell:download-reveal',
  permissionDecision: 'shell:permission-decision',
  noticeAnswer: 'shell:notice-answer',
  sitePermissionsReset: 'shell:site-permissions-reset',
  adblockToggle: 'shell:adblock-toggle',
  bookmarkToggle: 'shell:bookmark-toggle',
  openUrl: 'shell:open-url',
  // shell → main (invoke)
  searchPages: 'shell:search-pages',
  completeUrl: 'shell:complete-url',
  // tab preload → main (sync)
  permissionState: 'tab:permission-state',
  cheatSheet: 'tab:cheat-sheet',
  // tab and shell preloads → main
  wheel: 'input:wheel',
  wheelPan: 'input:wheel-pan',
  dragStart: 'input:drag-start',
  dragEnd: 'input:drag-end',
  // main → tab preload
  dragCancelled: 'input:drag-cancelled',
  mouseHistory: 'tab:mouse-history',
} as const;
