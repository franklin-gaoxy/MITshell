import { colorPattern, idPattern } from './highlights'
import type { IBufferLine } from '@xterm/xterm'

export const encodings = ['UTF-8', 'GBK', 'GB18030', 'Big5', 'Shift_JIS'] as const
export type Charset = typeof encodings[number]
export const fonts = ['Consolas', 'Cascadia Mono', 'Courier New', 'Lucida Console'] as const

export type FontName = typeof fonts[number]
export const terminalThemes = { xterm: 'XTerm', white: '纯白', night: '夜间', paper: '纸面', xshell: 'Xshell' } as const
export type TerminalTheme = keyof typeof terminalThemes
export const validTheme = (v: unknown): v is TerminalTheme => typeof v === 'string' && Object.hasOwn(terminalThemes, v)
export const validFont = (v: unknown): v is FontName => fonts.some(font => font === v)
export const validSize = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 8 && v <= 48
export const validLineHeight = (v: unknown): v is number =>
  typeof v === 'number' && v >= 1 && v <= 3 && Math.round(v * 100) / 100 === v

export const cursorStyles = { block: '块', bar: '竖线', underline: '下划线' } as const
export const colorKeys = ['foreground', 'background', 'selectionBackground', 'cursor', 'cursorAccent'] as const
export interface Display {
  foreground?: string
  background?: string
  selectionBackground?: string
  cursor?: string
  cursorAccent?: string
  cursorStyle?: keyof typeof cursorStyles
  cursorBlink?: boolean
  blinkMs?: number
  highlightId?: string
  theme?: TerminalTheme
  font?: FontName
  lineHeight?: number
  size?: number
  keywords?: string
}

export function displayError(value: unknown): string {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(k => !['theme', 'font', 'size', 'lineHeight', 'keywords', ...colorKeys, 'cursorStyle', 'cursorBlink', 'blinkMs', 'highlightId'].includes(k))) return '终端显示配置无效'
  const d = value as Display
  for (const key of colorKeys) {
    const color = d[key]
    if (color !== undefined && (typeof color !== 'string' || !colorPattern.test(color))) return '外观颜色无效'
  }
  if (d.cursorStyle !== undefined && (typeof d.cursorStyle !== 'string' || !Object.hasOwn(cursorStyles, d.cursorStyle))) return '光标外观无效'
  if (d.cursorBlink !== undefined && typeof d.cursorBlink !== 'boolean') return '光标闪烁开关无效'
  if (d.blinkMs !== undefined && (!Number.isInteger(d.blinkMs) || d.blinkMs < 100 || d.blinkMs > 5000)) return '光标间隔须为 100～5000 毫秒的整数'
  if (d.highlightId !== undefined && (typeof d.highlightId !== 'string' || !idPattern.test(d.highlightId))) return '突出显示集标识无效'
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
    cursorStyle: d?.cursorStyle ?? 'block',
    cursorBlink: d?.cursorBlink ?? true,
    blinkMs: d?.blinkMs ?? 500,
    theme: d?.theme ?? global.theme,
    fontFamily: '"' + (d?.font ?? global.fontFamily) + '", "Microsoft YaHei", monospace',
    fontSize: validSize(d?.size) ? d.size : global.fontSize,
    lineHeight: validLineHeight(d?.lineHeight) ? d.lineHeight : global.lineHeight,
    keywords: [...new Set((d?.keywords ?? '').split(/[,，]/).map(s => s.trim()).filter(Boolean))],
  }
}

// 仅覆盖用户编辑过的颜色，保留方案的 ANSI 色和光标默认值。
export function palette(base: Record<string, string>, d?: Display) {
  const result = { ...base }
  for (const key of colorKeys) if (d?.[key]) result[key] = d[key]!
  return result
}

// 将宽字符、组合字符的 UTF-16 下标映射到终端列。
export function lineCells(line: Pick<IBufferLine, 'length' | 'getCell'>) {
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
  return { text, columns }
}

// 匹配结束点位于同一组合字符内部时，将装饰补齐至下一列。
export function cellRange(columns: number[], start: number, end: number) {
  while (end < columns.length - 1 && columns[end] === columns[end - 1]) end++
  return { x: columns[start], width: columns[end] - columns[start] }
}

export function spans(line: Pick<IBufferLine, 'length' | 'getCell'>, words: string[]) {
  const { text, columns } = lineCells(line)
  const matches: { x: number; width: number }[] = []
  for (const word of words) {
    if (!word) continue
    for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + word.length)) {
      matches.push(cellRange(columns, i, i + word.length))
    }
  }
  return matches
}
