<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { encodings } from '../../core/display'
import DialogFrame from '../common/DialogFrame.vue'
import SessionCatalog from './SessionCatalog.vue'
import SessionProperties from './SessionProperties.vue'
import { blank, endpoint, profilesError, type Profile } from '../../core/ssh'
import { usePreferences } from '../../core/settings'
import type { useSSH } from '../../composables/useSSH'

const { ssh } = defineProps<{ ssh: ReturnType<typeof useSSH> }>()
const prefs = usePreferences()
const panel = ssh.panel!
const catalog = ref<InstanceType<typeof SessionCatalog>>()
const invalid = computed(() => prefs.saved.profiles === undefined ? '' : profilesError(prefs.saved.profiles))
const profiles = computed(() => invalid.value ? [] : (prefs.saved.profiles ?? []) as Profile[])
const groups = computed(() => [...new Set(profiles.value.map(p => p.group).filter(Boolean))])
const editor = ref(panel.fresh ? { index: -1, profile: blank() } : undefined)
const removing = ref<number>()
const login = ref<Profile>()
const password = ref('')
const cancelButton = ref<HTMLButtonElement>()
const passwordInput = ref<HTMLInputElement>()
const error = computed(() => ssh.error || invalid.value)

function edit(profile: Profile, index = -1) {
  ssh.error = ''
  editor.value = { index, profile }
}
function duplicate(i: number) {
  const p = profiles.value[i]
  edit({ ...p, name: p.name + ' 副本', modifiedAt: undefined })
}
async function save(profile: Profile) {
  if (!editor.value || invalid.value) return
  const list = profiles.value.slice()
  const index = editor.value.index < 0 ? list.length : editor.value.index
  list[index] = { ...profile, modifiedAt: Date.now() }
  if (!await ssh.save({ profiles: list })) return
  editor.value = undefined
  if (panel.fresh) ssh.cancel()
  else {
    await nextTick()
    catalog.value?.saved(index)
  }
}
async function remove() {
  if (removing.value === undefined) return
  const list = profiles.value.slice()
  list.splice(removing.value, 1)
  if (!await ssh.save({ profiles: list })) return
  removing.value = undefined
  await nextTick()
  catalog.value?.removed()
}
function askLogin(profile: Profile) {
  ssh.error = ''
  login.value = { ...profile, encoding: profile.encoding ?? 'UTF-8' }
}
if (panel.initial) askLogin(panel.initial)

async function connect() {
  if (!login.value || ssh.busy) return
  await ssh.connect({ ...login.value }, password.value)
  if (!ssh.fingerprint) password.value = ''
  await nextTick()
  if (ssh.fingerprint) cancelButton.value?.focus()
  else if (ssh.error) passwordInput.value?.focus()
}
function cancel() {
  if (ssh.busy) return
  password.value = ''
  ssh.error = ''
  ssh.fingerprint = ''
  if (login.value && !panel.initial) login.value = undefined
  else if (removing.value !== undefined) removing.value = undefined
  else if (editor.value && !panel.fresh) editor.value = undefined
  else ssh.cancel()
}
</script>

<template>
  <SessionCatalog v-if="!panel.initial && !panel.fresh" ref="catalog" :profiles="profiles"
    :startup="prefs.saved.showSessionsOnStartup !== false" :busy="ssh.busy" :readonly="prefs.readOnly"
    :error="editor || login || removing !== undefined ? '' : error"
    @create="group => edit({ ...blank(), group })" @edit="i => edit(profiles[i], i)" @copy="duplicate"
    @remove="i => { ssh.error = ''; removing = i }" @login="askLogin" @cancel="cancel"
    @startup="value => ssh.save({ showSessionsOnStartup: value })" />
  <SessionProperties v-if="editor" :initial="editor.profile" :editing="editor.index >= 0"
    :groups="groups" :busy="ssh.busy" :error="login ? '' : error"
    @save="save" @login="askLogin" @cancel="cancel" />
  <DialogFrame v-if="removing !== undefined" title="删除会话" class="ssh-confirm" @cancel="cancel">
    <div class="message">确定删除“{{ profiles[removing]?.name }}”？现有连接不受影响。</div>
    <div v-if="ssh.error" role="alert" class="warn">{{ ssh.error }}</div>
    <footer>
      <button :disabled="ssh.busy" @click="remove">确认删除</button>
      <button :disabled="ssh.busy" autofocus @click="cancel">取消</button>
    </footer>
  </DialogFrame>
  <DialogFrame v-if="login" class="ssh-login"
    :title="panel.reconnect ? '重新连接' : panel.initial ? '复制 SSH 连接' : 'SSH 登录'" @cancel="cancel">
    <div class="login-body">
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
        <label>密码<input ref="passwordInput" v-model="password" type="password" autocomplete="off"
          autofocus :disabled="ssh.busy" placeholder="仅本次连接使用"
          @keydown.enter.prevent="!$event.isComposing && !$event.repeat && connect()"></label>
        <small>密码不会保存。服务器允许无认证登录时可留空。</small>
      </template>
      <div v-if="ssh.error" class="warn" role="alert">{{ ssh.error }}</div>
    </div>
    <footer>
      <button class="primary" :disabled="ssh.busy" @click="connect">{{ ssh.busy ? '正在连接…' : ssh.fingerprint ? '信任并连接' : '连接' }}</button>
      <button ref="cancelButton" :disabled="ssh.busy" @click="cancel">取消</button>
    </footer>
  </DialogFrame>
</template>
