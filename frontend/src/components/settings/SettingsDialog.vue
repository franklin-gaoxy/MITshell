<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { DirectoryPort } from '../../adapters/host'
import { actionTable, actions, type Action } from '../../core/actions'
import { chordConflicts, conflictingActions, defaultChord, formatChord, menuKeys, parseChord } from '../../core/keys'
import { prompts, promptSections, promptKeys, type Prompt } from '../../core/prompts'
import { fonts, terminalThemes } from '../../core/display'
import DisplayPreview from '../terminal/DisplayPreview.vue'
import { defaults, headerModes, rightClickModes, settingsError, usePreferences } from '../../core/settings'
import AIPermissions from './AIPermissions.vue'
import type { AIEvent } from '../../core/aiPolicy'
import DialogFrame from '../common/DialogFrame.vue'

const emit = defineEmits<{ save: [dest?: string, reuse?: boolean]; notice: [body: string] }>()
const prefs = usePreferences()
// 只展示支持用户改键的动作。
const editable = actionTable.filter(def => def.bindings.length)
// 只修改设置副本，不在预览时切换撰写文档。
function toggleShared(e: Event) {
  if (prefs.draft) prefs.draft.sharedDraft = (e.target as HTMLInputElement).checked
}
const pages = ['终端', '键盘和鼠标', '快捷键', '数据目录', '提示框', 'AI 与自动化']
const props = defineProps<{ initialPage: number; directory: DirectoryPort; audit?: string[]; recentAI?: () => Promise<AIEvent[]> }>()
const page = ref(props.initialPage)
const recording = ref<Action | null>(null)
const keyError = ref('')
const location = ref<{root: string; pending: string; reuse: boolean}>()
const dest = ref('')
const reuse = ref(false)
const choosing = ref(false)
// 仅进入数据目录页时读取当前设置，不延长启动时间。
watch(page, async value => {
  if (value !== 3 || location.value) return
  try {
    location.value = await props.directory.DataDirectory()
    dest.value = location.value.pending
    reuse.value = !!location.value.reuse
  } catch (err) { keyError.value = String(err) }
})
// 选择结果只写入对话框副本，关闭时放弃。
async function browseDirectory() {
  choosing.value = true
  try {
    const selected = await props.directory.PickDataDirectory()
    if (selected) dest.value = selected
  } catch (err) { keyError.value = String(err) }
  finally { choosing.value = false }
}


// 保存前校验整个编辑副本。
const error = computed(() => prefs.draft === null ? '' : settingsError(prefs.draft))
// 说明高版本设置不可覆盖。
const readOnlyNote = computed(() => prefs.readOnly ? '设置来自更新版本的程序，仅读取，保存已禁用。' : '')
// 读取草稿中的用户键位覆盖。
const keysOf = computed<Record<string, string>>(() => (prefs.draft?.keyBindings ?? {}) as Record<string, string>)

// 保留无效数值交由校验提示。
const clearedNumber = ref('')
function setNumber(key: 'fontSize' | 'lineHeight', e: Event) {
  if (!prefs.draft) return
  const v = (e.target as HTMLInputElement).valueAsNumber
  clearedNumber.value = Number.isNaN(v) ? key : ''
  if (Number.isNaN(v)) delete prefs.draft[key]
  else prefs.draft[key] = v
}
// 下拉选择只更改编辑副本，点确定才应用。
function setChoice(key: 'fontFamily' | 'theme' | 'headerMode', e: Event) {
  if (!prefs.draft) return
  const value = (e.target as HTMLSelectElement).value
  if (value) prefs.draft[key] = value
  else delete prefs.draft[key]
}
// 更新发送成功后的清空偏好。
function setClear(e: Event) {
  if (prefs.draft !== null) prefs.draft.clearAfterSend = (e.target as HTMLInputElement).checked
}
// 更新选中自动复制偏好。
function setCopyOnSelect(e: Event) {
  if (prefs.draft !== null) prefs.draft.copyOnSelect = (e.target as HTMLInputElement).checked
}
function setPrompt(key: Prompt, event: Event) {
  if (prefs.draft) prefs.draft[key] = (event.target as HTMLInputElement).checked
}
function restorePrompts() {
  if (prefs.draft) for (const key of promptKeys) prefs.draft[key] = true
}
// 切换右键行为。
function setRightClick(e: Event) {
  if (prefs.draft !== null) prefs.draft.rightClick = (e.target as HTMLSelectElement).value
}
// 在编辑副本中更新分隔符。
function setSeparator(e: Event) {
  if (prefs.draft !== null) prefs.draft.wordSeparator = (e.target as HTMLInputElement).value
}
// 恢复默认分隔符。
function resetSeparator() {
  if (prefs.draft !== null) prefs.draft.wordSeparator = defaults.wordSeparator
}

