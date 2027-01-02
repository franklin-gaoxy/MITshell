<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import SessionAuthFields from './SessionAuthFields.vue'
import KeepAliveFields from './KeepAliveFields.vue'
import SessionLogFields from './SessionLogFields.vue'
import type { LogPort } from '../../core/logging'
import type { DirectoryPort, KeyPort } from '../../adapters/host'
import { validFolder } from '../../core/catalog'
import { encodings } from '../../core/display'
import { usePreferences } from '../../core/settings'
import { defaultsError, sessionDefaults, profileError, type Profile } from '../../core/ssh'
import DialogFrame from '../common/DialogFrame.vue'
import DisplayPreview from '../terminal/DisplayPreview.vue'
import DisplayFields from '../terminal/DisplayFields.vue'
import logo from '../../../../logo.svg'

const props = defineProps<{
  submitProfile: (profile: Profile, save: boolean, connect: boolean, password: string, remember: boolean) => Promise<boolean>
  logs: LogPort; directory: DirectoryPort; keys: KeyPort; initial: Profile; mode?: 'current' | 'default' | 'saved'; editing: boolean; groups: string[]; busy: boolean; error: string }>()
const emit = defineEmits<{ cancel: []; browse: [display: NonNullable<Profile['display']>] }>()
const prefs = usePreferences()
const password = ref('')
const remember = ref(!prefs.readOnly)
const draft = ref({ ...props.initial, encoding: props.initial.encoding ?? 'UTF-8', display: { ...props.initial.display } })
// 新建和切换托管密钥时明确告知保存行为，普通临时连接保持原有语义。
const saveOnConnect = computed(() => !prefs.readOnly && (!props.editing || draft.value.keyId !== props.initial.keyId || (!!password.value && remember.value)))
const categories = [
  { name: '连接', children: ['用户身份验证', 'SSH', '保持活动状态'] },
  { name: '终端', children: ['字符编码'] },
  { name: '外观', children: ['突出'] },
  { name: '高级', children: ['日志记录'] },
]
const defaults = props.mode === 'default'
const title = defaults ? '默认会话属性' : props.mode === 'current' ? '当前会话属性'
  : props.editing ? props.initial.name + ' 属性' : '新建会话属性'
const page = ref('连接')
const collapsed = ref<string[]>([])
const issue = ref('')
function toggle(name: string) {
  if (categories.find(group => group.name === name)?.children.includes(page.value)) page.value = name
  collapsed.value = collapsed.value.includes(name) ? collapsed.value.filter(v => v !== name) : [...collapsed.value, name]
}
function select(name: string) {
  const group = categories.find(g => g.children.includes(name))
  if (group && collapsed.value.includes(group.name)) toggle(group.name)
  page.value = name
  if (body.value) body.value.scrollTop = 0
}
const body = ref<HTMLElement>()
async function submit(save: boolean) {
  const p = { ...draft.value, display: { ...draft.value.display } }
  issue.value = defaults ? defaultsError(sessionDefaults(p)) : profileError(p)
  if (!issue.value && p.group && !props.groups.includes(p.group) && !validFolder(p.group)) issue.value = '文件夹路径无效'
  if (!issue.value && new TextEncoder().encode(password.value).length > 4096) issue.value = '密码不能超过 4096 字节'
  if (issue.value) {
    select(issue.value.includes('保持活动状态') ? '保持活动状态' : issue.value.includes('密码') ? '用户身份验证'
      : issue.value.includes('日志') ? '日志记录' : /字号|字体|行间距|配色|外观|光标/.test(issue.value) ? '外观' : /高亮|突出/.test(issue.value) ? '突出' : '连接')
    await nextTick()
    const label = defaults ? (issue.value.includes('端口') ? '端口号' : '用户名') : !p.name ? '名称' : !p.host ? '主机' : !p.user ? '用户名' : ''
    body.value?.querySelector<HTMLInputElement>(label ? '[aria-label="' + label + '"]' : 'input:invalid')?.focus()
    return
  }
  if (await props.submitProfile(p, save || saveOnConnect.value, !save, p.keyId || defaults ? '' : password.value, remember.value))
    password.value = ''
}
</script>

