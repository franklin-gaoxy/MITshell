import { computed, onBeforeUnmount, onMounted, watch } from 'vue'
import type { IDisposable, Terminal } from '@xterm/xterm'
import { cellRange, lineCells } from '../core/display'
import { blankRule, matchLines, textStyle, type Hit, type HighlightRule } from '../core/highlights'
import HighlightWorker from './highlight.worker?worker&inline'

// 着色通过 xterm 装饰完成。仅对本次已装饰的单元格补充字形，不写缓冲区或更改文本。
export function styleRow(row: Element, hits: Hit[], rules: HighlightRule[]) {
  let offset = 0, i = 0
  for (const cell of row.children) {
    const end = offset + (cell.textContent?.length ?? 0)
    while (i < hits.length && hits[i].end <= offset) i++
    if (i === hits.length) break
    const hit = hits[i]
    if (offset < hit.end && end > hit.start) Object.assign((cell as HTMLElement).style, textStyle(rules[hit.rule]))
    offset = end
  }
}

// 仅装饰可见区域。旧版逗号分隔的本地关键词优先级低于共享集。
export function useHighlights(term: Terminal, source: () => HighlightRule[], words: () => string[], notice: (error: Error) => void) {
  const rules = computed(() => [
    ...source().filter(/* 禁用项不参与匹配 */ r => r.enabled).map(/* 去除响应式代理 */ r => ({ ...r })),
    ...words().map(/* 旧词保留原来的大小写规则与颜色 */ word => ({
      ...blankRule(word), sensitive: true, foreground: '#191919', background: '#ffdb66',
    })),
  ])
  const marks: IDisposable[] = []
  const listeners: IDisposable[] = []
  const styles = new Map<number, { text: string; hits: Hit[] }>()
  let frame = 0, timer = 0
  let worker: Worker | undefined
  let running = false, dirty = false, paused = false
  // 一并释放装饰和对应的行标记。
  function clear() {
    styles.clear()
    for (const mark of marks) mark.dispose()
    marks.length = 0
  }
  // 取消在途匹配，切换方案或关闭时不保留上一次的可见文本。
  function stop() {
    window.clearTimeout(timer)
    worker?.terminate()
    worker = undefined
    running = dirty = false
    clear()
  }
  // 慢规则禁止自动重试，修改集合后再启用。
  function suspend() {
    stop()
    paused = true
    notice(new Error('突出显示超时或匹配失败，已暂停本标签高亮。请在工具中检查正则表达式。'))
  }
  // 同一时刻每个终端至多一次请求，合并连续输出。
  function draw() {
    frame = 0
    const buffer = term.buffer.active
    const active = rules.value
    if (!active.length || paused || buffer.type !== 'normal') { stop(); return }
    if (running) { dirty = true; return }
    const top = buffer.viewportY
    const lines = Array.from({ length: term.rows }, /* 仅提取可见文字，跳过无内容的尾格 */ (_, y) =>
      buffer.getLine(top + y)?.translateToString(true) ?? '')
    // 回包时重新核对行号与内容，滚动、改宽和切换缓冲区时丢弃旧结果。
    function paint(result: Hit[][]) {
      window.clearTimeout(timer)
      running = false
      if (dirty) { dirty = false; schedule() }
      clear()
      if (term.buffer.active !== buffer || top !== buffer.viewportY) return
      for (const [y, hits] of result.entries()) {
        if (!hits.length) continue
        const line = buffer.getLine(top + y)
        if (!line || line.translateToString(true) !== lines[y]) continue
        const { columns } = lineCells(line)
        const marker = term.registerMarker(top + y - buffer.baseY - buffer.cursorY)
        if (!marker) continue
        marks.push(marker)
        if (hits.some(/* 纯色由 xterm 自行绘制 */ hit => {
          const rule = active[hit.rule]
          return rule.bold || rule.italic || rule.underline || rule.strike
        })) styles.set(top + y, { text: lines[y], hits })
        for (const hit of hits) {
          const rule = active[hit.rule]
          const range = cellRange(columns, hit.start, hit.end)
          term.registerDecoration({ marker, ...range, foregroundColor: rule.foreground,
            backgroundColor: rule.terminalBackground ? undefined : rule.background })
        }
      }
    }
    if (!active.some(/* 字面量不需要启动线程 */ r => r.regex)) return paint(matchLines(lines, active))
    try {
      worker ??= new HighlightWorker()
      running = true
      worker.onmessage = /* 应用本次视口结果 */ event => paint(event.data)
      worker.onerror = suspend
      timer = window.setTimeout(suspend, 1500)
      worker.postMessage({ lines, rules: active })
    } catch { suspend() }
  }
  // 同一帧只安排一次绘制。
  function schedule() {
    if (!paused && !frame && (marks.length || rules.value.length)) frame = requestAnimationFrame(draw)
  }
  // xterm 的 DOM 渲染器对装饰范围逐格建 span，只给更新行补字形。
  function format({ start, end }: { start: number; end: number }) {
    if (!styles.size) return
    const rows = term.element?.querySelector('.xterm-rows')?.children
    if (!rows) return
    for (let y = start; y <= end; y++) {
      const position = term.buffer.active.viewportY + y
      const styled = styles.get(position)
      if (styled && rows[y] && term.buffer.active.getLine(position)?.translateToString(true) === styled.text)
        styleRow(rows[y], styled.hits, rules.value)
    }
  }
  onMounted(/* 随终端初始化监听 */ () => {
    listeners.push(term.onWriteParsed(schedule), term.onResize(schedule), term.onScroll(schedule),
      term.buffer.onBufferChange(schedule), term.onRender(format))
    schedule()
  })
  watch(rules, /* 修改定义后立即刷新并撤销旧结果 */ () => { stop(); paused = false; schedule() })
  onBeforeUnmount(/* 清理行标记、线程及监听 */ () => {
    cancelAnimationFrame(frame)
    for (const listener of listeners) listener.dispose()
    stop()
  })
}
