<script setup lang="ts">
import { fileSize, type RemoteEntry } from './files'
import Icon from '../common/Icon.vue'

defineProps<{ local?: boolean; showParent?: boolean; entries: RemoteEntry[]; marked: Set<string>; ready: boolean }>()
defineEmits<{
  choose: [file: RemoteEntry, e: MouseEvent]
  open: [file: RemoteEntry]
  rename: [file: RemoteEntry]
  context: [e: MouseEvent, file?: RemoteEntry]
  up: []
  clear: []
  scroll: []
}>()
const date = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })

// 扩展名只用于展示，不据此决定能否传输或执行。
function kind(row: RemoteEntry) {
  if (row.directory) return '文件夹'
  if (!row.regular) return '特殊文件'
  const pos = row.name.lastIndexOf('.')
  return pos > 0 && pos < row.name.length - 1 ? row.name.slice(pos + 1).toUpperCase() : '文件'
}
</script>

<template>
  <div class="entries" :class="local ? 'local-list' : 'file-list'" @click.self="$emit('clear')"
    @scroll="$emit('scroll')" @contextmenu.prevent="$emit('context', $event)">
    <div class="list-top">
      <div class="columns headings">
        <span>名称</span><span class="meta"><span>大小</span><span>类型</span></span><span>修改时间</span>
      </div>
      <!-- 导航行独立于 entries，不能加入多选、传输或文件操作。 -->
      <button v-if="showParent" type="button" class="columns parent-row" title="返回上级目录" aria-label=".. 上级目录"
        :disabled="!ready" @contextmenu.stop.prevent @click="$emit('clear')"
        @dblclick="!$event.ctrlKey && !$event.shiftKey && $emit('up')" @keydown.enter.prevent="!$event.repeat && $emit('up')">
        <span class="file-label"><Icon name="ssh" class="folder" /><span>..</span></span>
      </button>
    </div>
    <button v-for="entry in entries" :class="{ ordinary: entry.directory || entry.regular }" :key="entry.name" class="columns" :title="entry.name"
      :disabled="!ready || (!entry.directory && !entry.regular)" :aria-pressed="marked.has(entry.name)"
      @contextmenu.stop.prevent="$emit('context', $event, entry)" @keydown.f2.prevent="$emit('rename', entry)"
      @click="$emit('choose', entry, $event)" @dblclick="!$event.ctrlKey && !$event.shiftKey && $emit('open', entry)"
      @keydown.enter.prevent="$emit('open', entry)">
      <span class="file-label">
        <Icon :name="entry.directory ? 'ssh' : 'logs'" :class="{ folder: entry.directory }" />
        <span class="file-name" dir="auto">{{ entry.name }}</span>
      </span>
      <span class="meta"><span>{{ entry.regular ? fileSize(entry.size) : '' }}</span><span>{{ kind(entry) }}</span></span>
      <span>{{ entry.modified ? date.format(entry.modified) : '' }}</span>
    </button>
    <p v-if="ready && !entries.length">此目录为空</p>
  </div>
</template>

<style scoped>
.entries { flex: 1; min-height: 0; overflow: auto; background: var(--paper); border-top: 1px solid var(--line); container-type: inline-size }
.columns {
  display: grid; grid-template-columns: minmax(130px,1fr) 148px 138px; grid-template-rows: minmax(0,1fr);
  height: 21px; align-items: center; gap: 0; min-width: 100%; width: 100%; padding: 0;
  text-align: left; border: 1px solid transparent; box-sizing: border-box;
}
.columns span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.columns > span:not(.meta), .meta span { padding: 0 6px }
.meta { display: grid; grid-template-columns: 84px 1fr }
.meta span:first-child { text-align: right }
.file-label { display: flex; align-items: center; gap: var(--gap) }
/* 操作锁定期间保留文件名与图标的可读性，特殊类型仍为灰色。 */
.entries button.ordinary:disabled { color: var(--text) }
.entries button.ordinary:disabled .icon { opacity: 1; filter: none }
.file-label .icon { color: var(--muted); width: 14px; height: 14px }
.file-label .folder { color: #b47a12; fill: #ffcf64 }
.list-top { position: sticky; top: 0; z-index: 1; background: var(--paper) }
.headings { height: 25px; border-bottom-color: var(--line) }
.file-list:has(.parent-row) { scroll-padding-top: 46px }
.parent-row:focus { background: var(--selected); border-color: var(--highlight) }
.headings .meta span, .headings > span:last-child { border-left: 1px solid var(--line) }
.entries p { text-align: center; color: var(--muted) }
@container (max-width: 455px) {
  .columns { grid-template-columns: minmax(112px,1fr) 78px 126px; min-width: 316px }
  .meta { grid-template-columns: 1fr }
  .meta span:last-child { display: none }
}
</style>
