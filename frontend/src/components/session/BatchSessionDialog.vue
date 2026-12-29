<script setup lang="ts">
import { computed, ref } from 'vue'
import KeySelect from './KeySelect.vue'
import type { KeyPort } from '../../adapters/host'
import { batchLimit, planSessions } from '../../core/batchSessions'
import { validFolder } from '../../core/catalog'
import { encodings } from '../../core/display'
import type { Profile } from '../../core/ssh'
import DialogFrame from '../common/DialogFrame.vue'

const props = defineProps<{
  keys: KeyPort; initial: Profile; profiles: Profile[]; groups: string[]; busy: boolean; error: string
  submit: (profiles: Profile[], password: string) => Promise<boolean>
}>()
const emit = defineEmits<{ cancel: []; clearError: [] }>()
const range = ref('')
const base = ref({ ...props.initial })
const password = ref('')
const plan = computed(/* 密码变化不会重建预览 */ () => planSessions(range.value, base.value, props.profiles))
const issue = computed(/* 与宿主密码字节上限保持一致 */ () => {
  if (!range.value) return ''
  if (base.value.group && !props.groups.includes(base.value.group) && !validFolder(base.value.group)) return '文件夹路径无效'
  if (plan.value.error) return plan.value.error
  if (base.value.keyId) return ''
  return new TextEncoder().encode(password.value).length > 4096 ? '密码不能超过 4096 字节' : ''
})
const ready = computed(/* 密钥与密码互斥 */ () => !!(base.value.keyId || password.value))
// 仅由创建按钮提交，不在预览或验证时发起登录。
async function create() {
  if (props.busy || !ready.value || issue.value || !plan.value.profiles.length) return
  if (await props.submit(plan.value.profiles, base.value.keyId ? '' : password.value)) password.value = ''
}
// 关闭时清空表单中的密码，已提交的操作不可重复触发。
function cancel() {
  if (props.busy) return
  password.value = ''
  emit('cancel')
}
</script>

<template>
  <DialogFrame title="批量新建会话" class="ssh-batch" @cancel="cancel">
    <div class="batch-body" :inert="busy" @input="emit('clearError')">
      <fieldset>
        <legend>SSH 会话</legend>
        <label class="wide">IP 范围(I):
          <input v-model.trim="range" aria-label="IP 范围" aria-keyshortcuts="Alt+I" maxlength="64" autofocus
            autocomplete="off" spellcheck="false" placeholder="192.0.2.100-192.0.2.110">
        </label>
        <small class="wide">可简写为 192.0.2.100-110，包含首尾地址，单次最多 {{ batchLimit }} 个。</small>
        <label>文件夹(G):<input v-model.trim="base.group" aria-label="分组" aria-keyshortcuts="Alt+G" maxlength="253" list="batch-groups" placeholder="所有会话，例：机房\生产"></label>
        <datalist id="batch-groups"><option v-for="name in groups" :key="name" :value="name" /></datalist>
        <label>端口号(O):<input v-model.number="base.port" aria-label="端口号" aria-keyshortcuts="Alt+O" type="number" min="1" max="65535"></label>
        <label>用户名(U):<input v-model.trim="base.user" aria-label="用户名" aria-keyshortcuts="Alt+U" maxlength="253" autocomplete="off"></label>
        <label>字符编码:<select v-model="base.encoding" aria-label="字符编码">
          <option v-for="name in encodings" :key="name">{{ name }}</option>
        </select></label>
        <KeySelect class="wide" v-model="base.keyId" :port="keys" @update:model-value="password = ''" />
        <label v-if="!base.keyId" class="wide">密码(P):<input v-model="password" aria-label="密码" aria-keyshortcuts="Alt+P" type="password" autocomplete="new-password" maxlength="4096"></label>
        <small v-if="base.keyId" class="wide">所有新会话使用所选密钥，只保存密钥引用，创建时不连接主机。</small>
        <small v-else class="wide">将为每个新会话加密记住此密码，创建时不连接主机。</small>
      </fieldset>
      <div class="summary" role="status">
        <span>预览</span>
        <span v-if="plan.rows.length">共 {{ plan.rows.length }} 台　新建 {{ plan.profiles.length }}　跳过 {{ plan.rows.length - plan.profiles.length }}</span>
      </div>
      <div class="preview">
        <table aria-label="批量新建预览">
          <thead><tr><th>名称 / 主机</th><th>用户名</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="row in plan.rows" :key="row.host" :class="{ skipped: row.skip }">
              <td>{{ row.host }}</td><td :title="base.user">{{ base.user }}</td>
              <td>{{ row.skip ? '跳过 · ' + row.skip : '新建' }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="!plan.rows.length">输入 IP 范围后显示会话列表</p>
      </div>
      <div v-if="error || issue" role="alert" class="warn">{{ error || issue }}</div>
    </div>
    <footer>
      <button class="primary" :disabled="busy || !ready || !!issue || !plan.profiles.length" @click="create">
        {{ busy ? '正在创建…' : '创建' + (plan.profiles.length ? '（' + plan.profiles.length + '）' : '') }}
      </button>
      <button :disabled="busy" @click="cancel">取消</button>
    </footer>
  </DialogFrame>
</template>

<style scoped>
.ssh-batch { --key-label: 80px; width: min(556px, 96vw); overflow: hidden }
.batch-body { padding: 10px 12px 0; overflow: auto }
fieldset { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); gap: 7px 14px; margin: 0; min-width: 0; padding: 10px; border: 1px solid var(--line) }
label { display: grid; grid-template-columns: 80px minmax(0, 1fr); align-items: center }
input, select { min-width: 0; width: 100%; height: 26px }
select { background: var(--paper); border: 1px solid var(--edge) }
.wide { grid-column: 1 / -1 }
small { margin-left: 80px; line-height: 1.4 }
.summary { display: flex; justify-content: space-between; margin: 10px 0 5px }
.preview { height: clamp(100px, 26vh, 230px); overflow: auto; border: 1px solid var(--edge); background: var(--paper) }
table { width: 100%; table-layout: fixed; border-spacing: 0 }
th, td { text-align: left; font-weight: normal; padding: 0 6px; height: var(--item-h); border-right: 1px solid var(--line); white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
th { position: sticky; top: 0; background: var(--paper); border-bottom: 1px solid var(--line) }
tr.skipped, p { color: var(--muted) }
p { text-align: center }
.warn { padding-top: 6px }
footer { flex: none; border-top: none }
@media (max-width: 530px) { fieldset { grid-template-columns: minmax(0, 1fr) } }
</style>
