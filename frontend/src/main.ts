import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import '@xterm/xterm/css/xterm.css'
import './styles/variables.css'
import './styles/controls.css'
import './styles/layout.css'
import './styles/dialogs.css'

createApp(App).use(createPinia()).mount('#app')
