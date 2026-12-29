<script setup lang="ts">
import { computed, ref } from 'vue'
import { themes, usePreferences } from '../../core/settings'
import { cursorStyles, fonts, palette, resolveDisplay, terminalThemes, type Display } from '../../core/display'
import DialogFrame from '../common/DialogFrame.vue'

defineProps<{ section?: 'appearance' | 'highlight' }>()
const emit = defineEmits<{ browse: [display: Display] }>()
const model = defineModel<Display>({ required: true })
const prefs = usePreferences()
const resolved = computed(/* 预览与实际终端使用相同回退规则 */ () => resolveDisplay(model.value, prefs.preview))
const colors = computed(/* 解析当前颜色按钮的值 */ () => palette(themes[resolved.value.theme], model.value))
const overrides = ref<Display>()
const editable = { foreground: '文本颜色', background: '背景颜色', selectionBackground: '选区颜色' }
const selected = computed(/* 已删除的集合显示为无 */ () => prefs.highlightSets.find(set => set.id === model.value.highlightId))
// 数字输入留空即继承，不把 NaN 存入配置。
function setNumber(key: 'size' | 'lineHeight' | 'blinkMs', e: Event) {
  const n = (e.target as HTMLInputElement).valueAsNumber
  model.value[key] = Number.isNaN(n) ? undefined : n
}
// 切换基础方案时去掉旧的文字、背景与选区覆盖，保留单独设置的光标。
function changeTheme() {
  for (const key of Object.keys(editable) as (keyof typeof editable)[]) delete model.value[key]
}
// 颜色编辑只改变当前表单，未确认时不影响其他会话。
function applyColors() {
  changeTheme()
  if (overrides.value) Object.assign(model.value, overrides.value)
  overrides.value = undefined
}
</script>

<template>
  <div class="display-fields">
    <template v-if="section !== 'highlight'">
      <div class="scheme">
        <label>配色方案(O):<select v-model="model.theme" aria-label="配色方案" aria-keyshortcuts="Alt+O" @change="changeTheme">
          <option :value="undefined">{{ terminalThemes[prefs.preview.theme] }}（跟随全局）</option>
          <option v-for="(label, id) in terminalThemes" :key="id" :value="id">{{ label }}</option>
        </select></label>
        <button aria-keyshortcuts="Alt+E" @click="overrides = { foreground: colors.foreground, background: colors.background, selectionBackground: colors.selectionBackground }">编辑(E)…</button>
      </div>
      <fieldset>
        <legend>字体</legend>
        <div class="font-row">
          <label>等宽字体(F):<select v-model="model.font" aria-label="等宽字体" aria-keyshortcuts="Alt+F">
            <option :value="undefined">{{ prefs.effective.fontFamily }}（全局）</option>
            <option v-for="name in fonts" :key="name">{{ name }}</option>
          </select></label>
          <label>字号（像素）<input type="number" min="8" max="48" step="1" :value="model.size"
            :placeholder="String(prefs.effective.fontSize)" @input="setNumber('size', $event)"></label>
          <label>行间距（倍）<input type="number" min="1" max="3" step="0.01" :value="model.lineHeight"
            :placeholder="String(prefs.effective.lineHeight)" @input="setNumber('lineHeight', $event)"></label>
        </div>
        <small>字号 8～48，行间距 1～3，留空跟随全局。</small>
      </fieldset>
      <fieldset>
        <legend>光标</legend>
        <div class="cursor-grid">
          <label>光标颜色(R):<input type="color" aria-label="光标颜色" aria-keyshortcuts="Alt+R" :value="colors.cursor"
            @input="model.cursor = ($event.target as HTMLInputElement).value"></label>
          <label><input type="checkbox" aria-label="使用闪烁的光标" aria-keyshortcuts="Alt+U" :checked="resolved.cursorBlink"
            @change="model.cursorBlink = ($event.target as HTMLInputElement).checked">使用闪烁的光标(U)</label>
          <label>文本颜色(T):<input type="color" aria-label="光标文本颜色" aria-keyshortcuts="Alt+T"
            :value="colors.cursorAccent ?? '#000000'" @input="model.cursorAccent = ($event.target as HTMLInputElement).value"></label>
          <label>间隔(P):<input aria-label="闪烁间隔" aria-keyshortcuts="Alt+P" type="number" :disabled="!resolved.cursorBlink"
            min="100" max="5000" :value="resolved.blinkMs" @input="setNumber('blinkMs', $event)">毫秒</label>
        </div>
        <div class="shapes">外观(A):
          <label v-for="(label, key) in cursorStyles" :key="key"><input type="radio" :value="key"
            :checked="resolved.cursorStyle === key" @change="model.cursorStyle = key">{{ label }}</label>
        </div>
      </fieldset>
    </template>
    <fieldset v-if="section !== 'appearance'">
      <legend>突出显示集</legend>
      <p>在终端中突出显示匹配的关键字，支持正则表达式。可在“工具 → 突出显示集”中维护规则。</p>
      <div class="picker">
        <select aria-label="突出显示集" :value="selected?.id ?? ''"
          @change="model.highlightId = ($event.target as HTMLSelectElement).value || undefined">
          <option value="">无</option>
          <option v-for="group in prefs.highlightSets" :key="group.id" :value="group.id">{{ group.name }}</option>
        </select>
        <button aria-keyshortcuts="Alt+B" @click="emit('browse', model)">浏览(B)…</button>
      </div>
      <div class="local"><label>本会话高亮词<input v-model="model.keywords" maxlength="256" placeholder="例如 ERROR,警告"></label>
        <small>用逗号分隔，区分大小写，与所选集合同时生效。</small></div>
    </fieldset>
  </div>
  <Teleport to="main" v-if="overrides">
  <DialogFrame title="编辑配色方案" class="palette-editor" @cancel="overrides = undefined">
    <div class="color-list">
      <label v-for="(label, key) in editable" :key="key">{{ label }}
        <input v-model="overrides[key]" type="color">{{ overrides[key] }}
      </label>
    </div>
    <footer>
      <button @click="overrides = {}; applyColors()">恢复方案</button>
      <button class="primary" @click="applyColors">确定</button>
      <button @click="overrides = undefined">取消</button>
    </footer>
  </DialogFrame>
  </Teleport>
