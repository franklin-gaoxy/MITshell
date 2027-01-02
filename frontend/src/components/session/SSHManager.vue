<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import KeySelect from './KeySelect.vue'
import BatchProperties from './BatchProperties.vue'
import { useCatalogActions } from '../../composables/useCatalogActions'
import { pastedProfile } from '../../core/catalog'
import { encodings } from '../../core/display'
import DialogFrame from '../common/DialogFrame.vue'
import BatchSessionDialog from './BatchSessionDialog.vue'
import SessionCatalog from './SessionCatalog.vue'
import SessionProperties from './SessionProperties.vue'
import { newProfile, sessionDefaults, endpoint, profilesError, type Profile } from '../../core/ssh'
import { credentialKey, secretError, type Secret } from '../../core/secrets'
import { usePreferences } from '../../core/settings'
import type { useSSH } from '../../composables/useSSH'

const emit = defineEmits<{ browse: [display: NonNullable<Profile['display']>] }>()
const { ssh } = defineProps<{ ssh: ReturnType<typeof useSSH> }>()
const prefs = usePreferences()
const panel = ssh.panel!
const catalog = ref<InstanceType<typeof SessionCatalog>>()
const invalid = computed(() => prefs.saved.profiles === undefined ? '' : profilesError(prefs.saved.profiles))
const profiles = computed(() => invalid.value ? [] : (prefs.saved.profiles ?? []) as Profile[])
const { groups, directory, removing, skipNext, requestRemove, editing, edited, copied, folderDialog, saveFolder, copy, paste,
  updateProfiles, saveMultiple, remove } = useCatalogActions(ssh, profiles, catalog)
// 新建和默认属性采用同一模板，打开已有配置不会套用新值。
const fresh = () => newProfile(prefs.saved.sessionDefaults, !!prefs.saved.theme)
const editor = ref(panel.editor ?? (panel.fresh ? { index: -1, profile: fresh() } : undefined))
const batch = ref<Profile>()
const queue = ref<Profile[]>([])
const position = ref(0)
const stopping = ref(false)
const failures = ref<string[]>([])
const loading = ref(false)
const progress = computed(() => '批量连接（' + (position.value + 1) + '/' + queue.value.length + '）')
// 自动连接失败后恢复的对话框直接显示登录框，不再重复连接。
const login = ref(panel.prompt && panel.initial ? { ...panel.initial, encoding: panel.initial.encoding ?? 'UTF-8' } : undefined)
const password = ref('')
const keyId = ref(panel.initial?.keyId)
const method = ref<'password' | 'key'>(panel.prompt?.method ?? 'password')
const cancelButton = ref<HTMLButtonElement>()
const passwordInput = ref<HTMLInputElement>()
const keyInput = ref<InstanceType<typeof KeySelect>>()
// 每台主机默认记住成功登录的方式，仍可手动取消。
const remember = ref(!prefs.readOnly)
const saved = ref<Secret | undefined>(panel.prompt?.secret)
const error = computed(() => ssh.error || invalid.value)

// 从当前目录与默认会话属性建立统一模板。
function openBatch(group: string) {
  if (ssh.busy || prefs.readOnly || invalid.value) return
  ssh.error = ''
  batch.value = { ...fresh(), group }
}
// 配置及凭据通过同一次桌面调用保存，不逐台尝试连接。
async function createBatch(items: Profile[], password: string) {
  if (!batch.value || ssh.busy || prefs.readOnly || invalid.value || !items.length) return false
  const index = profiles.value.length
  const modifiedAt = Date.now()
  const list = [...profiles.value, ...items.map(/* 统一创建时间 */ p => ({ ...p, modifiedAt }))]
  // 密钥批次只保存引用，不创建空密码。
  if (!await ssh.save({ profiles: list }, items[0].keyId ? undefined : { count: items.length, password })) return false
  batch.value = undefined
  await nextTick()
  catalog.value?.saved(index)
  return true
}

