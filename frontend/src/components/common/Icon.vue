<script setup lang="ts">
defineProps<{ name: string }>()
// 16 单位的线性图标共用一套笔画，浏览器按系统 DPI 光栅化。
const paths: Record<string, string> = {
  'new-tab': 'M8 13H2a.7.7 0 0 1-.7-.7V3a.7.7 0 0 1 .7-.7h10a.7.7 0 0 1 .7.7v5m0 2v5m-2.5-2.5h5',
  batch: 'M1 10V1.5h10M8 13H4V4.5h10V8M12.5 9.5v5M10 12h5',
  'add-session': 'M3 3v9m6 1H2a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v5m0 2v5m-2.5-2.5h5',
  computer: 'M1 2h14v9H1zM5 14h6M8 11v3',
  drive: 'M1 9l2-6h10l2 6v4H1zM1 9h14M12 11h1',
  local: 'M2.5 2.5h11v8h-11zM5 13h6m-3-2v2M5 5l1.5 1.5L5 8m3 0h2',
  keys: 'M2.5 2.5h11q1.5 0 1.5 1.5v8q0 1.5-1.5 1.5h-11Q1 13.5 1 12V4q0-1.5 1.5-1.5zM3.5 5h.7m2.2 0h.7m2.2 0h.7m2.2 0h.4M3.5 7.5h.7m2.2 0h.7m2.2 0h.7m2.2 0h.4M5 10.5h6',
  mouse: 'M3.5 6a4.5 4.5 0 0 1 9 0v4a4.5 4.5 0 0 1-9 0zM8 2v5M4 7h8',
  position: 'M2 2v1m0 2v1m0 2v1m0 2v2h2m2 0h1m2 0h1m2 0h1M5 2h3v8H5zM10 10h3v-2h-3z',
  'new-window': 'M1.5 2.5h13v11h-13zM2 5.5h12M8 7v5m-2.5-2.5h5',
  disconnect: 'M6.8 5H4a3 3 0 0 0 0 6h.5M9.5 5H12a3 3 0 0 1 0 6H9M5.5 8h5M13.5 1.5l-11 13',
  reconnect: 'M6.5 5H4a3 3 0 0 0 0 6h2.5M9.5 5H12a3 3 0 0 1 0 6H9.5M5 8h6',
  trash: 'M1.5 4h13M6 4V2h4v2M3.5 4l.8 10h7.4l.8-10M6.5 6v6m3-6v6',
  properties: 'M7 13H2V2h10v4M5 5h4M5 8h2M9 11l4-4 2 2-4 4-3 1z',
  up: 'M1.5 13V3h5l2 2h6v8h-4M8 14V7m-3 3 3-3 3 3',
  'new-folder': 'M1 13V3h5l2 2h7v3M1 13h7m4-4v6m-3-3h6',
  folders: 'M1 2h5l2 2h6v8H1zM3 14h12V6',
  ssh: 'M1 12V3q0-.7.7-.7H7L9 4h5v1M1 13l2.2-6.5H15L12.8 13z',
  'dup-tab': 'M3 11H1V2h10v1M4.5 5h10v9h-10zM7 7.5l2 2L7 11.5m3 0h2',
  copy: 'M3.5 12H2V2h10v1M5 4.5h9V14H5z',
  paste: 'M4 13H2V3h3m5 0h2v2M5 1.5h5v3H5zM6 7h8v7H6zM8 9.5h4M8 12h3',
  terminal: 'M1.5 2.5h13v11h-13zM4.5 5.5L7 8l-2.5 2.5m4 0h3',
  'split-right': 'M1.5 2.5h13v11h-13zM8 3v10',
  'split-down': 'M1.5 2.5h13v11h-13zM2 8h12',
  split: 'M1.5 2.5h13v11h-13zM7 3v10m0-5h7',
  merge: 'M1.5 2.5h13v11h-13zM4 6l2 2-2 2m8-4-2 2 2 2',
  fullscreen: 'M2 5V2h3M2 2l4 4m5-4h3v3m0-3-4 4M2 11v3h3m-3 0 4-4m5 4h3v-3m0 3-4-4',
  settings: 'M6.5 1h3l.4 2 1.4.6 1.8-1 1.6 2.6-1.6 1.4v2.8l1.6 1.4-1.6 2.6-1.8-1-1.4.6-.4 2h-3l-.4-2-1.4-.6-1.8 1-1.6-2.6 1.6-1.4V6.6L1.3 5.2l1.6-2.6 1.8 1L6.1 3zM10.5 8a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  'default-properties': 'M2 2h9l3 3v9H2zM10 2v4h4M5 8h6M5 11h4',
  'session-properties': 'M7 12H1.5V2.5h11V7M11.5 9a2.5 2.5 0 1 0 .01 0M11.5 8v1m0 5v1M8 11.5h1m5 0h1M9 9l.7.7m3.6 3.6.7.7M9 14l.7-.7m3.6-3.6L14 9',
  'compose-pane': 'M2 13.5h12M3 11l1-4 6-6 3 3-6 6zM4 7l3 3',
  'session-sidebar': 'M1.5 2.5h13v11h-13zM6 3v10M3 5h1M3 7.5h1M3 10h1',
  'quick-bar': 'M10 14H1.5V2H13v5M4 5h1v1H4zM8 5h1v1H8zM4 9h1v1H4zM8 9h1v1H8zM12 9v5l3-2.5z',
  command: 'M10 14H1V2h12v5M4 5h6M7 5v6M12 9v5l3-2.5z',
  'send-command': 'M1.5 1.5L14.5 8l-13 6.5L4 8zM4 8h10',
  windows: 'M1 6h9v8H1zM4 6V3.5h8.5V11H10M7 3.5V1h8v7h-2.5',
  submit: 'M1.5 2.5h13v11h-13zM4.5 5.5L7 8l-2.5 2.5m4 0h3',
  plus: 'M8 4v8M4 8h8',
  check: 'M3.5 8l3 3 6-6',
  close: 'M4 4l8 8M4 12l8-8',
  'close-tab': 'M4 4l8 8M4 12l8-8',
  quit: 'M8 2H2v12h6M6 8h9m-3-3 3 3-3 3',
  prev: 'M10 3L5 8l5 5',
  next: 'M6 3l5 5-5 5',
  expand: 'M3 6l5 5 5-5',
  files: 'M1 12V3h5l1.5 2H15v7M5 15V7m-2.5 2.5L5 7l2.5 2.5M11 7v8m-2.5-2.5L11 15l2.5-2.5',
  upload: 'M8 11V1m-4 4 4-4 4 4M2 10v4h12v-4',
  download: 'M8 1v10m-4-4 4 4 4-4M2 10v4h12v-4',
  logs: 'M3 1h7l3 3v11H3zM10 1v4h3M5 8h6m-6 3h6',
  find: 'M12 6.5a5.25 5.25 0 1 1-10.5 0 5.25 5.25 0 1 1 10.5 0M10.5 10.5l4 4',
  highlights: 'M1.5 14.5H10M2 12l2-3 3 2-2 1zM4 8.5l7-7 3.5 3.5-7 7zM9 4l3 3',
  display: 'M1 2h14v10H1zM5 14h6M8 12v2M5 9l3-5 3 5M6 8h4',
  search: 'M12 6.5a5.25 5.25 0 1 1-10.5 0 5.25 5.25 0 1 1 10.5 0M10.5 10.5l4 4',
  size: 'M2 12V3h11M1 2h2v2H1zM12 2h2v2h-2zM1 11h2v2H1z',
  'style-import': 'M8 1v9m-3-3 3 3 3-3M2 10v4h12v-4',
  'style-edit': 'M2 10.5 11.5 1 15 4.5 5.5 14 1 15zM10 3l3 3M2 10.5 5.5 14',
  about: 'M14.5 8a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0M8 4.5v.5M8 7v4.5',
}
</script>

<template>
  <svg class="icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor"
    :stroke-width="['plus', 'check'].includes(name) ? 1.8 : 1.15"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path v-if="name === 'drop'" fill="currentColor" stroke="none" d="M2 5h12l-6 6z" />
    <path v-else :d="paths[name]" />
  </svg>
</template>
