<script setup lang="ts">
import { ref, watch } from 'vue'
import { keepAliveDefaults, type KeepAlive } from '../../core/keepAlive'

const model = defineModel<KeepAlive>()
const form = ref({ ...(model.value ?? keepAliveDefaults()) })
watch(form, value => { model.value = { ...value } }, { deep: true, flush: 'sync' })
function reset() {
  form.value = keepAliveDefaults()
  model.value = undefined
}
</script>

<template>
  <fieldset class="keep">
    <legend>保持活动状态</legend>
    <label><input type="checkbox" v-model="form.ssh" aria-label="发送 SSH 保活消息">连接期间发送 SSH 保活消息</label>
    <div class="options">
      <label>间隔 <input type="number" aria-label="SSH 保活间隔" min="1" max="86400" v-model.number="form.interval" :disabled="!form.ssh"> 秒</label>
    </div>
    <label><input type="checkbox" v-model="form.idle" aria-label="空闲时发送字符串">终端空闲时发送字符串</label>
    <div class="options">
      <label>间隔 <input type="number" aria-label="空闲发送间隔" min="1" max="86400" v-model.number="form.idleInterval" :disabled="!form.idle"> 秒</label>
      <label>字符串 <input v-model="form.text" aria-label="空闲字符串" :disabled="!form.idle" maxlength="64" autocomplete="off" spellcheck="false"></label>
    </div>
    <p v-if="form.idle">字符串会输入到终端，不追加回车，可能影响正在编辑的内容。请勿填写密码等敏感信息。</p>
    <label><input type="checkbox" v-model="form.tcp" aria-label="启用 TCP 保活">网络空闲时发送 TCP 保活数据包</label>
  </fieldset>
  <p>下次连接时生效。SSH 和 TCP 保活不向命令行输入字符。</p>
  <button class="reset" @click="reset">恢复保活默认值</button>
</template>

<style scoped>
fieldset.keep > label { display: flex; align-items: center; gap: 3px; margin: 12px 0; max-width: none }
.options { display: flex; flex-wrap: wrap; gap: 8px 20px; margin: 0 0 14px 22px }
.options input { width: 105px; margin-inline: 4px }
.options input:disabled { color: var(--disabled); background: var(--face) }
.reset { margin-top: 10px; padding: 3px 8px; border: 1px solid var(--edge); background: var(--skin-button) }
</style>
