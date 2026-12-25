<script setup lang="ts">
import { useShell } from './composables/useShell'
import MenuBar from './components/layout/MenuBar.vue'
import ToolBar from './components/layout/ToolBar.vue'
import AddressBar from './components/layout/AddressBar.vue'
import StatusBar from './components/layout/StatusBar.vue'
import TerminalTabs from './components/terminal/TerminalTabs.vue'
import TerminalView from './components/terminal/TerminalView.vue'
import SplitPane from './components/terminal/SplitPane.vue'
import QuickCommandBar from './components/command/QuickCommandBar.vue'
import ComposePane from './components/command/ComposePane.vue'
import SettingsDialog from './components/settings/SettingsDialog.vue'
import CommandMenu from './components/common/CommandMenu.vue'
import DialogFrame from './components/common/DialogFrame.vue'

const { ws, prefs, composer, showQuick, showCompose, status, size, hostName, message, answer,
  register, sync, activate, notice, send, quick, context, run, savePreferences, controls,
  popup, menu, showMenu, tabContext, select } = useShell()
</script>

<template>
  <main v-if="prefs.ready" :class="{ full: ws.fullscreen }">
    <header v-show="!ws.fullscreen">
      <MenuBar :open="popup?.title" @show="showMenu" />
      <ToolBar v-bind="controls" @run="run" />
      <AddressBar @activate="activate" />
    </header>
    <div class="workspace">
      <aside v-show="!ws.fullscreen"><slot name="left" /></aside>
      <div class="center">
        <TerminalTabs v-show="!ws.fullscreen" @run="run" @activate="activate" @context="tabContext" />
        <SplitPane>
          <TerminalView v-for="s in ws.sessions" :key="s.id" :id="s.id"
            :style="{ order: 2 * ws.panes.indexOf(s.id), flexGrow: ws.weights[ws.panes.indexOf(s.id)] }"
            @register="register" @change="sync" @context="context" @send="send" @error="notice" />
        </SplitPane>
      </div>
      <aside v-show="!ws.fullscreen"><slot name="right" /></aside>
    </div>
    <QuickCommandBar v-show="!ws.fullscreen && showQuick" @quick="quick" />
    <ComposePane v-show="!ws.fullscreen && showCompose" ref="composer" :hint="controls.hint('submit')"
      @submit="run('submit')" @close="run('compose-pane')" />
    <StatusBar v-show="!ws.fullscreen" :size="size" :host="hostName" :status="status" />
    <CommandMenu v-if="popup" ref="menu" v-bind="controls" :x="popup.x" :y="popup.y"
      :items="popup.items" @select="select" />
    <SettingsDialog v-if="prefs.editing" @save="savePreferences" />
    <DialogFrame v-if="message" :title="message.title" @cancel="answer(false)">
      <div class="message">{{ message.body }}<pre v-if="message.preview">{{ message.preview }}</pre></div>
      <footer>
        <button v-if="message.resolve" @click="answer(true)">发送</button>
        <button autofocus class="primary" @click="answer(false)">{{ message.resolve ? '取消' : '确定' }}</button>
      </footer>
    </DialogFrame>
  </main>
</template>
