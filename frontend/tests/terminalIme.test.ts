// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Terminal } from '@xterm/xterm'
import { bindTerminalIme } from '../src/components/terminal/terminalIme'
import { resolveKey } from '../src/core/keys'

// 使用模拟时钟，覆盖 xterm 异步上屏与候选清空的不同顺序。
beforeEach(() => { vi.useFakeTimers() })
// 清理每例的独立输入区。
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose()
  vi.useRealTimers()
})
const cleanup: Array<() => void> = []

// 只模拟 xterm 公开接口。主动补偿和正常输入必须通过同一条 onData 链。
function fixture() {
  const textarea = document.createElement('textarea')
  document.body.append(textarea)
  textarea.focus()
  const data: string[] = []
  let notify: ((text: string) => void) | undefined
  let live = true
  // 模拟 xterm 原生输入。
  function native(text: string) {
    data.push(text)
    notify?.(text)
  }
  const term: Pick<Terminal, 'textarea' | 'input' | 'onData'> = {
    textarea, input: native,
    // 保存监听并允许释放。
    onData(callback) {
      notify = callback
      return { /* 销毁订阅 */ dispose() { notify = undefined } }
    },
  }
  const { reset, dispose } = bindTerminalIme(term, /* 模拟活动连接 */ () => live)
  // 销毁当前测试用例的监听和节点。
  cleanup.push(() => { dispose(); textarea.remove() })

  // xterm 的文本区可能已有先前内容，不能重复发送前缀。
  function compose(type: string, text = '') {
    // happy-dom 的 CompositionEvent 构造函数不保留 data，显式模拟浏览器的只读字段。
    const event = new CompositionEvent('composition' + type, { bubbles: true })
    Object.defineProperty(event, 'data', { value: text })
    textarea.dispatchEvent(event)
  }
  // 开始一次拼音输入。
  function start(text = 'nihao') {
    textarea.value = 'old'
    compose('start')
    compose('update', text)
    textarea.value += text
  }
  // 结束前可能先收到一次空更新。
  function end(text = '') {
    compose('update', text)
    textarea.value = 'old' + text
    compose('end', text)
  }
  // 对所有键检查不阻止默认行为，也不打断事件传播。
  function key(type: 'down' | 'up', key = 'Shift', extra: KeyboardEventInit = {}) {
    const event = new KeyboardEvent('key' + type, { key, bubbles: true, cancelable: true, ...extra })
    textarea.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    expect(event.cancelBubble).toBe(false)
  }
  // 按照 WebView2 观察到的直接上屏路径派发事件，输入区保留已有前缀。
  function insert(text: string, inputType = 'insertText', isComposing = false) {
    const init = { data: text, inputType, isComposing, bubbles: true, composed: true }
    textarea.dispatchEvent(new InputEvent('beforeinput', init))
    textarea.value += text
    textarea.dispatchEvent(new InputEvent('input', init))
  }
  // 仅取消候选，没有真实提交。
  function lost() {
    start()
    key('down')
    end()
    key('up')
  }
  return { textarea, data, native, start, end, key, insert, lost, reset, dispose,
    // 会话已关闭或被切换。
    detach() { live = false },
  }
}

// 搜狗在 WebView2 中可能仅暴露字母抬起，随后在 Shift 抬起前直接提交文本。
it('无组字事件时左右 Shift 均接收实际提交的字母一次', () => {
  const f = fixture()
  f.textarea.value = 'old'
  for (const code of ['ShiftLeft', 'ShiftRight']) {
    f.key('up', 'n')
    f.key('up', 'i')
    f.key('down', 'Shift', { code, shiftKey: true })
    f.insert('ni')
    f.key('up', 'Shift', { code })
    expect(f.data.at(-1)).toBe('ni')
  }
  expect(f.data).toEqual(['ni', 'ni'])
})