// ---- 快捷键：列表、录制、清除、恢复默认；键位层整体替换，避免与已保存对象共享 ----
const scopeName = (scopes?: readonly string[]) => !scopes || scopes.length === 3 ? '全部' : scopes.join('、')
function keyLabel(action: Action): string {
  const raw = keysOf.value[action]
  if (raw === undefined) return actions[action].hint
  const chord = raw ? parseChord(raw) : null
  return chord ? formatChord(chord) : '未绑定'
}
interface KeyRow { id: Action; chord: string; type: string; label: string }
// 按键位字符串排序，未绑定的排在最后，与 Xshell 的列表顺序一致。
const rows = computed<KeyRow[]>(() => editable.map(def => {
  const raw = keysOf.value[def.id]
  const chord = raw ? parseChord(raw) : null
  return { id: def.id, chord: raw === undefined ? def.hint : chord ? formatChord(chord) : '',
    type: scopeName(def.bindings[0]?.scopes), label: def.label }
}).sort((a, b) => (a.chord ? 0 : 1) - (b.chord ? 0 : 1) || a.chord.localeCompare(b.chord, undefined, { numeric: true }) || a.label.localeCompare(b.label, 'zh')))
const finding = ref('')
const visibleRows = computed(() => {
  const q = finding.value.trim().toLowerCase()
  return q ? rows.value.filter(r => r.chord.toLowerCase().includes(q) || r.label.includes(q)) : rows.value
})
const selected = ref<Action | null>(null)
// 列表变化后保持选中项可见。
watch(visibleRows, list => { if (!list.some(r => r.id === selected.value)) selected.value = list[0]?.id ?? null }, { immediate: true })
watch(finding, () => { if (recording.value !== null) recording.value = null })
const selectedRow = computed(() => rows.value.find(r => r.id === selected.value))
// 设置键位；与其他动作重复时把对方改为未绑定，并弹窗告知。
function setKey(action: Action, chord: string) {
  if (prefs.draft === null) return
  keyError.value = ''
  if (chord === defaultChord(action)) { resetKey(action); return }
  const parsed = chord ? parseChord(chord) : null
  // Alt+菜单字母会先被主菜单接走，不能作为快捷键。
  const menu = parsed && chordConflicts(parsed, action).find(c => c.startsWith('主菜单'))
  if (menu) { keyError.value = `「${chord}」被${menu}占用，不能用作快捷键`; return }
  const hit = parsed ? conflictingActions(parsed, action, keysOf.value) : []
  prefs.draft.keyBindings = { ...keysOf.value, [action]: chord, ...Object.fromEntries(hit.map(h => [h, ''])) }
  if (hit.length) emit('notice', `「${actions[action].label}」已设为 ${chord}。该键位原用于「${hit.map(h => actions[h].label).join('、')}」，已改为未绑定。`)
}
// 去掉用户覆盖并清除旧提示。
function resetKey(action: Action) {
  if (prefs.draft === null) return
  keyError.value = ''
  const next = { ...keysOf.value }
  delete next[action]
  prefs.draft.keyBindings = next
}
// 截获录制按键，组合态不录入。
function recordKey(e: KeyboardEvent) {
  if (recording.value === null) return
  e.preventDefault()
  e.stopPropagation()
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return
  const action = recording.value
  recording.value = null
  keyError.value = ''
  if (e.key === 'Escape' || e.isComposing || e.metaKey) return // Esc 取消录制，不改动键位
  const chord = parseChord([e.ctrlKey && 'ctrl', e.shiftKey && 'shift', e.altKey && 'alt', e.key].filter(Boolean).join('+'))
  if (!chord) { keyError.value = '仅支持 Ctrl、Shift、Alt 加单个字符或 F1～F12'; return }
  setKey(action, formatChord(chord))
}
// 列表内的键盘操作：上下选择、Enter 编辑、Delete 清除。
function listKey(e: KeyboardEvent, index: number) {
  const list = visibleRows.value
  const move = (i: number) => { selected.value = list[Math.max(0, Math.min(list.length - 1, i))].id }
  if (e.key === 'ArrowDown') { e.preventDefault(); if (index < 0) move(0); else move(index + 1) }
  else if (e.key === 'ArrowUp') { e.preventDefault(); move(index - 1) }
  else if (e.key === 'Enter') { e.preventDefault(); if (index >= 0) recording.value = list[index].id }
  else if (e.key === 'Delete' && index >= 0) { e.preventDefault(); setKey(list[index].id, '') }
}

</script>