</template>

<style scoped>
.display-fields { white-space: normal; line-height: 1.45; container-type: inline-size }
.display-fields fieldset { min-width: 0; margin: 0 0 10px; padding: 6px 12px 10px; border: 1px solid var(--line) }
.scheme, .picker { display: grid; grid-template-columns: minmax(0, 1fr) 26%; align-items: center; gap: 8px; margin: 10px 0 }
.scheme { margin-inline: 12px }
.display-fields label, .color-list label { display: flex; align-items: center; gap: 5px }
.display-fields :is(input, select), .color-list input { min-width: 0; box-sizing: border-box; height: 26px; flex: 1; border: 1px solid var(--edge); background: var(--paper); padding: 0 4px }
.display-fields input:is([type=checkbox], [type=radio]) { flex: none; height: auto; margin: 0 }
.display-fields button { height: 27px; border-color: var(--edge); background: var(--skin-button, #e1e1e1) }
.font-row { display: grid; grid-template-columns: 2fr 1fr 1fr; gap: 8px; margin: 5px 0 8px }
.font-row label { flex-direction: column; align-items: stretch; min-width: 0 }
.font-row :is(input,select) { flex: none; width: 100% }
.cursor-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 20px; margin-block: 6px }
.cursor-grid label { min-width: 0; white-space: nowrap }
.cursor-grid input[type=number] { width: 65px }
.shapes { display: flex; justify-content: space-between; flex-wrap: wrap; margin-top: 12px }
.local { border-top: 1px solid var(--line); padding-top: 10px; margin-top: 16px }
small { display: block; margin-top: 6px }
.color-list { padding: 14px }
.color-list label { margin: 6px 0 }
@container (max-width: 345px) {
  .cursor-grid, .scheme, .font-row { grid-template-columns: 1fr }
  .scheme label { flex-direction: column; align-items: stretch }
}
</style>
