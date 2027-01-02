<script setup lang="ts">
import { styleVars } from './core/style'
import StyleDialog from './components/settings/StyleDialog.vue'
import HighlightManager from './components/terminal/HighlightManager.vue'
import DisplayPreview from './components/terminal/DisplayPreview.vue'
import DisplayFields from './components/terminal/DisplayFields.vue'
import { displayError } from './core/display'
import { useShell } from './composables/useShell'
import Icon from './components/common/Icon.vue'
import MenuBar from './components/layout/MenuBar.vue'
import ToolBar from './components/layout/ToolBar.vue'
import AddressBar from './components/layout/AddressBar.vue'
import AISharing from './components/terminal/AISharing.vue'
import StatusBar from './components/layout/StatusBar.vue'
import FileDialog from './components/transfer/FileDialog.vue'
import LogDialog from './components/session/LogDialog.vue'
import KeyManager from './components/session/KeyManager.vue'
import SessionSidebar from './components/session/SessionSidebar.vue'
import SSHManager from './components/session/SSHManager.vue'
import TerminalView from './components/terminal/TerminalView.vue'
import SplitPane from './components/terminal/SplitPane.vue'
import CommandManager from './components/command/CommandManager.vue'
import HistoryDialog from './components/command/HistoryDialog.vue'
import TargetDialog from './components/command/TargetDialog.vue'
import QuickCommandBar from './components/command/QuickCommandBar.vue'
import ComposePane from './components/command/ComposePane.vue'
import SettingsDialog from './components/settings/SettingsDialog.vue'
import CommandMenu from './components/common/CommandMenu.vue'
import AboutDialog from './components/common/AboutDialog.vue'
import DialogFrame from './components/common/DialogFrame.vue'

const { ai, toggleHeader, fileTarget, keyManager, highlights, highlightError, browseHighlights, saveHighlights, about, stylePicker, styleDraft, styleIssue, loadStyle, applyStyle, logs, appearance, applyDisplay, ssh, ws, prefs, commands, composer, bars, status, activeTerm, locks, settingsPage, message, answer,
  inform, silence, register, sync, activate, notice, send, quick, context, run, savePreferences, controls,
  popup, menu, showMenu, tabContext, select } = useShell()
</script>

