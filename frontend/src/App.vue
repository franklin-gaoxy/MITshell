<script setup lang="ts">
import { useShell } from './composables/useShell'
import MenuBar from './components/layout/MenuBar.vue'
import ToolBar from './components/layout/ToolBar.vue'
import AddressBar from './components/layout/AddressBar.vue'
import StatusBar from './components/layout/StatusBar.vue'
import SessionList from './components/session/SessionList.vue'
import TerminalView from './components/terminal/TerminalView.vue'
import SplitPane from './components/terminal/SplitPane.vue'
import CommandManager from './components/command/CommandManager.vue'
import HistoryDialog from './components/command/HistoryDialog.vue'
import TargetDialog from './components/command/TargetDialog.vue'
import QuickCommandBar from './components/command/QuickCommandBar.vue'
import ComposePane from './components/command/ComposePane.vue'
import SettingsDialog from './components/settings/SettingsDialog.vue'
import CommandMenu from './components/common/CommandMenu.vue'
import DialogFrame from './components/common/DialogFrame.vue'

const { ws, prefs, commands, composer, bars, listing, status, activeTerm, locks, settingsPage, hostName, message, answer,
  register, sync, activate, choose, notice, send, quick, context, run, savePreferences, controls,
  popup, menu, showMenu, tabContext, select } = useShell()
</script>

<template>
  <main v-if="prefs.ready" :class="{ full: ws.fullscreen }">
    <header v-show="!ws.fullscreen">
      <MenuBar :open="popup?.toolbar ? undefined : popup?.title" @show="showMenu" />
      <ToolBar v-show="bars.toolbar" v-bind="controls" :open="popup?.title" @run="run" @show="showMenu" />
      <AddressBar :address="bars.address" :session-strip="bars['session-strip']" @activate="activate" @create="run('new-tab')" />
    </header>
    <div class="workspace">
      <aside v-show="!ws.fullscreen"><slot name="left" /></aside>
      <SplitPane @run="run" @activate="activate" @context="tabContext">
        <template #default="{ id }">
          <TerminalView :id="id" @register="register" @change="sync" @context="context"
            @send="send" @error="notice" />
        </template>
      </SplitPane>
      <aside v-show="!ws.fullscreen"><slot name="right" /></aside>
    </div>
    <QuickCommandBar v-show="!ws.fullscreen && bars.quick" v-model:group="commands.group" @quick="quick" @manage="run('manage-commands')" />
    <ComposePane v-show="!ws.fullscreen && bars.compose" ref="composer" :hint="controls.hint('submit')"
      :private-mode="commands.privateMode" @run="run" @height="commands.resize" @privacy="commands.privateMode = !commands.privateMode" />
    <StatusBar v-show="!ws.fullscreen && bars.status" :terminal="activeTerm" :locks="locks"
      :host="hostName" :status="status" @sessions="run('sessions')" />
    <div v-if="status && (ws.fullscreen || !bars.status)" class="toast" role="alert">
      {{ status }}<button title="关闭提示" @click="status = ''">确定</button>
    </div>
    <CommandMenu v-if="popup" ref="menu" v-bind="controls" :x="popup.x" :y="popup.y"
      :items="popup.items" @select="select" />
    <CommandManager v-if="commands.panel === 'manager'" :initial="commands.group" :error="commands.error"
      @save="commands.saveGroups" @cancel="commands.panel = undefined" />
    <HistoryDialog v-if="commands.panel === 'history'" :entries="commands.entries" :private-mode="commands.privateMode"
      @cancel="commands.panel = undefined" @reuse="commands.reuse" @clear="commands.entries = []"
      @remove="commands.remove" @privacy="commands.privateMode = !commands.privateMode" />
    <TargetDialog v-if="commands.target" :request="commands.target" @send="commands.confirmTargets" @cancel="commands.target = undefined" />
    <SessionList v-if="listing" @cancel="listing = false" @choose="choose" />
    <SettingsDialog v-if="prefs.editing" :initial-page="settingsPage" @save="savePreferences" />
    <DialogFrame v-if="message" :title="message.title" @cancel="answer(false)">
      <div class="message">{{ message.body }}<pre v-if="message.preview">{{ message.preview }}</pre></div>
      <footer>
        <button v-if="message.resolve" @click="answer(true)">发送</button>
        <button autofocus class="primary" @click="answer(false)">{{ message.resolve ? '取消' : '确定' }}</button>
      </footer>
    </DialogFrame>
  </main>
</template>
