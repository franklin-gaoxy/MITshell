<script setup lang="ts">
import { usePreferences } from '../../core/settings'
import { fonts, terminalThemes, type Display } from '../../core/display'
defineProps<{ section?: 'all' | 'words' | 'font' }>()
const model = defineModel<Display>({ required: true })
const prefs = usePreferences()
function setNumber(key: 'size' | 'lineHeight', e: Event) {
  const n = (e.target as HTMLInputElement).valueAsNumber
  model.value[key] = Number.isNaN(n) ? undefined : n
}
</script>

<template>
  <div class="display-fields">
    <label v-if="section !== 'words'">配色方案<select v-model="model.theme">
      <option :value="undefined">跟随全局</option>
      <option v-for="(label, id) in terminalThemes" :key="id" :value="id">{{ label }}</option>
    </select></label>
    <label v-if="section !== 'words'">等宽字体<select v-model="model.font">
      <option :value="undefined">跟随全局（{{ prefs.effective.fontFamily }}）</option>
      <option v-for="name in fonts" :key="name">{{ name }}</option>
    </select></label>
    <label v-if="section !== 'words'">字号<input type="number" min="8" max="48" step="1" :value="model.size"
      :placeholder="'跟随全局（' + prefs.effective.fontSize + ' 像素）'" @input="setNumber('size', $event)"></label>
    <label v-if="section !== 'words'">行间距<input type="number" min="1" max="3" step="0.01" :value="model.lineHeight"
      :placeholder="'跟随全局（' + prefs.effective.lineHeight + ' 倍）'" @input="setNumber('lineHeight', $event)"></label>
    <label v-if="section !== 'font'">高亮词<input v-model="model.keywords" maxlength="256" placeholder="例如 ERROR,警告"></label>
    <small v-if="section !== 'font'">用逗号分隔，区分大小写。</small>
    <small v-if="section !== 'words'">字号 8～48 像素，行间距 1～3 倍。留空跟随全局。</small>
  </div>
</template>

<style scoped>
label { display: grid; grid-template-columns: 72px 1fr; align-items: center; margin: 0 0 8px }
input, select { min-width: 0; height: 25px; border: 1px solid var(--edge); background: var(--paper); padding: 0 5px }
small { display: block; color: var(--muted); margin: 4px 0 }
</style>
