import type { Terminal } from '@xterm/xterm'

// 仅匹配单独按下的实体 Shift。229/Process 由 xterm 自己异步比较输入区变化。
function standaloneShift(e: KeyboardEvent) {
  return (e.key === 'Shift' || e.keyCode === 16) && e.keyCode !== 229 &&
    !e.isComposing && !e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey
}

// WebView2 中，部分输入法在 Shift 按下与抬起之间直接提交 insertText，
// 没有 composition 事件。xterm 6 此时仍标记 keyDownSeen，会忽略这次输入。
export function bindTerminalIme(term: Pick<Terminal, 'textarea' | 'onData' | 'input'>, current: () => boolean) {
  const target = term.textarea
  if (!target) throw new Error('请在终端挂载后绑定输入法')
  const area = target
  let shiftOnly = false

  // 仅保存按键状态。原生提交、失焦、粘贴和切换会话都结束本次判断。
  function reset() {
    shiftOnly = false
  }

  // 后续任何按键（含 Shift+A）都使单独 Shift 失效，不拦截事件。
  function down(e: KeyboardEvent) {
    shiftOnly = standaloneShift(e)
  }

  // 在 xterm 的捕获监听之后处理。若它已触发 onData，reset 已清除标记。
  function inserted(e: Event) {
    if (!shiftOnly) return
    reset()
    const input = e as InputEvent
    if (input.defaultPrevented || input.isComposing || input.inputType !== 'insertText') return
    const text = input.data
    if (!text || !/^[A-Za-z]+$/.test(text)) return
    if (!current() || area.ownerDocument.activeElement !== area) return
    // 只使用本次实际提交的字母，不还原候选、不追加回车，复用原终端的发送入口。
    term.input(text, true)
  }

  const sent = term.onData(reset)
  area.addEventListener('keydown', down, true)
  area.addEventListener('keyup', reset, true)
  area.addEventListener('compositionstart', reset)
  area.addEventListener('compositionend', reset)
  area.addEventListener('input', inserted)
  area.addEventListener('blur', reset)
  window.addEventListener('blur', reset)

  // 与终端实例一起销毁，独立窗口和标签之间不共享按键状态。
  function dispose() {
    reset()
    sent.dispose()
    area.removeEventListener('keydown', down, true)
    area.removeEventListener('keyup', reset, true)
    area.removeEventListener('compositionstart', reset)
    area.removeEventListener('compositionend', reset)
    area.removeEventListener('input', inserted)
    area.removeEventListener('blur', reset)
    window.removeEventListener('blur', reset)
  }
  return { reset, dispose }
}
