import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import logo from '../../logo.svg'
import '@xterm/xterm/css/xterm.css'
import './styles/variables.css'
import './styles/controls.css'
import './styles/layout.css'
import './styles/dialogs.css'
import './styles/commands.css'

// 与应用窗口、对话框共用根目录标识。
document.querySelector<HTMLLinkElement>('link[rel="icon"]')!.href = logo
createApp(App).use(createPinia()).mount('#app')
