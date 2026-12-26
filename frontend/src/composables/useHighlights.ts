import { onBeforeUnmount, onMounted, watch } from 'vue'
import type { IDisposable, Terminal } from '@xterm/xterm'
import { spans } from '../core/display'

// Limit decorations to the viewport. No writes to the terminal buffer.
export function useHighlights(term: Terminal, words: () => string[]) {
  const marks: IDisposable[] = []
  const listeners: IDisposable[] = []
  let frame = 0
  function clear() {
    for (const mark of marks) mark.dispose()
    marks.length = 0
  }
  function draw() {
    frame = 0
    clear()
    const buffer = term.buffer.active
    if (!words().length || buffer.type !== 'normal') return
    for (let row = buffer.viewportY; row < buffer.viewportY + term.rows; row++) {
      const line = buffer.getLine(row)
      if (!line) continue
      for (const range of spans(line, words())) {
        if (marks.length >= 1000) return
        const marker = term.registerMarker(row - buffer.baseY - buffer.cursorY)
        if (!marker) continue
        marks.push(marker)
        term.registerDecoration({ marker, ...range, backgroundColor: '#ffdb66', foregroundColor: '#191919' })
      }
    }
  }
  function schedule() {
    if (!frame && (marks.length || words().length)) frame = requestAnimationFrame(draw)
  }
  onMounted(() => {
    listeners.push(term.onWriteParsed(schedule), term.onResize(schedule), term.onScroll(schedule),
      term.buffer.onBufferChange(schedule))
    schedule()
  })
  watch(words, schedule)
  onBeforeUnmount(() => {
    cancelAnimationFrame(frame)
    for (const listener of listeners) listener.dispose()
    clear()
  })
}
