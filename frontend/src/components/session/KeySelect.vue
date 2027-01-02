<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { KeyInfo, KeyPort } from '../../adapters/host'
import KeyManager from './KeyManager.vue'

const props = defineProps<{ port: KeyPort; keyOnly?: boolean }>()
const model = defineModel<string>()
const select = ref<HTMLSelectElement>()
defineExpose({ focus: () => select.value?.focus() })
const items = ref<KeyInfo[]>([])
const dialog = ref<'list' | 'import'>()
const error = ref('')
// 读取失败不清除会话原有引用。
onMounted(async () => {
  if (!props.port) return
  try { items.value = await props.port.ListKeys() }
  catch (err) { error.value = String(err) }
})
// 将刚导入或创建的密钥加入当前会话可用列表。
function choose(key: KeyInfo) {
  if (!items.value.some(item => item.id === key.id)) items.value.push(key)
  model.value = key.id
  dialog.value = undefined
  error.value = ''
}
</script>

<template>
  <div class="key-select">
    <label>用户密钥
      <select ref="select" v-model="model" aria-keyshortcuts="Alt+K" aria-label="用户密钥">
        <option :value="undefined">{{ keyOnly ? '请选择或导入密钥' : '密码或登录时选择' }}</option>
        <option v-if="model && !items.some(item => item.id === model)" :value="model">原密钥不可用</option>
        <option v-for="key in items" :key="key.id" :value="key.id">{{ key.name }}（{{ key.algorithm }}）</option>
      </select>
    </label>
    <button type="button" title="从本地导入私钥" @click="dialog = 'import'">导入…</button>
    <button type="button" title="打开密钥管理" @click="dialog = 'list'">管理…</button>
    <div v-if="error" role="alert" class="warn">{{ error }}</div>
    <Teleport to="main">
      <KeyManager v-if="dialog" :port="port" :initial="model" picking :add-local="dialog === 'import'" @pick="choose" @cancel="dialog = undefined" />
    </Teleport>
  </div>
</template>

<style scoped>
.key-select { display: grid; grid-template-columns: minmax(0,1fr) auto auto; align-items: center; gap: 5px }
label { display: grid; grid-template-columns: var(--key-label, 94px) minmax(0,1fr); align-items: center }
select { width: 100%; min-width: 0; height: 26px; border: 1px solid var(--edge); background: var(--paper); font: inherit }
button { padding: 0 7px; height: 26px; border: 1px solid var(--edge); background: var(--skin-button, var(--face)) }
button:hover { background: var(--hover) }
.warn { grid-column: 1 / -1 }
</style>
