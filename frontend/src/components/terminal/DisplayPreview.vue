<script setup lang="ts">
import { computed } from 'vue'
import { palette, resolveDisplay, type Display } from '../../core/display'
import { themes, usePreferences } from '../../core/settings'

const props = defineProps<{ display?: Display }>()
const prefs = usePreferences()
const resolved = computed(/* 预览使用尚未保存的字段 */ () => resolveDisplay(props.display, prefs.preview))
const colors = computed(/* ANSI 色缺省使用 xterm 调色板 */ () => ({
  ...themes.xterm, ...palette(themes[resolved.value.theme], props.display),
} as Record<string, string>))
const names = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white']
</script>

<template>
  <div class="display-preview" :style="{
    fontFamily: resolved.fontFamily, fontSize: resolved.fontSize + 'px', lineHeight: resolved.lineHeight,
    color: colors.foreground, background: colors.background, '--cursor': colors.cursor,
    '--accent-text': colors.cursorAccent, '--period': resolved.blinkMs * 2 + 'ms',
  }">
    <div>Normal <strong>Bold</strong> <u>Underline</u> <span :style="{ background: colors.foreground, color: colors.background }">Reversed</span>
      <span :class="['cursor', resolved.cursorStyle, { blink: resolved.cursorBlink }]">C</span>ursor</div>
    <div v-for="bright in [false, true]" :key="String(bright)" :class="{ bright }">
      <span v-for="name in names" :key="name" :style="{ color: colors[bright ? 'bright' + name[0].toUpperCase() + name.slice(1) : name] }">{{ name }} </span>
    </div>
    <div>文本颜色 <strong :style="{ color: colors.brightGreen }">使用大胆的颜色和字体</strong></div>
    <mark v-for="word in resolved.keywords" :key="word">{{ word }}</mark>
  </div>
</template>

<style scoped>
.display-preview { padding: 4px; overflow: auto; white-space: nowrap; min-width: 0; max-height: 136px }
.display-preview > div { min-height: 1.15em }
.bright { font-weight: bold }
.cursor { margin-left: 1ch; font-style: normal }
.block { background: var(--cursor); color: var(--accent-text) }
.bar { box-shadow: inset 2px 0 var(--cursor) }
.underline { box-shadow: inset 0 -2px var(--cursor) }
.blink { animation: preview-blink var(--period) step-end infinite }
@keyframes preview-blink { 50% { background: transparent; color: inherit; box-shadow: none } }
mark { margin-right: 6px }
</style>