function edit(profile: Profile, index = -1) {
  ssh.error = ''
  editor.value = { index, profile }
}
// 保留原有“复制为”工作流，允许先编辑再保存。
function duplicate(i: number) {
  const source = profiles.value[i]
  if (source) edit(pastedProfile(source, source.group, profiles.value))
}
// 单选保留完整属性窗口，多选只开放可共同修改的字段。
function properties(indices: number[]) {
  ssh.error = ''
  if (indices.length === 1) edit(profiles.value[indices[0]], indices[0])
  else editing.value = indices
}
// 属性密码仅作为独立参数传递，不进入 Profile、偏好或运行标签。
async function submitProfile(profile: Profile, save: boolean, connectAfter: boolean, value: string, persist: boolean) {
  if (!editor.value || invalid.value || ssh.busy || loading.value) return false
  if (panel.editor?.mode === 'default') {
    if (!await ssh.save({ sessionDefaults: sessionDefaults(profile) })) return false
    ssh.cancel()
    return true
  }
  if (save) {
    const index = editor.value.index < 0 ? profiles.value.length : editor.value.index
    if (!await updateProfiles([index], [profile], persist ? value : '')) return false
    ssh.applyAppearance(profile)
    if (!connectAfter) {
      editor.value = undefined
      if (panel.fresh) ssh.cancel()
      else {
        await nextTick()
        catalog.value?.saved(index)
      }
      return true
    }
    profile = profiles.value[index]
    editor.value = { index, profile }
  }
  if (!value) await attempt(profile)
  else {
    // 直接使用本次输入，指纹确认期间保留它。不能因临时密码被拒而删除原凭据。
    const result = await ssh.connect(profile, value, '')
    if (result !== 'connected') {
      askLogin(profile, result === 'trust' ? { method: 'password', password: value, keyFile: '' } : undefined, ssh.error)
      remember.value = persist
    }
  }
  return true
}
// 每个会话单独读取凭据，遇到手动登录或指纹确认时等待用户操作。
async function start(items: Profile[]) {
  if (loading.value || ssh.busy || panel.multiple || !items.length) return
  if (items.length > 1) {
    panel.multiple = true
    queue.value = items
    position.value = 0
    stopping.value = false
    failures.value = []
  }
  await attempt(items[0])
}
// 清除上一台的密码、密钥选择和指纹，避免串用。
function resetLogin() {
  password.value = ''
  keyId.value = undefined
  saved.value = undefined
  remember.value = !prefs.readOnly
  login.value = undefined
  ssh.error = ''
  ssh.fingerprint = ''
}
async function advance(reason = '') {
  if (!panel.multiple) return
  if (reason) failures.value.push(queue.value[position.value].name + '：' + reason)
  resetLogin()
  if (!stopping.value && position.value + 1 < queue.value.length) {
    position.value++
    await nextTick()
    return attempt(queue.value[position.value])
  }
  if (!failures.value.length) { ssh.cancel(); return }
  panel.multiple = false
  stopping.value = false
  ssh.error = failures.value.length + ' 个会话未连接。' + failures.value.slice(0, 3).join('；')
}
function askLogin(profile: Profile, secret?: Secret, error = '') {
  ssh.error = error
  method.value = secret?.method ?? (profile.keyId ? 'key' : 'password')
  login.value = { ...profile, encoding: profile.encoding ?? 'UTF-8' }
  // 只在指纹确认期间复用原凭据，重试时不能覆盖用户重新选择的密钥。
  saved.value = ssh.fingerprint ? secret : undefined
  remember.value = !prefs.readOnly
  password.value = ''
  keyId.value = profile.keyId
}
// 双击会话时优先用记住的凭据直连；没有记住、被拒绝或需要核对指纹时才弹登录框。
async function attempt(profile: Profile): Promise<void> {
  if (ssh.busy || loading.value) return
  loading.value = true
  ssh.error = ''
  let secret: Secret | undefined
  try {
    // 临时修改主机、端口或用户时不能把同名会话的已存凭据发往其他端点。
    const stored = profiles.value.find(p => credentialKey(p) === credentialKey(profile))
    if (stored && endpoint(stored) !== endpoint(profile) && !profile.keyId) { askLogin(profile); return }
    // 已明确选择密钥的会话不读取上次记住的密码。
    const { value, found } = profile.keyId
      ? { value: { method: 'key' as const, keyFile: 'managed:' + profile.keyId, password: '' }, found: true }
      : await ssh.host.secrets.LoadSecret(credentialKey(profile))
    const invalid = secretError(value)
    if (found && invalid) throw new Error(invalid)
    secret = found ? value : undefined
  } catch (e) { askLogin(profile, undefined, String(e)); return }
  finally { loading.value = false }
  if (stopping.value) { ssh.cancel(); return }
  if (!secret) { askLogin(profile); return }
  const outcome = await ssh.autoConnect(profile, secret)
  if (panel.multiple && (stopping.value || outcome === 'connected' || outcome === 'failed')) {
    await advance(outcome === 'failed' ? ssh.error : '')
    return
  }
  if (outcome === 'trust') askLogin(profile, secret)
  else if (outcome === 'rejected') askLogin(profile, secret.method === 'key' ? secret : undefined, ssh.error)
  // 复制连接、重连等只显示登录框的入口，失败原因需要登录框承载。
  else if (outcome === 'failed' && ssh.panel?.initial) askLogin(profile, undefined, ssh.error)
}
if (panel.initial && !panel.prompt) void attempt(panel.initial)

