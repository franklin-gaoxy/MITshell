<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { KeyInfo, KeyPort } from '../../adapters/host'
import DialogFrame from '../common/DialogFrame.vue'

const props = defineProps<{ port: KeyPort; picking?: boolean; initial?: string; addLocal?: boolean }>()
const emit = defineEmits<{ cancel: []; pick: [key: KeyInfo] }>()
const items = ref<KeyInfo[]>([])
const selected = ref(props.initial ?? '')
const current = computed(() => items.value.find(item => item.id === selected.value))
const edit = ref<'create' | 'import'>()
const name = ref('')
const path = ref('')
const passphrase = ref('')
const busy = ref(false)
const error = ref('')
const copied = ref(false)

// 只读取公开信息，选定密钥后可核对指纹和公钥。
onMounted(async () => {
  try {
    items.value = await props.port.ListKeys()
    if (!current.value) selected.value = items.value[0]?.id ?? ''
    if (props.addLocal) await begin('import')
  } catch (err) { error.value = String(err) }
})
// 从桌面文件选择器取路径，不把私钥内容读入 WebView。
async function browse() {
  busy.value = true
  try {
    const file = await props.port.PickPrivateKey()
    if (!file) return
    path.value = file
    passphrase.value = ''
    if (!name.value) name.value = file.split(/[\\/]/).pop()?.slice(0, 80) ?? ''
  } catch (err) { error.value = String(err) }
  finally { busy.value = false }
}
// 在当前对话框切换创建和导入表单。
async function begin(mode: 'create' | 'import') {
  name.value = path.value = passphrase.value = error.value = ''
  edit.value = mode
  if (mode === 'import') await browse()
}
// 创建或导入后回到列表，选择模式下直接回填会话。
async function save() {
  if (busy.value || !name.value || !edit.value || (edit.value === 'import' && !path.value)) return
  busy.value = true
  error.value = ''
  try {
    const key = edit.value === 'create' ? await props.port.CreateKey(name.value)
      : await props.port.ImportKey(name.value, path.value, passphrase.value)
    items.value.push(key)
    selected.value = key.id
    copied.value = false
    edit.value = undefined
    if (props.picking) emit('pick', key)
  } catch (err) { error.value = String(err) }
  finally { passphrase.value = ''; busy.value = false }
}
// 剪贴板仅包含可部署到服务器的公钥。
async function copyPublic(event: MouseEvent) {
  const view = (event.currentTarget as HTMLElement).ownerDocument.defaultView!
  if (!current.value) return
  try { await view.navigator.clipboard.writeText(current.value.public); copied.value = true }
  catch { error.value = '复制失败，请选中下方公钥手动复制。' }
}
// 放弃尚未提交的表单，不影响已保存的密钥。
function cancel() {
  if (busy.value) return
  passphrase.value = error.value = ''
  if (edit.value && !props.addLocal) edit.value = undefined
  else emit('cancel')
}
</script>

<template>
  <DialogFrame class="ssh-confirm key-manager" :title="edit ? edit === 'create' ? '创建用户密钥' : '添加本地私钥' : '密钥管理'" @cancel="cancel">
    <section :inert="busy">
      <template v-if="edit">
        <fieldset>
          <legend>{{ edit === 'create' ? 'Ed25519 密钥对' : 'OpenSSH / PEM 私钥' }}</legend>
          <label>名称<input v-model.trim="name" aria-label="密钥名称" maxlength="80" autofocus autocomplete="off"></label>
          <template v-if="edit === 'import'">
            <label>私钥文件<span><input :value="path" readonly aria-label="导入私钥路径"><button @click="browse">浏览…</button></span></label>
            <label>私钥口令<input v-model="passphrase" type="password" aria-label="私钥口令" autocomplete="new-password" placeholder="未加密的私钥留空"></label>
          </template>
          <p>私钥由当前 Windows 账户加密保存在数据目录的 Keys 文件夹中。{{ edit === 'import' ? '保留原文件，不保存口令。' : '请将生成的公钥添加到目标服务器。' }}</p>
        </fieldset>
      </template>
      <template v-else>
        <div class="key-tools"><button @click="begin('create')">创建密钥…</button><button @click="begin('import')">添加密钥…</button></div>
        <div class="key-list">
          <table>
            <thead><tr><th>名称</th><th>类型</th><th>指纹</th></tr></thead>
            <tbody><tr v-for="key in items" :key="key.id" tabindex="0" :aria-selected="selected === key.id"
              @click="selected = key.id; copied = false" @keydown.enter="selected = key.id; copied = false" @dblclick="picking && emit('pick', key)">
              <td :title="key.name">{{ key.name }}</td><td>{{ key.algorithm }}</td><td :title="key.fingerprint">{{ key.fingerprint }}</td>
            </tr></tbody>
          </table>
          <p v-if="!items.length">暂无密钥。可创建新密钥或添加已有的本地私钥。</p>
        </div>
        <fieldset>
          <legend>OpenSSH 公钥</legend>
          <p v-if="current" class="fingerprint">{{ current.fingerprint }}</p>
          <textarea :value="current?.public ?? ''" readonly rows="3" aria-label="公钥" spellcheck="false" />
          <button :disabled="!current" @click="copyPublic">{{ copied ? '已复制' : '复制公钥' }}</button>
        </fieldset>
      </template>
      <p v-if="error" class="warn" role="alert">{{ error }}</p>
    </section>
    <footer>
      <button v-if="edit" class="primary" :disabled="busy || !name || (edit === 'import' && !path)" @click="save">{{ edit === 'create' ? '创建' : '添加' }}</button>
      <button v-else-if="picking" class="primary" :disabled="!current" @click="current && emit('pick', current)">选择</button>
      <button :disabled="busy" @click="cancel">{{ edit || picking ? '取消' : '关闭' }}</button>
    </footer>
  </DialogFrame>
</template>

<style scoped>
section { padding: 10px 12px; overflow: auto }
fieldset { min-width: 0; border: 1px solid var(--line); margin: 6px 0; padding: 10px }
label { display: grid; grid-template-columns: 82px minmax(0, 1fr); align-items: center; margin: 7px 0 }
.key-tools, span { display: flex; gap: 6px }
span input { flex: 1; min-width: 0 }
section button { border: 1px solid var(--edge); background: var(--skin-button, var(--face)); padding: 0 12px; height: 27px }
section button:hover:enabled { background: var(--hover) }
.key-list { height: min(200px, 32vh); overflow: auto; border: 1px solid var(--edge); background: var(--paper); margin: 8px 0 }
table { width: 100%; table-layout: fixed; border-collapse: collapse }
th, td { text-align: left; padding: 0 5px; height: var(--item-h); overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
th { position: sticky; top: 0; background: var(--face); font-weight: 400 }
tr:hover { background: var(--hover) }
tr[aria-selected=true] { background: var(--selected) }
p { margin: 7px; line-height: 1.5; overflow-wrap: anywhere }
textarea, .fingerprint { user-select: text; font-family: var(--mono) }
textarea { width: 100%; resize: none; padding: 4px; background: var(--paper); color: var(--text); margin-bottom: 6px }
</style>