// xterm 捕获阶段已发出的文本不能由兼容层再次发送。
it('原生已处理、Process、粘贴和正在组字的输入全部透传', () => {
  const f = fixture()
  f.key('down')
  f.textarea.addEventListener('input', /* 模拟 xterm 先收到事件 */ () => f.native('ni'), { capture: true, once: true })
  f.insert('ni')
  f.key('down', 'Process', { code: 'ShiftRight', keyCode: 229 })
  f.insert('abc')
  f.key('down')
  f.insert('abc', 'insertFromPaste')
  f.key('down')
  f.insert('abc', 'insertText', true)
  f.key('down')
  f.key('up')
  f.insert('abc')
  expect(f.data).toEqual(['ni'])
})

// 不能根据预编辑区的旧值猜测用户是否要输入。
it('仅清空候选或只收到 Shift 抬起不发送旧拼音', () => {
  const f = fixture()
  f.lost()
  f.start('abc')
  f.end()
  f.key('up')
  vi.runAllTimers()
  expect(f.data).toEqual([])
})

// 不按文本内容做全局去重，下一轮相同输入应独立上屏。
it('输入法原生、延迟提交和连续重复输入均不过滤、不重复', () => {
  const f = fixture()
  f.start()
  f.key('down')
  f.end('nihao')
  f.key('up')
  f.native('nihao')
  f.lost()
  window.setTimeout(/* xterm 异步提交 */ () => f.native('nihao'), 0)
  vi.runAllTimers()
  expect(f.data).toEqual(['nihao', 'nihao'])
})

// 普通空格、数字、Shift 选词、Enter、Esc 都由输入法处理。
it('中文选词、取消、删除和不含 Shift 的空结束不触发补发', () => {
  const f = fixture()
  for (const key of [' ', '1', 'Shift', 'Enter']) {
    f.start()
    f.key('down', key)
    f.end('你好')
    f.key('up', key)
    f.native('你好')
    vi.runAllTimers()
  }
  f.start()
  f.end()
  vi.runAllTimers()
  for (const key of ['Escape', 'Backspace']) {
    f.start('a')
    f.key('down', key)
    f.end()
    f.key('up')
    vi.runAllTimers()
  }
  expect(f.data).toEqual(['你好', '你好', '你好', '你好'])
})

// 原生结果优先，不猜测其他语言、控制字符或未结束的候选。
it('其他输入法和含标点、数字、换行的内容不走英文字母补偿', () => {
  const f = fixture()
  for (const text of ['你好', 'かな', '한글', 'foo1', 'a;b', 'abc\r', 'abc\n', 'a b']) {
    f.key('down')
    f.insert(text)
    f.start(text)
    f.key('down')
    f.end()
    f.key('up')
    vi.runAllTimers()
  }
  f.start()
  f.key('down')
  f.key('up', 'Shift', { isComposing: true })
  vi.runAllTimers()
  expect(f.data).toEqual([])
})

// 修饰键与业务键仍交给原快捷键解析器。
it('组合快捷键、Shift 加字母、下一次键入均使旧补偿失效', () => {
  const f = fixture()
  for (const extra of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
    f.start()
    f.key('down', 'Shift', extra)
    f.insert('abc')
    f.end()
    f.key('up')
    vi.runAllTimers()
  }
  f.start()
  f.key('down')
  f.key('down', 'A', { shiftKey: true })
  f.insert('A')
  f.end()
  f.key('up')
  vi.runAllTimers()
  f.key('down')
  f.reset() // 粘贴和切换会话都由组件显式取消
  vi.runAllTimers()
  f.insert('abc')
  f.key('down')
  f.key('down', 'Enter')
  f.insert('abc')
  vi.runAllTimers()
  expect(f.data).toEqual([])
  expect(resolveKey({ key: 'd', ctrl: true, shift: true, focus: 'terminal' })).toBe('split')
})

// 未决补偿不能越过焦点、会话或输入轮次边界。
it('新组字、窗口失焦、切换会话和关闭标签均不串发', () => {
  const f = fixture()
  f.key('down')
  f.start('next')
  f.insert('abc')
  f.key('down')
  window.dispatchEvent(new Event('blur'))
  f.insert('abc')
  f.key('down')
  const g = fixture()
  f.insert('abc')
  g.key('down')
  g.detach()
  g.insert('abc')
  f.textarea.focus()
  f.key('down')
  f.dispose()
  f.insert('abc')
  expect(f.data).toEqual([])
  expect(g.data).toEqual([])
})
