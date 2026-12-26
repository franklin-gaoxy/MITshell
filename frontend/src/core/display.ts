import type { IBufferLine } from '@xterm/xterm'

export const encodings = ['UTF-8', 'GBK', 'GB18030', 'Big5', 'Shift_JIS'] as const
export type Charset = typeof encodings[number]
export const fonts = ['Consolas', 'Cascadia Mono', 'Courier New', 'Lucida Console'] as const

export type FontName = typeof fonts[number]
export const terminalThemes = { white: '纯白', night: '夜间', paper: '纸面' } as const
export type TerminalTheme = keyof typeof terminalThemes
export const validTheme = (v: unknown): v is TerminalTheme => typeof v === 'string' && Object.hasOwn(terminalThemes, v)
export const validFont = (v: unknown): v is FontName => fonts.some(font => font === v)
export const validSize = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 8 && v <= 48
export const validLineHeight = (v: unknown): v is number =>
  typeof v === 'number' && v >= 1 && v <= 3 && Math.round(v * 100) / 100 === v

export interface Display {
  theme?: TerminalTheme
  font?: FontName
  lineHeight?: number
  size?: number
  keywords?: string
}

export function displayError(value: unknown): string {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(k => !['theme', 'font', 'size', 'lineHeight', 'keywords'].includes(k))) return '终端显示配置无效'
  const d = value as Display
  if (d.theme !== undefined && !validTheme(d.theme)) return '配色方案无效'
  if (d.font !== undefined && !validFont(d.font)) return '终端字体无效'
  if (d.lineHeight !== undefined && !validLineHeight(d.lineHeight)) return '行间距应为 1～3 倍，最多两位小数'
  if (d.size !== undefined && !validSize(d.size)) return '字号需为 8～48 的整数'
  if (d.keywords !== undefined && (typeof d.keywords !== 'string' || d.keywords.length > 256 || /[\x00-\x1f]/.test(d.keywords)))
    return '高亮关键词最多 256 个字符，不支持控制字符'
  return ''
}

export function resolveDisplay(d: Display | undefined, global: {
  theme: TerminalTheme; fontFamily: FontName; fontSize: number; lineHeight: number
}) {
  return {
    theme: d?.theme ?? global.theme,
    fontFamily: '"' + (d?.font ?? global.fontFamily) + '", "Microsoft YaHei", monospace',
    fontSize: validSize(d?.size) ? d.size : global.fontSize,
    lineHeight: validLineHeight(d?.lineHeight) ? d.lineHeight : global.lineHeight,
    keywords: [...new Set((d?.keywords ?? '').split(/[,，]/).map(s => s.trim()).filter(Boolean))],
  }
}

// UTF-16 offsets differ from terminal columns for wide and combined glyphs.
export function spans(line: Pick<IBufferLine, 'length' | 'getCell'>, words: string[]) {
  const columns: number[] = []
  let text = ''
  for (let col = 0; col < line.length; col++) {
    const cell = line.getCell(col)
    if (!cell?.getWidth()) continue
    const chars = cell.getChars() || ' '
    for (let i = 0; i < chars.length; i++) columns.push(col)
    text += chars
  }
  columns.push(line.length)
  const matches: { x: number; width: number }[] = []
  for (const word of words) {
    if (!word) continue
    for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + word.length)) {
      let end = i + word.length
      while (end < text.length && columns[end] === columns[end - 1]) end++
      matches.push({ x: columns[i], width: columns[end] - columns[i] })
    }
  }
  return matches
}
