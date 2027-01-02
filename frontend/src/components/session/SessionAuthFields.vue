<script setup lang="ts">
import type { KeyPort } from '../../adapters/host'
import KeySelect from './KeySelect.vue'

defineProps<{ keys: KeyPort; editing: boolean; readonly: boolean }>()
const password = defineModel<string>('password', { required: true })
const remember = defineModel<boolean>('remember', { required: true })
const keyId = defineModel<string>('keyId')
function choose(id?: string) {
  if (id) password.value = ''
  keyId.value = id
}
</script>

<template>
  <div class="session-auth">
    <div v-if="!keyId" class="password-row">
      <label>密码:<input type="password" v-model="password" aria-label="密码"
        :placeholder="editing ? '留空保留原凭据' : '可留空，连接时再输入'" autocomplete="new-password" maxlength="4096"></label>
      <label class="store"><input v-model="remember" type="checkbox" :disabled="readonly">保存密码</label>
    </div>
    <KeySelect :model-value="keyId" :port="keys" @update:model-value="choose" />
  </div>
</template>

<style scoped>
.password-row { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; max-width: 390px }
.password-row label:first-child { display: grid; grid-template-columns: 94px minmax(0, 1fr); align-items: center; flex: 1; min-width: 0 }
.password-row input[type=password] { min-width: 0 }
.store { display: flex; align-items: center; white-space: nowrap }
</style>
