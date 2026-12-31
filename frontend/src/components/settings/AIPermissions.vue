<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { usePreferences } from '../../core/settings'
import { blocked, disabled, permissions, rights, same, setRule, type AIEvent, type Permissions, type Rights, type Target } from '../../core/aiPolicy'

const props = defineProps<{ recent?: () => Promise<AIEvent[]> }>()
const prefs = usePreferences()
const rules = computed(() => permissions(prefs.draft?.aiPermissions))
const profiles = computed(() => Array.isArray(prefs.draft?.profiles) ? prefs.draft.profiles as Target[] : [])
const choices = computed(() => [...profiles.value, ...rules.value.rules.map(r => r.target).filter(t => !profiles.value.some(p => same(t, p)))])
const selected = ref<Target>()
const override = computed(() => !!selected.value && rules.value.rules.some(r => same(r.target, selected.value!)))
const current = computed(() => selected.value ? rights(rules.value, selected.value) : rules.value.defaults)
// 所有权限仅写入设置草稿，点击确定后才通知服务。
function save(p: Permissions) {
  if (prefs.draft) prefs.draft.aiPermissions = p
}
// 收紧共享范围时同时清除依赖读写的持续运行许可。
function update(change: Partial<Rights>) {
  const value = { ...current.value, ...change }
  if (value.share !== 'write') value.continuous = false
  if (change === blocked) delete value.commands
  save(selected.value ? setRule(rules.value, selected.value, value) : { ...rules.value, defaults: value })
}
function inherit() {
  if (selected.value) save(setRule(rules.value, selected.value))
}
function denyAll() {
  selected.value = undefined
  save(disabled)
  if (prefs.draft) prefs.draft.aiEnabled = false
}
const events = ref<AIEvent[]>([])
const error = ref('')
async function refresh() {
  if (!props.recent) return
  try { events.value = await props.recent(); error.value = '' }
  catch { error.value = '无法读取本机操作记录' }
}
const labels: Record<string, string> = {
  share: '共享', takeover: '接管', task: '任务结束', human: '人工输入', permissions: '权限变更', revoke: '撤销',
  terminal_read: '读取终端', terminal_open: '请求打开', terminal_close: '请求关闭', terminal_input: '填入文本',
  terminal_exec: '执行命令', task_cancel: '请求中断', task_status: '任务状态', task_read: '读取输出',
  list_windows: '窗口列表', list_profiles: '会话列表', connect: '独立连接', exec: '独立执行',
}
onMounted(refresh)
</script>

