<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { encodings } from '../../core/display'
import { usePreferences } from '../../core/settings'
import { profileError, type Profile } from '../../core/ssh'
import DialogFrame from '../common/DialogFrame.vue'
import DisplayPreview from '../terminal/DisplayPreview.vue'
import DisplayFields from '../terminal/DisplayFields.vue'
import logo from '../../../../logo.svg'

const props = defineProps<{ initial: Profile; editing: boolean; groups: string[]; busy: boolean; error: string }>()
const emit = defineEmits<{ cancel: []; save: [profile: Profile]; login: [profile: Profile] }>()
const prefs = usePreferences()
const draft = ref({ ...props.initial, encoding: props.initial.encoding ?? 'UTF-8', display: { ...props.initial.display } })
const categories = [
  { name: '连接', children: ['用户身份验证', 'SSH'] },
  { name: '终端', children: ['字符编码'] },
  { name: '外观', children: ['字体与配色', '关键词高亮'] },
]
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
  issue.value = profileError(p)
  if (issue.value) {
    select(/字号|字体|行间距/.test(issue.value) ? '字体与配色' : issue.value.includes('高亮') ? '关键词高亮' : '连接')
    await nextTick()
    const label = !p.name ? '名称' : !p.host ? '主机' : !p.user ? '用户名' : ''
    body.value?.querySelector<HTMLInputElement>(label ? '[aria-label="' + label + '"]' : 'input:invalid')?.focus()
    return
  }
  if (save) emit('save', p)
  else emit('login', p)
}
</script>

<template>
  <DialogFrame :title="editing ? '会话属性' : '新建会话属性'" class="ssh-properties" @cancel="emit('cancel')">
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
        <h2>{{ page }}</h2>
        <template v-if="page === '连接'">
          <fieldset>
            <legend>常规</legend>
            <label>名称(N):<input v-model.trim="draft.name" aria-keyshortcuts="Alt+N" aria-label="名称" autofocus placeholder="新建会话" maxlength="253"></label>
            <label>协议(P):<select aria-keyshortcuts="Alt+P" aria-label="协议"><option>SSH</option></select></label>
            <label>主机(H):<input v-model.trim="draft.host" aria-keyshortcuts="Alt+H" aria-label="主机" placeholder="主机名或 IP 地址" spellcheck="false"></label>
            <label>端口号(O):<input v-model.number="draft.port" aria-keyshortcuts="Alt+O" aria-label="端口号" type="number" min="1" max="65535"></label>
            <label>用户名(U):<input v-model.trim="draft.user" aria-keyshortcuts="Alt+U" aria-label="用户名" autocomplete="off"></label>
            <label>分组(G):<input v-model.trim="draft.group" aria-keyshortcuts="Alt+G" aria-label="分组" list="ssh-groups" placeholder="未分组"></label>
            <datalist id="ssh-groups"><option v-for="group in groups" :key="group" :value="group" /></datalist>
            <div class="profile-symbol"><span>图标:</span><img :src="logo" alt="">MITshell</div>
            <label class="profile-notes">说明(D):
              <textarea v-model="draft.description" aria-keyshortcuts="Alt+D" aria-label="说明" maxlength="512" placeholder="可选，请勿填写密码或密钥"></textarea>
            </label>
          </fieldset>
          <fieldset>
            <legend>连接选项</legend>
            <label>字符编码:<select v-model="draft.encoding" aria-label="字符编码">
              <option v-for="name in encodings" :key="name">{{ name }}</option>
            </select></label>
            <p>“确定”保存会话属性。“连接”仅用于本次登录。</p>
          </fieldset>
        </template>
        <fieldset v-else-if="page === '用户身份验证'">
          <legend>登录</legend>
          <label>用户名(U):<input v-model.trim="draft.user" aria-keyshortcuts="Alt+U" aria-label="用户名" autocomplete="off"></label>
          <p>登录时输入密码，密码不会保存在会话配置中。服务器允许无认证登录时可留空。</p>
        </fieldset>
        <fieldset v-else-if="page === 'SSH'">
          <legend>SSH 服务器</legend>
          <label>主机(H):<input v-model.trim="draft.host" aria-keyshortcuts="Alt+H" aria-label="主机"></label>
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
        <template v-else>
          <fieldset>
            <legend>显示设置</legend>
            <DisplayFields v-model="draft.display" :section="page === '关键词高亮' ? 'words' : page === '字体与配色' ? 'font' : 'all'" />
          </fieldset>
          <fieldset>
            <legend>预览</legend>
            <DisplayPreview :display="draft.display" />
          </fieldset>
        </template>
        <div v-if="issue || error" class="warn" role="alert">{{ issue || error }}</div>
      </section>
      <footer>
        <button class="primary" :disabled="prefs.readOnly" @click="submit(true)">确定</button>
        <button @click="submit(false)">连接</button>
        <button @click="emit('cancel')">取消</button>
      </footer>
    </div>
  </DialogFrame>
</template>