<template>
  <main v-if="prefs.ready" :style="styleVars(prefs.activeStyle)" :data-palette="prefs.activeStyle?.base" :data-style="prefs.uiStyle" :class="{ full: ws.fullscreen }">
    <header v-show="!ws.fullscreen" :class="{ folded: !prefs.headerExpanded }">
      <MenuBar :open="popup?.toolbar ? undefined : popup?.title" @show="showMenu" />
      <div class="tools-row" :class="{ 'without-tools': !bars.toolbar }">
        <ToolBar v-show="bars.toolbar" v-bind="controls" :open="popup?.title" @run="run" @show="showMenu" />
        <button class="header-toggle" :aria-expanded="prefs.headerExpanded"
          :title="prefs.headerMode !== 'remember' ? '显示方式已固定，可在设置 → 终端中修改' : prefs.headerExpanded ? '收起菜单栏和地址栏' : '展开菜单栏和地址栏'"
          :aria-label="prefs.headerExpanded ? '收起菜单栏和地址栏' : '展开菜单栏和地址栏'"
          :disabled="prefs.headerMode !== 'remember' || prefs.saving || prefs.readOnly"
          @mousedown.prevent @click="toggleHeader"><Icon name="expand" /></button>
      </div>
      <AddressBar :address="prefs.headerExpanded && bars.address" @activate="activate" />
    </header>
    <div class="work-area">
      <KeepAlive>
        <SessionSidebar v-if="bars.sidebar && !ws.fullscreen" @close="run('session-sidebar')"
          @manage="run('ssh')" @connect="run('ssh', ws.active, $event)" @edit="run('session-properties', ws.active, $event)" />
      </KeepAlive>
      <div class="terminal-area">
        <div class="workspace">
          <div v-if="!ws.active" class="empty-workspace">
            <button @click="run('new-tab')">新建 SSH 会话…</button>
            <button @click="run('ssh')">打开会话管理器…</button>
          </div>
          <SplitPane v-else @run="run" @activate="activate" @context="tabContext">
            <template #default="{ id }">
              <TerminalView :id="id" @register="register" @change="sync" @context="context"
                @send="send" @ime="ai.ime" @error="notice" />
            </template>
          </SplitPane>
          <aside v-show="!ws.fullscreen"><slot name="right" /></aside>
        </div>
        <QuickCommandBar v-if="ws.active" v-show="!ws.fullscreen && bars.quick" v-model:group="commands.group" @quick="quick" @manage="run('manage-commands')" />
        <ComposePane v-if="ws.active" v-show="!ws.fullscreen && bars.compose" ref="composer" :hint="controls.hint('submit')"
          :private-mode="commands.privateMode" @run="run" @scope="commands.setScope" @height="commands.resize" @privacy="commands.privateMode = !commands.privateMode" />
      </div>
    </div>
    <StatusBar v-show="!ws.fullscreen && bars.status" :terminal="activeTerm" :locks="locks"
      :status="status" @logs="run('logs')">
      <AISharing v-if="ai.enabled" :ai="ai" />
    </StatusBar>
    <AISharing v-if="ai.enabled && (ws.fullscreen || !bars.status)" class="ai-floating" :ai="ai" />
    <DialogFrame v-if="ai.approval" :title="ai.approval.closing ? 'AI 请求关闭 SSH 标签' : 'AI 请求打开 SSH 会话'" @cancel="ai.approval.finish(false)">
      <div class="message">允许 AI 在本窗口{{ ai.approval.closing ? '关闭' : '打开' }}「{{ ai.approval.profile.name }}」吗？
        <p>{{ ai.approval.profile.user }}@{{ ai.approval.profile.host }}:{{ ai.approval.profile.port }}</p>
        <p v-if="ai.approval.closing">关闭标签将断开 SSH 连接，可能中断仍在运行的程序。</p>
        <p v-else>使用该会话已保存的登录方式。登录后仍需单独授权 AI 读取或操作终端。</p>
      </div>
      <footer>
        <button @click="ai.approval.finish(true)">{{ ai.approval.closing ? '关闭标签' : '打开会话' }}</button>
        <button autofocus class="primary" @click="ai.approval.finish(false)">取消</button>
      </footer>
    </DialogFrame>
    <div v-if="status && (ws.fullscreen || !bars.status)" class="toast" role="alert">
      {{ status }}<button title="关闭提示" @click="status = ''">确定</button>
    </div>
    <CommandMenu v-if="popup" ref="menu" v-bind="controls" :x="popup.x" :y="popup.y"
      :terminal="popup.terminal" :properties="popup.properties" :items="popup.items" @select="select" />
    <CommandManager v-if="commands.panel === 'manager'" :initial="commands.group" :error="commands.error"
      @save="commands.saveGroups" @cancel="commands.panel = undefined" />
    <HistoryDialog v-if="commands.panel === 'history'" :entries="commands.entries" :private-mode="commands.privateMode"
      @cancel="commands.panel = undefined" @reuse="commands.reuse" @clear="commands.entries = []"
      @remove="commands.remove" @privacy="commands.privateMode = !commands.privateMode" />
    <TargetDialog v-if="commands.target" :request="commands.target" @send="commands.confirmTargets" @cancel="commands.target = undefined" />
    <DialogFrame v-if="appearance" :title="'当前终端显示 · ' + ws.name(appearance.id)" @cancel="appearance = undefined">
      <div class="message">
        <DisplayFields v-model="appearance.draft" @browse="browseHighlights" />
        <DisplayPreview :display="appearance.draft" />
        <p role="alert">{{ displayError(appearance.draft) || '仅影响当前标签。持久配置请在 SSH 会话管理器中保存。' }}</p>
      </div>
      <footer>
        <button @click="appearance.draft = {}">恢复默认</button>
        <button class="primary" :disabled="!!displayError(appearance.draft)" @click="applyDisplay">确定</button>
        <button @click="appearance = undefined">取消</button>
      </footer>
    </DialogFrame>
    <FileDialog v-if="fileTarget" @silence="silence('confirmDeleteRemote')" :id="fileTarget" :address="ws.address(fileTarget)" :port="ssh.host.files"
      :subscribe="ssh.host.onFileProgress" @close="fileTarget = undefined; activate(ws.active)" />
    <LogDialog v-if="logs.target" :logs="logs" />
    <SSHManager v-if="ssh.panel" :ssh="ssh" @browse="browseHighlights" />
    <HighlightManager v-if="highlights" @silence="silence('confirmDeleteHighlight')" :error="highlightError"
      :current="(highlights.draft ?? ws.session(highlights.id)?.display)?.highlightId"
      :can-apply="!!highlights.draft || !!ws.session(highlights.id)"
      @save="saveHighlights" @cancel="highlights = undefined" />
    <input ref="stylePicker" type="file" accept=".json,application/json" hidden @change="loadStyle">
    <StyleDialog v-if="styleDraft" :initial="styleDraft" :busy="prefs.saving" :error="styleIssue"
      :replacing="!!prefs.customStyle" @cancel="styleDraft = undefined" @apply="applyStyle('custom', $event)" />
    <KeyManager v-if="keyManager" :port="ssh.host.keys" @cancel="keyManager = false" />
    <SettingsDialog v-if="prefs.editing" :directory="ssh.host.directory" :initial-page="settingsPage" :audit="ai.audit" :recent-ai="ssh.host.recentAI" @save="savePreferences" @notice="inform" />
    <AboutDialog v-if="about" @cancel="about = false" />
    <DialogFrame v-if="message" :title="message.title" @cancel="answer(false)">
      <div class="message">{{ message.body }}<pre v-if="message.preview">{{ message.preview }}</pre></div>
      <footer>
        <label class="remember-paste">
          <input v-model="message.remember" type="checkbox" :disabled="prefs.readOnly || prefs.saving">
          {{ !message.resolve ? '不再提示' : message.keys.length > 1 ? '不再确认多行和群发' :
            message.keys[0] === 'confirmBroadcast' ? '不再确认群发' : '记住选择，下次直接发送' }}
        </label>
        <button v-if="message.resolve" @click="answer(true)">发送</button>
        <button autofocus class="primary" @click="answer(!message.resolve)">{{ message.resolve ? '取消' : '确定' }}</button>
      </footer>
    </DialogFrame>
  </main>
</template>