<template>
  <fieldset class="ai-rules">
    <legend>授权范围</legend>
    <label>会话目录与偏好
      <select aria-label="会话目录与偏好" :value="rules.catalog === 'write' ? 'read' : rules.catalog" @change="save({ ...rules, catalog: ($event.target as HTMLSelectElement).value as Permissions['catalog'] })">
        <option value="off">禁止访问</option><option value="read">只读</option><option value="ask">允许修改，每次确认</option>
      </select>
    </label>
    <label>会话
      <select v-model="selected" aria-label="选择授权会话">
        <option :value="undefined">默认权限（所有未单独设置的会话）</option>
        <option v-for="(p, i) in choices" :key="JSON.stringify(p)" :value="p">
          {{ i >= profiles.length ? '旧目标 · ' : '' }}{{ p.group ? p.group + ' / ' : '' }}{{ p.name }} · {{ p.user }}@{{ p.host }}:{{ p.port }}
        </option>
      </select>
    </label>
    <small>{{ !selected ? '修改默认值不会覆盖已有的单独设置。' : override ? '使用此会话单独保存的权限。' : '继承默认权限，修改后单独保存。' }}</small>
    <label>打开标签
      <select aria-label="打开标签权限" :value="current.open" @change="update({ open: ($event.target as HTMLSelectElement).value as Rights['open'] })">
        <option value="deny">禁止</option><option value="ask">每次询问</option><option v-if="selected" value="allow">允许并记住此会话</option>
      </select>
    </label>
    <label>终端共享上限
      <select aria-label="终端共享上限" :value="current.share" @change="update({ share: ($event.target as HTMLSelectElement).value as Rights['share'] })">
        <option value="off">禁止</option><option value="read">只读</option><option value="write">读写</option>
      </select>
    </label>
    <label><input type="checkbox" aria-label="允许持续运行" :checked="current.continuous === true"
      :disabled="current.share !== 'write'" @change="update({ continuous: !current.continuous })">允许持续运行（不设总时限）</label>
    <small>仅对已授权读写的标签生效。关闭后会尝试中断持续任务并结束该标签的共享。</small>
    <label><input type="checkbox" :checked="current.close" @change="update({ close: !current.close })">允许请求关闭读写标签（逐次确认）</label>
    <label><input type="checkbox" :checked="current.saved" @change="update({ saved: !current.saved })">允许复用保存的登录方式（含打开标签）</label>
    <label><input type="checkbox" :checked="current.independent" @change="update({ independent: !current.independent })">允许独立 SSH 连接与执行</label>
    <template v-if="selected">
      <label for="ssh-commands">后台 SSH 允许的命令（每行一条，逐字匹配）</label>
      <textarea id="ssh-commands" aria-label="后台 SSH 允许的命令" rows="4" maxlength="16384"
        spellcheck="false" placeholder="留空禁止后台连接。例如仅允许查看运行时间，可填 uptime"
        :value="current.commands ?? ''" @input="update({ commands: ($event.target as HTMLTextAreaElement).value })" />
      <small v-if="!current.independent || !current.saved">要启用后台连接，请同时允许独立 SSH 和复用保存的登录方式。</small>
      <small>命令保存在本机设置中，AI 可查询获准的命令。请勿填写密码、密钥或令牌。首次使用前请在桌面登录并确认主机指纹。</small>
    </template>
    <small v-else>在上方选择具体会话后填写允许的命令。未配置命令的会话禁止后台连接。</small>
    <small>关闭桌面接入不会关闭后台 SSH。共享读写允许任意单行命令，须在每个新标签单独开启。</small>
    <div class="buttons">
      <button v-if="selected" :disabled="!override" @click="inherit">恢复继承</button>
      <button v-if="selected" @click="update(blocked)">禁止此会话</button>
      <button @click="denyAll">撤销全部权限</button>
    </div>
    <small>点确定后生效。撤销全部权限会清除全部单独设置并禁用 MCP 目录和连接访问。</small>
  </fieldset>
  <fieldset v-if="recent" class="ai-log">
    <legend>本机操作记录</legend>
    <button @click="refresh">刷新</button> 最近 200 条，调用方和目标以短指纹标识
    <p v-if="error || !events.length">{{ error || '暂无记录' }}</p>
    <div v-else class="grid">
      <table><thead><tr><th>时间</th><th>动作</th><th>结果</th><th>调用方 / 目标</th></tr></thead>
        <tbody><tr v-for="(event, i) in events" :key="i">
          <td>{{ new Date(event.time).toLocaleString() }}</td>
          <td>{{ labels[event.action.replace(/^mitshell_/, '')] ?? event.action.replace(/^mitshell_/, '') }}</td>
          <td>{{ event.result }}</td><td>{{ event.caller || '桌面' }}<br>{{ event.target || '—' }}</td>
        </tr></tbody>
      </table>
    </div>
  </fieldset>
</template>

<style scoped>
.ai-rules label { display: flex; align-items: center; gap: 6px; margin: 5px 0; min-width: 0 }
.ai-rules label select[aria-label] { flex: 1; min-width: 0; margin-left: auto; max-width: 70% }
.ai-rules textarea { width: 100%; resize: vertical; min-height: 68px; padding: var(--gap); color: var(--text); background: var(--paper); border: 1px solid var(--edge); font: inherit; user-select: text }
.ai-rules small { display: block; color: var(--text); opacity: .82; line-height: 1.5 }
.ai-rules .buttons { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0 }
.ai-log .grid { max-height: 210px; margin-top: 6px; overflow: auto; background: var(--paper); user-select: text }
.ai-log table { border-collapse: collapse; width: 100%; font-size: 12px }
.ai-log th { position: sticky; top: 0; background: var(--face) }
.ai-log td, .ai-log th { text-align: left; padding: 3px; overflow-wrap: anywhere; border-bottom: 1px solid var(--edge) }
</style>
