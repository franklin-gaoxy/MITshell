<script setup lang="ts">
interface MenuEntry { id: string; label: string; hint?: string; disabled?: boolean }
interface Menu { title: string; entries: readonly MenuEntry[] }

defineProps<{ menus: readonly Menu[]; open: string | null }>()
const emit = defineEmits<{ toggle: [title: string]; select: [id: string] }>()
</script>

<template>
  <div class="menubar">
    <slot name="lead"></slot>
    <div v-for="m in menus" :key="m.title" class="menu"
      @mouseenter="open !== null && open !== m.title && emit('toggle', m.title)">
      <button type="button" class="title" :class="{ open: open === m.title }"
        :aria-expanded="open === m.title" @click="emit('toggle', m.title)">{{ m.title }}</button>
      <div v-if="open === m.title" class="dropdown" role="menu" :aria-label="m.title">
        <button v-for="e in m.entries" :key="e.id" type="button" role="menuitem" :disabled="e.disabled"
          @click="emit('select', e.id)">
          <span>{{ e.label }}</span>
          <small v-if="e.hint">{{ e.hint }}</small>
        </button>
      </div>
    </div>
  </div>
</template>