<template>
  <DialogFrame :title="title" class="ssh-properties" @cancel="emit('cancel')">
    <div class="property-grid" :inert="busy" @input="issue = ''">
      <aside>
        <div>类别(C):</div>
        <nav aria-label="会话属性类别">
          <div v-for="category in categories" :key="category.name" class="branch">
            <div>
              <button class="tree-toggle" :aria-label="(collapsed.includes(category.name) ? '展开' : '折叠') + category.name"
                :aria-expanded="!collapsed.includes(category.name)" @click="toggle(category.name)">{{ collapsed.includes(category.name) ? '+' : '−' }}</button>
              <button :aria-keyshortcuts="page === category.name ? 'Alt+C' : undefined" :aria-pressed="page === category.name" @click="select(category.name)">{{ category.name }}</button>
            </div>
            <div v-if="!collapsed.includes(category.name)" class="leaves">
              <div v-for="name in category.children" :key="name">
                <button :aria-keyshortcuts="page === name ? 'Alt+C' : undefined" :aria-pressed="page === name" @click="select(name)">{{ name }}</button>
              </div>
            </div>
          </div>
        </nav>
      </aside>
      <section ref="body" class="property-page">
        <h2>{{ page === '用户身份验证' || page === '保持活动状态' ? '连接 > ' + page : page === '日志记录' || page === '高级' ? '高级 > 日志记录' : page === '突出' ? '外观 > 突出' : page }}</h2>
        <template v-if="page === '连接'">
          <fieldset>
            <legend>常规</legend>
            <label v-if="!defaults">名称(N):<input v-model.trim="draft.name" aria-keyshortcuts="Alt+N" aria-label="名称" autofocus placeholder="新建会话" maxlength="253"></label>
            <label>协议(P):<select aria-keyshortcuts="Alt+P" aria-label="协议"><option>SSH</option></select></label>
            <label v-if="!defaults">主机(H):<input v-model.trim="draft.host" aria-keyshortcuts="Alt+H" aria-label="主机" placeholder="主机名或 IP 地址" spellcheck="false"></label>
            <label>端口号(O):<input v-model.number="draft.port" aria-keyshortcuts="Alt+O" aria-label="端口号" type="number" min="1" max="65535"></label>
            <label>用户名(U):<input v-model.trim="draft.user" aria-keyshortcuts="Alt+U" aria-label="用户名" autocomplete="off"></label>
            <label v-if="!defaults">文件夹(G):<input v-model.trim="draft.group" aria-keyshortcuts="Alt+G" aria-label="分组" list="ssh-groups" maxlength="253" placeholder="所有会话，例：机房\生产"></label>
            <datalist id="ssh-groups"><option v-for="group in groups" :key="group" :value="group" /></datalist>
            <SessionAuthFields v-if="!defaults" v-model:key-id="draft.keyId" v-model:password="password" v-model:remember="remember"
            :keys="keys" :editing="editing" :readonly="prefs.readOnly" />
            <div class="profile-symbol"><span>图标:</span><img :src="logo" alt="">MITshell</div>
            <label v-if="!defaults" class="profile-notes">说明(D):
              <textarea v-model="draft.description" aria-keyshortcuts="Alt+D" aria-label="说明" maxlength="512" placeholder="可选，请勿填写密码或密钥"></textarea>
            </label>
          </fieldset>
          <fieldset>
            <legend>连接选项</legend>
            <label>字符编码:<select v-model="draft.encoding" aria-label="字符编码">
              <option v-for="name in encodings" :key="name">{{ name }}</option>
            </select></label>
            <p v-if="defaults">仅预填新建会话的端口、用户名、字符编码、保活、外观和日志设置。用户名可留空。</p>
            <p v-else-if="password">{{ remember ? '确定或保存并连接时，使用当前 Windows 账户加密保存密码。' : '密码仅供本次连接使用。确定只保存会话属性，不修改原有凭据。' }}</p>
            <p v-else-if="mode === 'current'">“确定”{{ editing ? '更新已保存的会话' : '另存为新会话' }}并应用外观。连接参数下次从管理器打开时生效。</p>
            <p v-else-if="saveOnConnect">“保存并连接”先保存会话，再登录。登录成功后默认记住所用凭据。</p>
            <p v-else>“确定”保存会话属性。“连接”仅用于本次登录。</p>
          </fieldset>
        </template>
        <fieldset v-else-if="page === '用户身份验证'">
          <legend>登录</legend>
          <label>用户名(U):<input v-model.trim="draft.user" aria-keyshortcuts="Alt+U" aria-label="用户名" autocomplete="off"></label>
          <SessionAuthFields v-if="!defaults" v-model:key-id="draft.keyId" v-model:password="password" v-model:remember="remember"
            :keys="keys" :editing="editing" :readonly="prefs.readOnly" />
          <p><template v-if="defaults">默认属性只预填用户名，密码和密钥请在单个会话中设置。</template>
            <template v-else-if="draft.keyId">使用选定的用户密钥（Public Key）登录。会话中仅保存密钥引用。</template>
            <template v-else>勾选「保存密码」后，点确定即可加密保存新密码，无需连接。留空保留原凭据。取消勾选仅用于本次连接。也可从用户密钥列表选取或导入私钥。</template></p>
        </fieldset>
        <KeepAliveFields v-else-if="page === '保持活动状态'" v-model="draft.keepAlive" />
        <fieldset v-else-if="page === 'SSH'">
          <legend>SSH 服务器</legend>
          <label v-if="!defaults">主机(H):<input v-model.trim="draft.host" aria-keyshortcuts="Alt+H" aria-label="主机"></label>
          <label>端口号(O):<input v-model.number="draft.port" aria-keyshortcuts="Alt+O" aria-label="端口号" type="number" min="1" max="65535"></label>
          <p>首次连接时请核对主机密钥指纹。已信任的密钥发生变化时将阻止连接。</p>
        </fieldset>
        <fieldset v-else-if="page === '终端' || page === '字符编码'">
          <legend>终端</legend>
          <label>字符编码:<select v-model="draft.encoding" aria-label="字符编码">
            <option v-for="name in encodings" :key="name">{{ name }}</option>
          </select></label>
          <p>请选择与远端系统一致的编码。更改在下次连接时生效。</p>
        </fieldset>
        <SessionLogFields v-else-if="page === '高级' || page === '日志记录'" v-model="draft.logging"
          :profile="draft" :logs="logs" :directory="directory" :defaults="defaults" />
        <template v-else>
          <template v-if="page === '外观'">
            <div>预览:</div>
            <DisplayPreview :display="draft.display" />
          </template>
          <DisplayFields v-model="draft.display" :section="page === '突出' ? 'highlight' : 'appearance'" @browse="emit('browse', $event)" />
        </template>
        <div v-if="issue || error" class="warn" role="alert">{{ issue || error }}</div>
      </section>
      <footer>
        <button class="primary" :disabled="prefs.readOnly" @click="submit(true)">确定</button>
        <button v-if="!defaults" @click="submit(false)">{{ saveOnConnect ? '保存并连接' : '连接' }}</button>
        <button @click="emit('cancel')">取消</button>
      </footer>
    </div>
  </DialogFrame>
</template>
