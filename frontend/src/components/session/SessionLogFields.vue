<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import type { DirectoryPort } from '../../adapters/host'
import { logPreview, sessionLogDefaults, type LogPort, type SessionLogging } from '../../core/logging'
import type { Profile } from '../../core/ssh'

const props = defineProps<{ profile: Profile; logs: LogPort; directory: DirectoryPort; defaults: boolean }>()
const model = defineModel<SessionLogging>()
// 只在编辑时生成会话覆盖项。旧会话仅浏览此页仍沿用原有的手动日志选项。
const form = ref({ ...(model.value ?? sessionLogDefaults()) })
watch(form, value => { model.value = { ...value } }, { deep: true, flush: 'sync' })
const root = ref('数据目录\\logs')
const issue = ref('')
const picking = ref(false)
const now = new Date()
onMounted(async () => {
  try {
    const location = await props.directory.DataDirectory()
    if (location?.root) root.value = location.root.replace(/[\\/]$/, '') + '\\logs'
  } catch { /* 无法读取当前路径时仍可使用默认目录 */ }
})
async function browse() {
  picking.value = true
  issue.value = ''
  try {
    const path = await props.logs.PickLogDirectory()
    if (path) form.value.directory = path
  } catch (err) { issue.value = '无法选择日志目录，' + String(err) }
  finally { picking.value = false }
}
function reset() {
  form.value = sessionLogDefaults()
  model.value = undefined
  issue.value = ''
}
</script>

<template>
  <div class="log-fields">
    <fieldset>
      <legend>日志文件</legend>
      <label class="check"><input v-model="form.autoStart" type="checkbox">连接时开始日志记录</label>
      <div class="path-row">
        <label for="log-folder">保存目录</label>
        <input id="log-folder" v-model.trim="form.directory" :title="form.directory || root" :placeholder="root" spellcheck="false">
        <button aria-label="选择日志保存目录" title="选择日志保存目录" :disabled="picking" @click="browse">…</button>
        <button :disabled="!form.directory" title="使用当前数据目录下的 logs 文件夹" @click="form.directory = ''">默认目录</button>
      </div>
      <div v-if="issue" role="alert" class="warn">{{ issue }}</div>
      <label>文件名<input v-model.trim="form.filename" aria-label="日志文件名" maxlength="128" spellcheck="false"></label>
      <label>文件名预览<input readonly :value="logPreview(form.filename, profile, true, now)"></label>
      <label>记录格式<select v-model="form.mode">
        <option value="text">可读文本（UTF-8，过滤终端控制码）</option>
        <option value="raw">原始字节（保留终端控制码）</option>
      </select></label>
      <label>分卷大小<span><input v-model.number="form.sizeMiB" type="number" min="1" max="1024"> MiB</span></label>
      <p>目录留空时跟随 MITshell 数据目录。文件重名或达到分卷大小时自动加序号。</p>
    </fieldset>
    <fieldset :disabled="form.mode === 'raw'">
      <legend>时间戳</legend>
      <label class="check"><input v-model="form.timestamp" type="checkbox">在每行开头写入时间戳{{ form.mode === 'raw' ? '（仅可读文本）' : '' }}</label>
      <label>时间格式<input v-model="form.timeFormat" aria-label="日志时间格式" maxlength="128" :disabled="!form.timestamp" spellcheck="false"></label>
      <label>时间预览<input readonly :value="logPreview(form.timeFormat, profile, false, now)"></label>
    </fieldset>
    <div class="tokens">
      %n 会话名　%u 用户名　%{HN} 主机名　%{hn} 短主机名<br>
      %Y 年　%m 月　%d 日　%t 时间　%h 时　%M 分　%s 秒　%N 毫秒<br>
      %a 本地日期时间　%l 行号　%% 百分号
    </div>
    <p>{{ defaults ? '仅用于新建会话。' : '自动记录在下次连接时生效。' }}日志可能包含敏感回显，请妥善保管。</p>
    <button class="reset" @click="reset">恢复日志默认值</button>
  </div>
</template>

<style scoped>
.log-fields fieldset > label { max-width: none }
.log-fields fieldset > label.check { display: flex; gap: 5px; min-height: 24px }
.path-row { display: grid; grid-template-columns: 94px minmax(0, 1fr) 28px auto; align-items: center; margin-block: 6px }
.path-row button:last-child { margin-left: 5px }
button { padding: 2px 6px; border: 1px solid var(--skin-edge, #bfc4cb); background: var(--skin-button, var(--paper)); min-height: 26px }
button:enabled:hover { border-color: var(--accent) }
input[readonly] { background: transparent; color: var(--muted) }
.tokens { border-top: 1px solid var(--edge); padding-top: 7px; line-height: 1.6; user-select: text }
.reset { margin-top: 8px }
</style>
