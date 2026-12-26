<script setup lang="ts">
import { computed } from 'vue'
import { resolveDisplay, type Display } from '../../core/display'
import { themes, usePreferences } from '../../core/settings'

const props = defineProps<{ display?: Display }>()
const prefs = usePreferences()
const resolved = computed(() => resolveDisplay(props.display, prefs.preview))
const colors = computed(() => themes[resolved.value.theme])
</script>

<template>
  <div class="display-preview" :style="{
    fontFamily: resolved.fontFamily, fontSize: resolved.fontSize + 'px', lineHeight: resolved.lineHeight,
    color: colors.foreground, background: colors.background,
  }">
    <div>MITshell　中文　0123456789</div>
    <div>AaBbCc　0O　1Il　<i :style="{ background: colors.cursor }" /></div>
    <mark v-for="word in resolved.keywords" :key="word">{{ word }}</mark>
  </div>
</template>

<style scoped>
.display-preview { padding: 8px; overflow: auto; white-space: nowrap }
.display-preview i { display: inline-block; width: 1ch; height: 1em; vertical-align: text-bottom }
.display-preview mark { margin-right: 6px }
</style>
