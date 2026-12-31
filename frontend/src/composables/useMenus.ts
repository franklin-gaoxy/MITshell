import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import type { Profile } from '../core/ssh'
import type { Action } from '../core/actions'
import type { Id } from '../core/workspace'
import type CommandMenu from '../components/common/CommandMenu.vue'

type Items = (Action | null)[]
interface Popup { terminal?: boolean; x: number; y: number; items: Items; title?: string; id?: Id; toolbar?: boolean; properties?: boolean }

// 协调主菜单、上下文菜单与窗口键盘入口。
export function useMenus(run: (action: Action, id?: Id, profile?: Profile) => void) {
  const popup = shallowRef<Popup>()
  const menu = ref<InstanceType<typeof CommandMenu>>()
  let previous: HTMLElement | null = null
  // 键盘导航结束后恢复打开前的焦点。
  function dismiss() {
    if (!popup.value) return
    popup.value = undefined
    if (document.activeElement?.closest('.dropdown')) previous?.focus()
  }
  // 将下拉菜单对齐到标题左下角。
  function showMenu(title: string, anchor: HTMLElement, items: Items, properties = false) {
    if (popup.value?.title === title) return dismiss()
    if (!popup.value) previous = document.activeElement as HTMLElement
    const { left, bottom } = anchor.getBoundingClientRect()
    popup.value = { x: left, y: bottom, title, items, properties, toolbar: !!anchor.closest('.toolbar') }
  }
  // 记录右键实际点击的会话。
  function context(e: MouseEvent, id: Id, items: Items, terminal = false) {
    previous = document.activeElement as HTMLElement
    popup.value = { x: e.clientX, y: e.clientY, id, items, terminal }
  }
  // 关闭菜单后按捕获的目标执行。
  function select(action: Action, profile?: Profile) {
    const target = popup.value?.id
    dismiss()
    run(action, target, profile)
  }
  // 点击菜单区域以外时关闭。
  function outside(e: PointerEvent) {
    const el = e.target as HTMLElement
    if (!el.closest('.dropdown') && !(popup.value?.title && el.closest('.menubar button, .tool-arrow'))) dismiss()
  }
  // 菜单打开期间隔离终端、撰写与菜单导航。
  function handleKey(e: KeyboardEvent, key?: string) {
    // 复用窗口唯一的键盘入口，只响应已显示的主菜单助记符。
    if (key) {
      const anchor = document.querySelector<HTMLButtonElement>('.menubar button[data-key="' + key + '"]')
      if (anchor?.offsetWidth) {
        e.preventDefault()
        e.stopPropagation()
        if (!e.repeat) anchor.click()
        return true
      }
    }
    if (!popup.value) return false
    if (e.key === 'Enter' && document.activeElement?.closest('.dropdown') && !e.repeat) return true
    e.preventDefault()
    e.stopPropagation()
    if ((popup.value.properties || popup.value.terminal) && menu.value?.propertyKey(e.key)) return true
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') menu.value?.navigate(e)
    else if (popup.value.title && !popup.value.toolbar && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      const buttons = [...document.querySelectorAll<HTMLButtonElement>('.menubar button')]
      const i = buttons.findIndex(/* 由展开状态定位当前菜单 */ button => button.getAttribute('aria-expanded') === 'true')
      buttons[(i + (e.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length]?.click()
    } else dismiss()
    return true
  }
  // 注册窗口级关闭条件。
  onMounted(() => {
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('blur', dismiss)
    window.addEventListener('resize', dismiss)
  })
  // 清理窗口监听。
  onBeforeUnmount(() => {
    window.removeEventListener('pointerdown', outside, true)
    window.removeEventListener('blur', dismiss)
    window.removeEventListener('resize', dismiss)
  })
  // 标签右键不预先切换活动终端。
  function tabContext(e: MouseEvent, id: Id) { context(e, id, ['new-tab', 'dup-tab', 'session-properties', 'logs', 'disconnect', 'reconnect', null, 'close-tab']) }
  return { popup, menu, showMenu, tabContext,
    openContext: context, select, handleKey }
}
