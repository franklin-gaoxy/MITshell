import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import type { Action } from '../core/actions'
import type { Id } from '../core/workspace'
import type CommandMenu from '../components/common/CommandMenu.vue'

type Items = (Action | null)[]
interface Popup { x: number; y: number; items: Items; title?: string; id?: Id }

export function useMenus(run: (action: Action, id?: Id) => void) {
  const popup = shallowRef<Popup>()
  const menu = ref<InstanceType<typeof CommandMenu>>()
  let previous: HTMLElement | null = null
  function dismiss() {
    if (!popup.value) return
    popup.value = undefined
    if (document.activeElement?.closest('.dropdown')) previous?.focus()
  }
  function showMenu(title: string, anchor: HTMLElement, items: Items) {
    if (popup.value?.title === title) return dismiss()
    if (!popup.value) previous = document.activeElement as HTMLElement
    const { left, bottom } = anchor.getBoundingClientRect()
    popup.value = { x: left, y: bottom, title, items }
  }
  function context(e: MouseEvent, id: Id, items: Items) {
    previous = document.activeElement as HTMLElement
    popup.value = { x: e.clientX, y: e.clientY, id, items }
  }
  function select(action: Action) {
    const target = popup.value?.id
    dismiss()
    run(action, target)
  }
  function outside(e: PointerEvent) {
    const el = e.target as HTMLElement
    if (!el.closest('.dropdown') && !(popup.value?.title && el.closest('.menubar button'))) dismiss()
  }
  function handleKey(e: KeyboardEvent) {
    if (!popup.value) return false
    if (e.key === 'Enter' && document.activeElement?.closest('.dropdown')) return true
    e.preventDefault()
    e.stopPropagation()
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') menu.value?.navigate(e)
    else dismiss()
    return true
  }
  onMounted(() => {
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('blur', dismiss)
    window.addEventListener('resize', dismiss)
  })
  onBeforeUnmount(() => {
    window.removeEventListener('pointerdown', outside, true)
    window.removeEventListener('blur', dismiss)
    window.removeEventListener('resize', dismiss)
  })
  return { popup, menu, showMenu, tabContext: (e: MouseEvent, id: Id) => context(e, id, ['dup-tab', 'close-tab']),
    openContext: context, select, handleKey }
}