<template>
  <DialogFrame title="设置" class="settings" @cancel="prefs.cancel()" @keydown.capture="recordKey">
    <div class="settings-body">
      <div class="categories">类别(C)
        <nav aria-label="类别">
          <button v-for="(name, i) in pages" :key="name" :aria-pressed="page === i"
            @click="page = i; recording = null; keyError = ''"><span>{{ name }}</span></button>
        </nav>
      </div>
      <div class="settings-page">
        <div class="page-title">{{ pages[page] }}</div>
        <template v-if="page === 0">
          <fieldset>
            <legend>终端显示</legend>
            <label class="row">
              <span class="label">菜单栏和地址栏</span>
              <select aria-label="菜单栏和地址栏" :value="prefs.draft?.headerMode ?? 'remember'" @change="setChoice('headerMode', $event)">
                <option v-for="(label, mode) in headerModes" :key="mode" :value="mode">{{ label }}</option>
              </select>
            </label>
            <label class="row">
              <span class="label">等宽字体</span>
              <select aria-label="等宽字体" :value="prefs.preview.fontFamily" @change="setChoice('fontFamily', $event)">
                <option v-for="name in fonts" :key="name">{{ name }}</option>
              </select>
              <small>需在本机安装</small>
            </label>
            <label class="row">
              <span class="label">字号</span>
              <input autofocus aria-label="字号" type="number" min="8" max="48" step="1"
                :value="clearedNumber === 'fontSize' ? '' : prefs.draft?.fontSize ?? defaults.fontSize" @blur="clearedNumber = ''" @input="setNumber('fontSize', $event)">
              <small>8 ～ 48 像素</small>
            </label>
            <label class="row">
              <span class="label">行间距</span>
              <input aria-label="行间距" type="number" min="1" max="3" step="0.01"
                :value="clearedNumber === 'lineHeight' ? '' : prefs.draft?.lineHeight ?? defaults.lineHeight" @blur="clearedNumber = ''" @input="setNumber('lineHeight', $event)">
              <small>1 ～ 3 倍，默认 1.04</small>
            </label>
            <label class="row">
              <span class="label">配色方案</span>
              <select aria-label="配色方案" :value="prefs.draft?.theme ?? ''" @change="setChoice('theme', $event)">
                <option value="">跟随风格</option>
                <option v-for="(label, id) in terminalThemes" :key="id" :value="id">{{ label }}</option>
              </select>
            </label>
          </fieldset>
          <fieldset class="sample-group">
            <legend>预览</legend>
            <DisplayPreview />
          </fieldset>
          <fieldset>
            <legend>撰写窗格</legend>
            <label class="row"><input type="checkbox" :checked="prefs.preview.clearAfterSend" @change="setClear">
              全文发送成功后清空草稿（保留新编辑的内容）</label>
            <label class="row"><input type="checkbox" :checked="prefs.draft?.sharedDraft !== false"
              @change="toggleShared">本窗口所有标签和分屏共用撰写草稿</label>
            <small>共享草稿不改变发送范围。切换模式保留原草稿，关闭窗口后丢弃。</small>
          </fieldset>
        </template>
        <template v-else-if="page === 1">
          <fieldset>
            <legend>复制与粘贴</legend>
            <label class="row"><input type="checkbox" :checked="prefs.preview.copyOnSelect" @change="setCopyOnSelect">
              选中终端文字后自动复制</label>
            <label class="row">
              <span class="label">右键按钮</span>
              <select :value="prefs.preview.rightClick" @change="setRightClick">
                <option v-for="(name, mode) in rightClickModes" :key="mode" :value="mode">{{ name }}</option>
              </select>
            </label>
            <small>选择粘贴时，Shift + 右键打开菜单。</small>
          </fieldset>
          <fieldset>
            <legend>双击选词</legend>
            <label class="row">
              分隔符<input type="text" spellcheck="false" :value="prefs.preview.wordSeparator" @input="setSeparator">
              <button @click.prevent="resetSeparator">重置</button>
            </label>
          </fieldset>
        </template>
        <template v-else-if="page === 5 && prefs.draft">
          <fieldset>
            <legend>本机 MCP 接入</legend>
            <small>在 AI 客户端中选择 stdio，程序指向 mitshell-mcp.exe，参数留空。以下授权对使用本数据目录的客户端生效。</small>
            <label class="row"><input type="checkbox" v-model="prefs.draft.aiEnabled">允许 MCP 查看窗口列表和请求打开会话</label>
            <p>开启后，使用右下角的「AI 共享」为当前终端单独授权。新连接默认不共享。</p>
            <label class="row">共享命令默认超时
              <input type="number" aria-label="共享命令默认超时" min="1" max="300"
                :value="prefs.draft.aiTimeout ?? 30" @input="prefs.draft.aiTimeout = ($event.target as HTMLInputElement).valueAsNumber"> 秒
            </label>
            <small>只有授权持续运行的任务可取消时限。关闭接入会撤销各窗口的终端共享。</small>
          </fieldset>
          <AIPermissions :recent="recentAI" />
          <fieldset>
            <legend>本窗口最近操作</legend>
            <small>仅在内存中保留最近 50 条，不记录命令和输出。</small>
            <p v-if="!audit?.length">暂无操作</p>
            <p v-for="(entry, i) in audit" :key="i">{{ entry }}</p>
          </fieldset>
        </template>
        <template v-else-if="page === 4">
          <fieldset v-for="section in promptSections" :key="section.title" class="prompt-options">
            <legend>{{ section.title }}</legend>
            <label v-for="key in section.keys" :key="key" class="row">
              <input type="checkbox" :checked="prefs.draft?.[key] !== false" @change="setPrompt(key, $event)">
              {{ prompts[key] }}
            </label>
          </fieldset>
          <div class="row"><button @click="restorePrompts">开启所有提示</button>
            <small>取消勾选后直接操作，删除前请留意所选项目。</small>
          </div>
        </template>
        <fieldset v-else-if="page === 3" class="data-directory">
          <legend>用户数据目录</legend>
          <p>当前位置</p>
          <input readonly :value="location?.root" aria-label="当前数据目录">
          <p>下次启动的位置</p>
          <input readonly :value="dest || location?.root" aria-label="下次启动的数据目录">
          <div class="row">
            <button :disabled="!location || choosing || !directory || prefs.saving" @click="browseDirectory">选择目录…</button>
            <button :disabled="!dest || choosing || prefs.saving" @click="dest = ''; reuse = false">取消迁移</button>
          </div>
          <label class="directory-mode"><input type="checkbox" v-model="reuse" :disabled="choosing || prefs.saving">使用已有 MITshell 数据目录</label>
          <p v-if="reuse">请只选择可信的已有目录。切换后将直接使用该目录的会话、凭据及主机信任记录，两个目录的数据不会合并。</p>
          <p v-else>请选择本机空目录。下次启动会复制会话、设置、已保存的凭据、托管密钥、主机指纹和日志。原目录保留。</p>
          <p>确定后，请退出所有 MITshell 窗口及桌面模式 MCP 服务，再重新启动。</p>
          <p>已加密的私钥和密码仍需当前 Windows 账户解密。旧版会话引用的外部私钥不会自动复制。</p>
        </fieldset>
        <fieldset v-else class="keymap">
          <legend>当前按键设置</legend>
          <div class="keymap-body">
            <div class="keymap-table" role="listbox" aria-label="快捷键" tabindex="0" @keydown="listKey($event, visibleRows.findIndex(r => r.id === selected))">
              <div class="keymap-head" aria-hidden="true"><span>组合键</span><span>类型</span><span>操作</span></div>
              <div v-for="r in visibleRows" :key="r.id" role="option" :aria-selected="r.id === selected"
                class="keymap-row" :class="{ current: r.id === selected, recording: recording === r.id }"
                @click="selected = r.id" @dblclick="recording = r.id; keyError = ''">
                <span>{{ r.chord || '未绑定' }}</span><span>{{ r.type }}</span><span>{{ r.label }}</span>
              </div>
              <div v-if="!visibleRows.length" class="keymap-empty">没有匹配的快捷键</div>
            </div>
            <div class="keymap-side">
              <input v-model="finding" type="search" aria-label="查找快捷键" aria-keyshortcuts="Alt+F" placeholder="查找(F)…" autocomplete="off">
              <button type="button" :disabled="!selected" @click="recording = selected ?? 'copy'; keyError = ''">编辑(E)…</button>
              <button type="button" :disabled="!selected" @click="setKey(selected ?? 'copy', '')">删除(D)</button>
              <span class="spacer"></span>
              <button type="button" :disabled="!selected || keysOf[selected ?? ''] === undefined" @click="resetKey(selected ?? 'copy')">重置(R)</button>
            </div>
          </div>
        </fieldset>
        <div class="warn" role="alert">{{ error || keyError || readOnlyNote || prefs.notice || (recording ? '请按下组合键…（Esc 取消）' : '') }}</div>
      </div>
      <footer>
        <button class="primary" :disabled="!!error || prefs.readOnly || !!recording || prefs.saving || choosing" @click="emit('save', location && (location.pending !== dest || (dest && !!location.reuse !== reuse)) ? dest : undefined, !!dest && reuse)">确定</button>
        <button @click="prefs.cancel()">取消</button>
        <span class="spacer"></span>
        <button @click="prefs.reset(); recording = null; keyError = ''">全部恢复默认</button>
      </footer>
    </div>
  </DialogFrame>
</template>

<style scoped>
.settings-page .prompt-options .row { min-height: 24px; margin-block: 2px; height: auto }
.directory-mode { display: flex; align-items: center; gap: 6px; margin-top: 12px }
.data-directory input[readonly] { width: 100%; min-width: 0; user-select: text }
.data-directory p { margin: 10px 0 5px; line-height: 1.6 }
.data-directory .row { margin-top: 10px }
</style>
