<script setup lang="ts">
import { computed, ref } from 'vue'
import { colorLabels, palette, styleError, styleVars, type CustomStyle, type ColorKey } from '../../core/style'
import DialogFrame from '../common/DialogFrame.vue'

const props = defineProps<{ initial: CustomStyle; busy: boolean; error: string; replacing: boolean }>()
const emit = defineEmits<{ apply: [style: CustomStyle]; cancel: [] }>()
const draft = ref<CustomStyle>({ ...props.initial, colors: { ...props.initial.colors } })
const colors = computed(() => palette(draft.value))
const error = computed(() => styleError(draft.value))
const feedback = ref('')
function change(key: ColorKey, e: Event) {
  draft.value.colors[key] = (e.target as HTMLInputElement).value
}
function reset() {
  draft.value.colors = {}
  feedback.value = ''
}
async function copy(event: MouseEvent) {
  const view = (event.currentTarget as HTMLElement).ownerDocument.defaultView!
  try {
    await view.navigator.clipboard.writeText(JSON.stringify({ ...draft.value, colors: colors.value }, null, 2))
    feedback.value = '已复制，可粘贴到 UTF-8 JSON 文件中。'
  } catch { feedback.value = '无法访问剪贴板，请检查权限。' }
}
function cancel() {
  if (!props.busy) emit('cancel')
}
</script>

<template>
  <DialogFrame class="style-dialog" title="自定义风格" @cancel="cancel">
    <div class="style-body" :inert="busy" @input="feedback = ''">
      <div class="style-header">
        <label>名称<input v-model.trim="draft.name" maxlength="32" autofocus></label>
        <label>基础风格<select v-model="draft.base">
          <option value="light">浅色</option><option value="dark">深色</option>
        </select></label>
      </div>
      <fieldset>
        <legend>界面颜色</legend>
        <div class="swatches">
          <label v-for="(label,key) in colorLabels" :key="key">
            {{ label }}
            <input type="color" :aria-label="label" :value="colors[key]" @input="change(key, $event)">
            <input class="hex" type="text" :aria-label="label + ' HEX'" maxlength="7" spellcheck="false"
              :value="draft.colors[key] ?? colors[key]" @input="change(key, $event)">
          </label>
        </div>
      </fieldset>
      <fieldset>
        <legend>预览</legend>
        <div class="style-sample" :data-palette="draft.base" :style="styleVars(draft)">
          <div>文件(F)　 编辑(E)　 查看(V)　 工具(T)　 <span>风格(S)</span></div>
          <div class="sample-tabs"><b>会话 1</b><span>会话 2</span></div>
          <div class="sample-list"><span>名称</span>协议<br><div><span>开发环境</span>SSH</div></div>
          <small>就绪</small>
        </div>
      </fieldset>
      <div class="style-message" role="status" :class="{ warn: error || props.error }">
        {{ error || props.error || feedback || (replacing ? '应用后会替换已保存的自定义风格。' : '已单独指定的终端配色保持不变。') }}
      </div>
    </div>
    <footer>
      <button :disabled="busy" @click="reset">恢复基础色</button>
      <button :disabled="busy || !!error" @click="copy">复制 JSON</button>
      <span class="spacer" />
      <button class="primary" :disabled="busy || !!error" @click="emit('apply', { ...draft, colors: { ...draft.colors } })">应用</button>
      <button :disabled="busy" @click="cancel">取消</button>
    </footer>
  </DialogFrame>
</template>

<style scoped>
.style-body { min-height: 0; overflow: auto; padding: 14px 14px 8px }
.style-header, label { display: flex; align-items: center; gap: 8px; white-space: nowrap }
.style-header { gap: 16px }
.style-header label:first-child, .style-header input { flex: 1; min-width: 0 }
select { height: 26px; width: 100px; background: var(--paper); border: 1px solid var(--edge) }
fieldset { margin: 10px 0; padding: 6px 10px 10px; border: 1px solid var(--line) }
.swatches { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 24px }
.swatches input[type=color] { width: 48px; padding: 1px 2px; margin-left: auto; cursor: pointer }
.swatches .hex { width: 78px; font: 13px var(--mono) }
.style-sample { padding: 6px; background: var(--face); color: var(--text); border: 1px solid var(--edge) }
.style-sample > div:first-child span { padding: 1px 6px; background: var(--hover) }
.sample-tabs { display: flex; border-bottom: 2px solid var(--tab-active); margin-top: 6px }
.sample-tabs > * { padding: 3px 16px; background: var(--tab-passive) }
.sample-tabs b { background: var(--tab-active); color: var(--on-tab) }
.sample-list { background: var(--paper); border: 1px solid var(--line); margin-bottom: 3px; line-height: 1.65 }
.sample-list span { display: inline-block; width: 40%; padding-left: 6px; border-right: 1px solid var(--line); margin-right: 6px }
.sample-list div { background: var(--selected); outline: 1px solid var(--accent) }
.style-message { min-height: 1.4em }
</style>
