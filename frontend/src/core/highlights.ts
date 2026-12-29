export interface HighlightRule {
  text: string
  description: string
  enabled: boolean
  sensitive: boolean
  regex: boolean
  foreground: string
  background: string
  terminalBackground: boolean
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
}
export interface HighlightSet { id: string; name: string; rules: HighlightRule[] }
export interface Hit { start: number; end: number; rule: number }
export const colorPattern = /^#[0-9a-f]{6}$/i
export const idPattern = /^[a-zA-Z0-9_-]{1,64}$/

// 每条规则独立编辑，取消不改动集合。
export function blankRule(text = ''): HighlightRule {
  return { text, description: '', enabled: true, sensitive: false, regex: false,
    foreground: '#000000', background: '#ffff66', terminalBackground: false,
    bold: false, italic: false, underline: false, strike: false }
}

// 示例集仅供选择，未选中时不处理终端输出。
export function sampleSets(): HighlightSet[] {
  return [{ id: 'sample', name: 'New Highlight Set (Sample)', rules: [
    { ...blankRule('ERROR'), description: '错误', bold: true, foreground: '#ffffff', background: '#d13438' },
    { ...blankRule('WARN'), description: '警告', italic: true, background: '#ff9300' },
    { ...blankRule('\\b(?:\\d{1,3}\\.){3}\\d{1,3}\\b'), description: 'IP 地址', regex: true, underline: true, background: '#8fcaff' },
  ] }]
}

// 普通关键词按字面量匹配。正则只在工作线程执行，编辑时仅检查语法。
function expression(rule: HighlightRule) {
  const pattern = rule.regex ? rule.text : rule.text.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&')
  return new RegExp(pattern, rule.sensitive ? 'gu' : 'giu')
}
const invalidText = /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/
const fields = blankRule()
// 设置加载、保存与关键字弹窗共用白名单和边界校验。
export function ruleError(rule: HighlightRule) {
  if (!rule || typeof rule !== 'object' || Object.keys(rule).length !== Object.keys(fields).length) return '突出显示规则无效'
  for (const key of Object.keys(fields) as (keyof HighlightRule)[]) {
    if (typeof fields[key] !== typeof rule[key]) return '突出显示规则字段无效'
  }
  if (!rule.text || rule.text.length > 256 || invalidText.test(rule.text)) return '请填写 1～256 个字符的关键字'
  if (rule.description.length > 512 || invalidText.test(rule.description.replace(/[\r\n]/g, ''))) return '说明限 512 字'
  if (![rule.foreground, rule.background].every(/* 限定纯色 */ c => colorPattern.test(c))) return '突出显示颜色无效'
  try { expression(rule) } catch { return '正则表达式语法无效' }
  return ''
}

// 集合使用稳定 ID，改名、调整顺序都不改变会话引用。
export function setsError(value: unknown) {
  if (!Array.isArray(value) || value.length > 64) return '突出显示集最多 64 组'
  const ids = new Set<string>(), names = new Set<string>()
  for (const group of value as HighlightSet[]) {
    if (!group || typeof group.id !== 'string' || !idPattern.test(group.id) || ids.has(group.id)
      || Object.keys(group).length !== 3 || !Array.isArray(group.rules) || group.rules.length > 64)
      return '突出显示集无效，每组最多 64 条规则'
    if (typeof group.name !== 'string' || !group.name || group.name !== group.name.trim() ||
      group.name.length > 64 || invalidText.test(group.name) || names.has(group.name)) return '集名称须唯一，长度为 1～64 个字符'
    names.add(group.name)
    ids.add(group.id)
    for (const rule of group.rules) {
      const error = ruleError(rule)
      if (error) return error
    }
  }
  return ''
}

// 预览与终端共用同一组字形属性。
export function textStyle(rule: HighlightRule) {
  return {
    fontWeight: rule.bold ? 'bold' : undefined,
    fontStyle: rule.italic ? 'italic' : undefined,
    textDecorationLine: [rule.underline && 'underline', rule.strike && 'line-through'].filter(Boolean).join(' ') || undefined,
  }
}

// 上排规则优先，忽略零宽和重叠匹配；限制每次视口刷新创建的装饰数量。
export function matchLines(lines: string[], rules: HighlightRule[]): Hit[][] {
  const patterns = rules.map(/* 每次视口更新只编译一次 */ r => r.enabled ? expression(r) : null)
  let left = 1000
  return lines.map(/* 只在单行内匹配 */ line => {
    const hits: Hit[] = []
    const used = new Uint8Array(line.length)
    for (const [rule, pattern] of patterns.entries()) {
      if (!pattern || !left) continue
      for (const match of line.matchAll(pattern)) {
        const start = match.index!, end = start + match[0].length
        if (start === end || used.subarray(start, end).includes(1)) continue
        used.fill(1, start, end)
        hits.push({ start, end, rule })
        if (!--left) break
      }
    }
    return hits.sort(/* 按显示顺序装饰 */ (a, b) => a.start - b.start)
  })
}
