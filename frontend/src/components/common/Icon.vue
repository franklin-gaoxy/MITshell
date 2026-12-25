<script setup lang="ts">
defineProps<{ name: string }>()
</script>

<template>
  <svg class="icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <g v-if="name === 'new-tab'">
      <path fill="white" d="M2.5 1.5h7l3 3v10h-10zM9.5 1.5v3h3"/>
      <path stroke="#138443" stroke-width="2" d="M11 8v6m-3-3h6"/>
    </g>
    <g v-else-if="name === 'new-window'">
      <path fill="white" d="M1.5 2.5h13v11h-13z"/>
      <path stroke="#2074be" stroke-width="2" d="M2.5 4h11"/>
      <path stroke="#138443" stroke-width="1.5" d="M8 7v5M5.5 9.5h5"/>
    </g>
    <g v-else-if="name === 'copy' || name === 'dup-tab'">
      <path fill="#fff" d="M1.5 2.5h9v9h-9zM5.5 5.5h9v9h-9z"/>
      <path v-if="name === 'copy'" stroke="#2074be" d="M7.5 8h5m-5 2h5m-5 2h3"/>
      <path v-else stroke="#2074be" stroke-width="2" d="M6.5 7h7M2.5 4h7"/>
    </g>
    <g v-else-if="name === 'paste'">
      <path fill="#f6ce74" d="M2.5 2.5h10v11h-10z"/><path fill="#fff" d="M5.5 1.5h4v2h-4zM6.5 6.5h8v8h-8z"/>
      <path stroke="#2276bc" d="M8.5 9h4m-4 2h3"/>
    </g>
    <g v-else-if="name === 'terminal'">
      <path fill="#375775" stroke="#688395" d="M1.5 2.5h13v10h-13z"/>
      <path stroke="#fff" d="m4 5 2 2-2 2m4 .5h3"/>
      <path stroke="#81909d" d="M5 14.5h6"/>
    </g>
    <g v-else-if="name === 'split-right' || name === 'split-down' || name === 'merge' || name === 'split'">
      <path fill="#fff" d="M1.5 2.5h13v11h-13z"/>
      <path v-if="name === 'split-right' || name === 'split'" fill="#b4dcfa" d="M8 2.5h6.5v11H8z"/>
      <path v-else-if="name === 'split-down'" fill="#b4dcfa" d="M1.5 8h13v5.5h-13z"/>
      <path v-else stroke="#1976bc" d="M3.5 8h9m-7-2 2 2-2 2m5-4-2 2 2 2"/>
    </g>
    <g v-else-if="name === 'fullscreen'" stroke-width="1.5">
      <path d="M2 6V2h4m4 0h4v4m0 4v4h-4m-4 0H2v-4"/>
      <path stroke="#307bbe" d="m5 11 6-6M8 5h3v3"/>
    </g>
    <g v-else-if="name === 'settings'">
      <path stroke-width="1.6" d="M2 3.5h12M2 8h12M2 12.5h12"/>
      <path stroke="#1476bc" fill="#fff" d="M4 2h3v3H4zM10 6.5h3v3h-3zM5 11h3v3H5z"/>
    </g>
    <g v-else-if="name === 'compose-pane'">
      <path fill="#fff" d="M1.5 2.5h13v11h-13zM1.5 9.5h13"/>
      <path stroke="#186daf" d="m4 5 1.5 1.5L4 8m3 0h3M4 11.5h5"/>
    </g>
    <g v-else-if="name === 'quick-bar'">
      <path fill="#fff" d="M1.5 3.5h13v9h-13z"/>
      <path stroke="#056db1" stroke-width="1.6" d="m4.5 6 2 2-2 2m4 0h3"/>
    </g>
    <path v-else-if="name === 'submit'" stroke="#24713d" fill="#60ae64" d="M3 6h6V3l5 5-5 5v-3H3z"/>
    <path v-else-if="name === 'plus'" stroke-width="1.5" d="M8 3v10M3 8h10"/>
    <path v-else-if="name === 'check'" stroke-width="1.6" d="m3 8 3 3 7-7"/>
    <path v-else-if="name === 'close-tab' || name === 'close' || name === 'quit'" stroke-width="1.4" d="m4 4 8 8M4 12l8-8"/>
    <path v-else-if="name === 'down'" fill="currentColor" stroke="none" d="m4 6 4 5 4-5z"/>
    <g v-else-if="name === 'about'"><circle cx="8" cy="8" r="6" fill="#2675ac"/><path stroke="#fff" stroke-width="1.5" d="M8 5v.2m0 2.3v4"/></g>
  </svg>
</template>
