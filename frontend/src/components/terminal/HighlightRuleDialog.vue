<script setup lang="ts">
import { computed, ref } from 'vue'
import DialogFrame from '../common/DialogFrame.vue'
import { ruleError, textStyle, type HighlightRule } from '../../core/highlights'
import { themes, usePreferences } from '../../core/settings'

const props = defineProps<{ initial: HighlightRule }>()
const emit = defineEmits<{ save: [value: HighlightRule]; cancel: [] }>()
const draft = ref({ ...props.initial })
const prefs = usePreferences()
const effects = { bold: '粗体(B)', italic: '斜体(I)', underline: '下划线(U)', strike: '删除线(S)' }
const error = computed(/* 错误规则不能写入集合 */ () => ruleError(draft.value))
</script>

<template>
  <DialogFrame title="关键字" class="rule-editor" @cancel="emit('cancel')">
    <div class="rule-body">
      <fieldset>
        <legend>关键字</legend>
        <label>要强调的关键字(K):
          <input v-model="draft.text" aria-label="要强调的关键字" aria-keyshortcuts="Alt+K" maxlength="256" autofocus spellcheck="false">
        </label>
        <div class="flags">
          <label><input v-model="draft.sensitive" type="checkbox" aria-keyshortcuts="Alt+C">区分大小写(C)</label>
          <label><input v-model="draft.regex" type="checkbox" aria-keyshortcuts="Alt+R">正则表达式(R)</label>
        </div>
        <label>说明(D):
          <textarea v-model="draft.description" aria-keyshortcuts="Alt+D" maxlength="512" rows="3"></textarea>
        </label>
      </fieldset>
      <fieldset>
        <legend>查看</legend>
        <label class="color">文本颜色(T):<input v-model="draft.foreground" aria-label="文本颜色" type="color" aria-keyshortcuts="Alt+T"></label>
        <div class="background">
          <label class="color">背景颜色(G):<input v-model="draft.background" aria-label="背景颜色" type="color"
            :disabled="draft.terminalBackground" aria-keyshortcuts="Alt+G"></label>
          <label><input v-model="draft.terminalBackground" type="checkbox" aria-keyshortcuts="Alt+M">终端背景(M)</label>
        </div>
        <div class="flags">
          <label v-for="(label, key) in effects" :key="key"><input v-model="draft[key]" type="checkbox"
            :aria-keyshortcuts="'Alt+' + label.at(-2)">{{ label }}</label>
        </div>
      </fieldset>
      <div class="example" :style="{ ...textStyle(draft), color: draft.foreground,
        background: draft.terminalBackground ? themes[prefs.effective.theme].background : draft.background }">Highlight</div>
      <div v-if="error && draft.text" role="alert" class="warn">{{ error }}</div>
    </div>
    <footer>
      <button class="primary" :disabled="!!error" @click="emit('save', draft)">确定</button>
      <button @click="emit('cancel')">取消</button>
    </footer>
  </DialogFrame>
</template>

<style scoped>
.rule-editor { width: min(390px, 96vw) }
.rule-body { overflow: auto; padding: 10px 13px 0 }
fieldset { min-width: 0; margin: 0 0 12px; padding: 10px 12px; border: 1px solid var(--line) }
textarea, input:not([type]) { width: 100%; display: block; margin-top: 5px; resize: vertical; font: inherit; border: 1px solid var(--edge); background: var(--paper); color: inherit; box-sizing: border-box }
.flags { display: grid; grid-template-columns: 42% auto; gap: 10px; margin: 12px 0 }
.color { display: grid; grid-template-columns: 1fr minmax(50px, 40%); width: 65%; align-items: center }
.background { display: flex; align-items: center; gap: 9px; margin-top: 7px }
input[type=color] { width: 100%; padding: 0 2px; height: 27px }
.example { height: 92px; display: grid; place-items: center; border: 1px solid var(--edge); font: 14px var(--mono) }
footer { border-top: 0 }
</style>