async function connect() {
  if (!login.value || ssh.busy || loading.value) return
  const profile = login.value
  // 核对指纹的第二次连接沿用发起连接时的凭据，不读取输入框。
  const reuse = !!saved.value && !!ssh.fingerprint
  const secret: Secret = reuse ? saved.value! : method.value === 'key'
    ? { method: 'key', password: '', keyFile: keyId.value ? 'managed:' + keyId.value : '' }
    : { method: 'password', password: password.value, keyFile: '' }
  if (!reuse && secret.method === 'key' && !secret.keyFile) { ssh.error = '请选择或导入用户密钥'; keyInput.value?.focus(); return }
  // 指纹确认时沿用原凭据。手动登录只在成功后提交，不保存取消或失败的尝试。
  const outcome = await ssh.connect({ ...profile }, secret.password, secret.keyFile, reuse ? undefined : remember.value)
  if (!ssh.fingerprint) {
    password.value = ''
    if (outcome === 'connected') keyId.value = undefined
  }
  await nextTick()
  if (outcome === 'connected') {
    await advance()
    return
  }
  if (ssh.fingerprint) cancelButton.value?.focus()
  else if (ssh.error) (method.value === 'password' ? passwordInput.value : keyInput.value)?.focus()
}
function cancel() {
  if (ssh.busy || loading.value) return
  const wasLogin = !!login.value
  resetLogin()
  if (panel.multiple) ssh.cancel()
  else if (wasLogin && !panel.initial) return
  else if (directory.value) directory.value = undefined
  else if (editing.value) editing.value = undefined
  else if (batch.value) batch.value = undefined
  else if (removing.value !== undefined) removing.value = undefined
  else if (editor.value && !panel.fresh) editor.value = undefined
  else ssh.cancel()
}
</script>

