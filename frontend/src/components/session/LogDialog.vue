<script setup lang="ts">
import { computed } from 'vue'
import { useWorkspace } from '../../core/workspace'
import { logDefaults, logError } from '../../core/logging'
import type { useLogs } from '../../composables/useLogs'
import DialogFrame from '../common/DialogFrame.vue'

const { logs } = defineProps<{ logs: ReturnType<typeof useLogs> }>()
const ws = useWorkspace()
const session = computed(() => ws.session(logs.target))
const invalid = computed(() => logError(logs.options))
function cancel() { if (!logs.busy) logs.target = '' }
</script>

<template>
  <DialogFrame title="会话日志" class="logging" @cancel="cancel">
    <section>
      <div class="address-line">{{ session?.name }}　{{ ws.address(logs.target) }}</div>
      <template v-if="session?.log">
        <p>正在记录{{ session.log.options.mode === 'text' ? '可读文本' : '原始字节' }}。</p>
        <code>{{ session.log.path }}</code>
        <p v-if="'filename' in session.log.options">以上是首个分卷的路径，查看日志可打开当前分卷。</p>
        <p v-else>停止、断开或正常退出后，当前文件会去掉 .partial 后缀。</p>
      </template>
      <fieldset v-else-if="session?.profile.logging">
        <legend>使用此会话的日志设置</legend>
        <code>{{ session.profile.logging.directory || '数据目录\\logs' }}\{{ session.profile.logging.filename }}</code>
        <p>可在「会话属性 → 高级 → 日志记录」中更改。日志可能含敏感回显，请妥善保管。</p>
      </fieldset>
      <fieldset v-else :disabled="logs.busy">
        <legend>仅记录此连接的服务器输出</legend>
        <label>格式<select v-model="logs.options.mode">
          <option value="text">可读文本（UTF-8，过滤控制序列）</option>
          <option value="raw">原始字节（保留编码及控制序列）</option>
        </select></label>
        <label>子目录<input v-model.trim="logs.options.folder" maxlength="32"></label>
        <label>文件名前缀<input v-model.trim="logs.options.prefix" maxlength="32"></label>
        <label>分卷大小<input v-model.number="logs.options.sizeMiB" type="number" min="1" max="1024">MiB</label>
        <label>保留天数<input v-model.number="logs.options.days" type="number" min="0" max="3650">0 表示不自动清理</label>
        <label><input type="checkbox" v-model="logs.options.timestamp" :disabled="logs.options.mode === 'raw'">可读文本添加本地时间戳</label>
        <small>数据目录\logs\group-{{ logs.options.folder }}\MITshell-{{ logs.options.prefix }}-日期-随机编号-分卷</small>
        <p v-if="logs.options.days > 0" class="warn">开始时会删除此子目录同前缀下超过保留天数的已完成日志。</p>
        <p>日志可能含敏感回显，请妥善保管。保存选项不会启动记录，重连后需手动开启。</p>
      </fieldset>
      <div role="alert" class="warn">{{ logs.error || invalid || (!session?.connected ? '开始记录前请切换至已连接的 SSH 标签。' : '') }}</div>
    </section>
    <footer>
      <button :disabled="logs.busy" @click="logs.run('folder')">打开目录</button>
      <span class="spacer"></span>
      <button v-if="session?.log" :disabled="logs.busy" @click="logs.run('stop')">停止记录</button>
      <template v-else>
        <button v-if="!session?.profile.logging" :disabled="logs.busy" @click="logs.options = logDefaults()">恢复默认</button>
        <button v-if="!session?.profile.logging" :disabled="logs.busy || !!invalid" @click="logs.run('save')">保存选项</button>
        <button :disabled="logs.busy || !!invalid || !session?.connected" @click="logs.run('start')">开始记录</button>
      </template>
      <button autofocus class="primary" :disabled="logs.busy" @click="cancel">关闭</button>
    </footer>
  </DialogFrame>
</template>

<style scoped>
section { padding: 12px; overflow: auto; overflow-wrap: anywhere }
fieldset { border: 1px solid var(--edge); margin: 10px 0 6px; min-width: 0 }
label { display: flex; align-items: center; gap: 8px; margin: 6px 0 }
input:not([type=checkbox]), select { background: var(--paper); height: 24px; padding: 0 4px; border: 1px solid var(--edge) }
input[type=number] { width: 84px }
code { user-select: text }
footer { flex-wrap: wrap }
</style>
