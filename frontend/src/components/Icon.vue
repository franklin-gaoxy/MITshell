<script setup lang="ts">
defineProps<{ name: string }>()
</script>

<template>
  <svg class="icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor"
    stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <template v-if="name === 'new'">
      <path d="M4 1.5h5.5L13 5v9.5H4z" /><path d="M9.5 1.5V5H13M8.5 7.5v4M6.5 9.5h4" />
    </template>
    <template v-else-if="name === 'copy'">
      <rect x="5.5" y="5.5" width="8" height="8" rx="1" /><path d="M3 11V4a1 1 0 0 1 1-1h7" />
    </template>
    <template v-else-if="name === 'paste'">
      <rect x="3.5" y="3" width="9.5" height="11.5" rx="1" /><rect x="6" y="1.5" width="4.5" height="3" rx=".6" fill="#fff" />
      <path d="M6 8.5h4.5M6 11h4.5" />
    </template>
    <template v-else-if="name === 'send'">
      <path d="M2 8l12-6-4 12-2.5-4.5z" /><path d="M7.5 9.5L14 2" />
    </template>
    <template v-else-if="name === 'split'">
      <rect x="2" y="3" width="12" height="10" rx="1" /><path d="M8 3v10" />
    </template>
    <template v-else-if="name === 'fullscreen'">
      <path d="M2 6V2.5h4M10 2.5h4V6M14 10v3.5h-4M6 13.5H2V10" />
    </template>
    <template v-else-if="name === 'settings'">
      <circle cx="8" cy="8" r="2.3" />
      <path d="M8 1.5v2.2M8 12.3v2.2M1.5 8h2.2M12.3 8h2.2M3.4 3.4l1.6 1.6M11 11l1.6 1.6M12.6 3.4L11 5M5 11l-1.6 1.6" />
    </template>
    <template v-else-if="name === 'lock'">
      <rect x="3.5" y="7" width="9" height="6.5" rx="1" /><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </template>
  </svg>
</template>
