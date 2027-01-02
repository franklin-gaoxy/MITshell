<script setup lang="ts">
import { ref } from 'vue'
import { appVersion, frameworks, versionText } from '../../core/about'
import DialogFrame from './DialogFrame.vue'
import logo from '../../../../logo.svg'

const emit = defineEmits<{ cancel: [] }>()
const feedback = ref('')
async function copy(event: MouseEvent) {
  const view = (event.currentTarget as HTMLElement).ownerDocument.defaultView!
  try {
    await view.navigator.clipboard.writeText(versionText)
    feedback.value = '已复制'
  } catch {
    feedback.value = '请选中版本信息手动复制'
  }
}
</script>

<template>
  <DialogFrame title="关于 MITshell" class="about-dialog" @cancel="emit('cancel')">
    <div class="about-body">
      <div class="identity">
        <img :src="logo" alt="">
        <div><h2>MITshell</h2><span>SSH 终端客户端</span></div>
        <span class="spacer" />
        <strong>版本 {{ appVersion }}</strong>
      </div>
      <section v-for="group in frameworks" :key="group.title">
        <h3>{{ group.title }}</h3>
        <dl>
          <div v-for="[name, version] in group.entries" :key="name">
            <dt>{{ name }}</dt><dd>{{ version }}</dd>
          </div>
        </dl>
      </section>
    </div>
    <footer>
      <button @click="copy">复制版本信息</button>
      <small role="status">{{ feedback }}</small>
      <span class="spacer" />
      <button autofocus class="primary" @click="emit('cancel')">确定</button>
    </footer>
  </DialogFrame>
</template>

<style scoped>
.about-body { padding: 18px 20px 12px; background: var(--paper); overflow: auto; user-select: text }
.identity { display: flex; align-items: center; gap: 12px; margin-bottom: 16px }
.identity img { width: 46px }
.identity span { color: var(--muted) }
h2 { font-size: 22px; font-weight: 600; margin: 0 0 2px }
strong { font-size: 15px; font-weight: 600 }
h3 { font-size: inherit; margin: 10px 0 3px; padding-bottom: 5px; border-bottom: 1px solid var(--line); color: var(--accent) }
dl { margin: 0 }
dl div { display: flex; justify-content: space-between; align-items: center; min-height: var(--item-h) }
dd { margin: 0; font-family: var(--mono) }
@media (max-height: 520px) {
  .about-body { padding: 8px 16px }
  .identity { margin-bottom: 6px }
  .identity img { width: 38px }
  h2 { font-size: 18px }
  h3 { margin-top: 5px; padding-bottom: 3px }
  dl div { min-height: 22px }
}
</style>
