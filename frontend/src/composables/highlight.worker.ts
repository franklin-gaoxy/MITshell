import { matchLines, type HighlightRule } from '../core/highlights'

// 在可终止的独立线程执行用户正则，消息仅包含本次可见行与规则。
self.onmessage = (event: MessageEvent<{ lines: string[]; rules: HighlightRule[] }>) => {
  self.postMessage(matchLines(event.data.lines, event.data.rules))
}
