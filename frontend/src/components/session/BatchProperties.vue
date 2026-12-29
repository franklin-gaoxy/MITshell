<script setup lang="ts">
import { ref } from 'vue'
import { cursorStyles, encodings, fonts, terminalThemes } from '../../core/display'
import { usePreferences } from '../../core/settings'
import type { Profile } from '../../core/ssh'
import DialogFrame from '../common/DialogFrame.vue'

const props = defineProps<{ items: Profile[]; folders: string[]; busy: boolean; error: string }>()
const emit = defineEmits<{ cancel: []; save: [items: Profile[]] }>()
const prefs = usePreferences()
const first = props.items[0]
const fields = { group: '文件夹', user: '用户名', port: '端口号', encoding: '字符编码', description: '说明',
  theme: '配色方案', font: '字体', size: '字号', lineHeight: '行间距', cursorStyle: '光标', highlightId: '突出显示集' }
const enabled = ref<(keyof typeof fields)[]>([])
const draft = ref({
  ...first, description: first.description ?? '', encoding: first.encoding ?? 'UTF-8',
  theme: first.display?.theme ?? prefs.effective.theme, font: first.display?.font ?? prefs.effective.fontFamily,
  size: first.display?.size ?? prefs.effective.fontSize, lineHeight: first.display?.lineHeight ?? prefs.effective.lineHeight,
  cursorStyle: first.display?.cursorStyle ?? 'block', highlightId: first.display?.highlightId ?? '',
})

// 只合并勾选字段，避免把首行的其他设置带到所有会话。
function save() {
  if (!enabled.value.length || props.busy) return
  const items = props.items.map(profile => {
    const copy = { ...profile }
    for (const key of enabled.value) {
      const value = draft.value[key]
      if (['group', 'user', 'port', 'encoding', 'description'].includes(key)) Object.assign(copy, { [key]: value })
      else {
        copy.display = { ...copy.display, [key]: value }
        if (key === 'highlightId' && !value) delete copy.display.highlightId
      }
    }
    return copy
  })
  emit('save', items)
}
</script>

<template>
  <DialogFrame title="批量修改属性" class="ssh-confirm batch-edit" @cancel="emit('cancel')">
    <section class="property-page" :inert="busy">
      <p>已选 {{ items.length }} 个会话。以下预填首个会话的值，仅修改勾选项，下次连接时生效。</p>
      <fieldset>
        <legend>应用到所选会话</legend>
        <div v-for="(label, key) in fields" :key="key" class="edit-row">
          <label><input v-model="enabled" type="checkbox" :value="key">{{ label }}</label>
          <div :inert="!enabled.includes(key)">
            <select v-if="key === 'group'" v-model="draft.group" :aria-label="label">
              <option value="">所有会话（根目录）</option>
              <option v-for="name in folders" :key="name">{{ name }}</option>
            </select>
            <input v-else-if="key === 'user'" v-model.trim="draft.user" :aria-label="label" maxlength="253" autocomplete="off">
            <input v-else-if="key === 'port'" v-model.number="draft.port" :aria-label="label" type="number" min="1" max="65535">
            <select v-else-if="key === 'encoding'" v-model="draft.encoding" :aria-label="label">
              <option v-for="name in encodings" :key="name">{{ name }}</option>
            </select>
            <textarea v-else-if="key === 'description'" v-model="draft.description" :aria-label="label" maxlength="512" rows="2" />
            <select v-else-if="key === 'theme'" v-model="draft.theme" :aria-label="label">
              <option v-for="(name, id) in terminalThemes" :key="id" :value="id">{{ name }}</option>
            </select>
            <select v-else-if="key === 'font'" v-model="draft.font" :aria-label="label">
              <option v-for="name in fonts" :key="name">{{ name }}</option>
            </select>
            <input v-else-if="key === 'size'" v-model.number="draft.size" :aria-label="label" type="number" min="8" max="48">
            <input v-else-if="key === 'lineHeight'" v-model.number="draft.lineHeight" :aria-label="label" type="number" step="0.05" min="1" max="3">
            <select v-else-if="key === 'cursorStyle'" v-model="draft.cursorStyle" :aria-label="label">
              <option v-for="(name, id) in cursorStyles" :key="id" :value="id">{{ name }}</option>
            </select>
            <select v-else v-model="draft.highlightId" :aria-label="label">
              <option value="">无</option>
              <option v-for="set in prefs.highlightSets" :key="set.id" :value="set.id">{{ set.name }}</option>
            </select>
          </div>
        </div>
      </fieldset>
      <div v-if="error" role="alert" class="warn">{{ error }}</div>
    </section>
    <footer>
      <button class="primary" :disabled="busy || !enabled.length" @click="save">确定</button>
      <button :disabled="busy" @click="emit('cancel')">取消</button>
    </footer>
  </DialogFrame>
</template>

<style scoped>
.batch-edit { width: min(510px, 95vw) }
.batch-edit section { padding: 4px 14px 0; overflow: auto }
.batch-edit fieldset { margin-top: 10px }
.edit-row { display: grid; grid-template-columns: 110px minmax(0,1fr); margin-block: 5px; align-items: center }
.edit-row label { display: flex; align-items: center; gap: 5px }
.edit-row div[inert] { opacity: .52 }
.edit-row div > * { width: 100%; resize: none }
</style>