<template>
  <SessionCatalog v-if="!panel.initial && !panel.fresh" ref="catalog" :profiles="profiles"
    :folders="groups" :copied="copied" :startup="prefs.saved.showSessionsOnStartup !== false" :busy="ssh.busy || loading || !!panel.multiple" :readonly="prefs.readOnly"
    :error="directory || editing || batch || editor || login || removing !== undefined ? '' : error"
    @batch="openBatch" @create="group => edit({ ...fresh(), group })" @edit="properties" @duplicate="duplicate" @copy="copy" @paste="paste"
    @mkdir="folderDialog" @rmdir="path => folderDialog('', path)"
    @remove="requestRemove" @login="start" @cancel="cancel"
    @startup="value => ssh.save({ showSessionsOnStartup: value })" />
  <DialogFrame v-if="directory" :title="directory.deleting ? '删除文件夹' : '新建文件夹'" class="ssh-confirm folder-dialog" @cancel="cancel">
    <div v-if="directory.deleting" class="message">确定删除空文件夹“{{ directory.deleting }}”？</div>
    <div v-else class="login-body">
      <div>位置：所有会话{{ directory.parent ? '\\' + directory.parent : '' }}</div>
      <label>文件夹名称<input v-model.trim="directory.name" maxlength="253" autofocus :disabled="ssh.busy"
        aria-label="文件夹名称" @input="ssh.error = ''" @keydown.enter.prevent="!$event.isComposing && !$event.repeat && saveFolder()"></label>
    </div>
    <div v-if="error" class="warn" role="alert">{{ error }}</div>
    <footer>
      <label v-if="directory.deleting" class="remember-paste"><input type="checkbox" v-model="skipNext">不再确认删除空文件夹</label>
      <button :disabled="ssh.busy || (!directory.deleting && !directory.name)" @click="saveFolder()">{{ directory.deleting ? '确认删除' : '确定' }}</button>
      <button :disabled="ssh.busy" :autofocus="!!directory.deleting" @click="cancel">取消</button>
    </footer>
  </DialogFrame>
  <BatchProperties v-if="edited" :items="edited" :folders="groups" :busy="ssh.busy" :error="error"
    @save="saveMultiple" @cancel="cancel" />
  <BatchSessionDialog v-if="batch" :keys="ssh.host.keys" :initial="batch" :profiles="profiles" :groups="groups" :busy="ssh.busy"
    :error="error" :submit="createBatch" @clear-error="ssh.error = ''" @cancel="cancel" />
  <SessionProperties v-if="editor" :logs="ssh.host.logs" :directory="ssh.host.directory" :keys="ssh.host.keys" :initial="editor.profile" :mode="panel.editor?.mode" :editing="editor.index >= 0"
    :groups="groups" :busy="ssh.busy || loading || !!login" :error="login ? '' : error"
    :submit-profile="submitProfile" @browse="emit('browse', $event)" @cancel="cancel" />
  <DialogFrame v-if="removing !== undefined" title="删除会话" class="ssh-confirm" @cancel="cancel">
    <div class="message">确定删除所选的 {{ removing.length }} 个会话及其已保存的凭据？现有连接不受影响。
      <div v-for="i in removing" :key="i">{{ profiles[i]?.group ? profiles[i].group + '\\' : '' }}{{ profiles[i]?.name }}</div>
    </div>
    <div v-if="ssh.error" role="alert" class="warn">{{ ssh.error }}</div>
    <footer>
      <label class="remember-paste"><input type="checkbox" v-model="skipNext">不再确认删除会话</label>
      <button :disabled="ssh.busy" @click="remove()">确认删除</button>
      <button :disabled="ssh.busy" autofocus @click="cancel">取消</button>
    </footer>
  </DialogFrame>
  <DialogFrame v-if="panel.multiple && !login" class="ssh-confirm" :title="progress" @cancel="stopping = true">
    <div class="message">正在连接 {{ queue[position].name }}…</div>
    <footer><button :disabled="stopping" @click="stopping = true">{{ stopping ? '正在停止…' : '停止后续连接' }}</button></footer>
  </DialogFrame>
  <DialogFrame v-if="login" class="ssh-login"
    :title="panel.multiple ? progress : panel.reconnect ? '重新连接' : panel.initial && !panel.saved ? '复制 SSH 连接' : 'SSH 登录'" @cancel="cancel">
    <div class="login-body" :inert="loading">
      <strong>{{ login.name }}</strong>
      <code>{{ endpoint(login) }}</code>
      <template v-if="ssh.fingerprint">
        <p>首次连接，请与管理员核对主机密钥指纹，确认一致后再信任。</p>
        <code>{{ ssh.fingerprint }}</code>
      </template>
      <template v-else>
        <label>字符编码<select v-model="login.encoding" :disabled="ssh.busy">
          <option v-for="name in encodings" :key="name">{{ name }}</option>
        </select></label>
        <fieldset class="auth-method">
          <legend>身份验证方法</legend>
          <label class="radio"><input type="radio" v-model="method" value="password" :disabled="ssh.busy">密码</label>
          <label class="radio"><input type="radio" v-model="method" value="key" :disabled="ssh.busy">Public Key</label>
        </fieldset>
        <template v-if="method === 'password'">
          <label>密码<input ref="passwordInput" v-model="password" type="password" autocomplete="off"
            autofocus :disabled="ssh.busy" :placeholder="remember ? '登录成功后加密保存' : '仅本次连接使用'"
            @keydown.enter.prevent="!$event.isComposing && !$event.repeat && connect()"></label>
          <label class="check"><input v-model="remember" type="checkbox" :disabled="ssh.busy || prefs.readOnly">记住密码(R)</label>
          <small>登录成功后使用 Windows 账户加密保存。取消勾选可仅用于本次登录。</small>
        </template>
        <template v-else>
          <KeySelect ref="keyInput" v-model="keyId" :port="ssh.host.keys" key-only :inert="ssh.busy" @update:model-value="ssh.error = ''" />
          <label class="check"><input v-model="remember" type="checkbox" :disabled="ssh.busy || prefs.readOnly">记住此密钥(R)</label>
          <small>导入的私钥会加密保存在密钥管理器中。勾选后，登录成功时将此密钥关联到会话。</small>
        </template>
      </template>
      <div v-if="ssh.error" class="warn" role="alert">{{ ssh.error }}</div>
    </div>
    <footer :inert="loading">
      <button class="primary" :disabled="ssh.busy" @click="connect">{{ ssh.busy ? '正在连接…' : ssh.fingerprint ? '信任并连接' : '连接' }}</button>
      <button v-if="panel.multiple" :disabled="ssh.busy" @click="advance('已跳过')">跳过</button>
      <button ref="cancelButton" :disabled="ssh.busy" @click="cancel">{{ panel.multiple ? '取消剩余' : '取消' }}</button>
    </footer>
  </DialogFrame>
</template>
