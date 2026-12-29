export const colorLabels = {
  face: '窗口底色', paper: '输入和列表', text: '正文', muted: '辅助文字',
  line: '分隔线', edge: '边框', accent: '强调色', hover: '悬停',
  selected: '选中项', 'tab-active': '活动标签', 'tab-passive': '非活动标签', warn: '提示文字',
}
export type ColorKey = keyof typeof colorLabels
type Palette = Record<ColorKey, string>
export type Base = 'light' | 'dark'
export type StyleId = 'default' | Base | 'xshell' | 'custom'
export interface CustomStyle {
  version: 1
  name: string
  base: Base
  colors: Partial<Palette>
}

const palettes: Record<Base, Palette> = {
  light: {
    face: '#f5f8fc', paper: '#ffffff', text: '#162638', muted: '#51657c',
    line: '#d8e2ee', edge: '#9dafc3', accent: '#005fb8', hover: '#e6f1ff',
    selected: '#cfe5ff', 'tab-active': '#176bc0', 'tab-passive': '#d7e3f1', warn: '#ad351b',
  },
  dark: {
    face: '#24272e', paper: '#181b20', text: '#edf0f6', muted: '#b1bbca',
    line: '#3b424e', edge: '#626d7f', accent: '#82baff', hover: '#343f50',
    selected: '#274d73', 'tab-active': '#265f9c', 'tab-passive': '#414b5b', warn: '#ffad91',
  },
}
// 对照 Xshell 8 主窗口取近似色：菜单栏、工具栏、地址栏和列表为白底黑字，标签栏、状态栏等
// 其余区域浅灰，非活动标签白色，活动标签为蓝底白字。以浅色为基础，未覆盖的颜色沿用浅色风格。
export const xshellStyle: CustomStyle = {
  version: 1, name: 'Xshell', base: 'light',
  colors: {
    face: '#f0f0f0', paper: '#ffffff', text: '#000000', muted: '#666666',
    line: '#d0d0d0', edge: '#a0a0a0', accent: '#1573c8', hover: '#e5f1fb',
    selected: '#cce4f7', 'tab-active': '#1573c8', 'tab-passive': '#ffffff', warn: '#c42b1c',
  },
}
export function styleId(value: unknown): value is StyleId {
  return value === 'default' || value === 'light' || value === 'dark' || value === 'xshell' || value === 'custom'
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function luminance(color: string) {
  const [r, g, b] = [1, 3, 5].map(i => {
    const v = parseInt(color.slice(i, i + 2), 16) / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: string, b: string) {
  const x = luminance(a), y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}
function hex(value: unknown): value is string {
  return typeof value === 'string' && /^#[\da-f]{6}$/i.test(value)
}
export function palette(style: CustomStyle): Palette {
  const result = { ...palettes[style.base] }
  for (const key of Object.keys(colorLabels) as ColorKey[]) {
    const color = style.colors[key]
    if (hex(color)) result[key] = color
  }
  return result
}
export function styleError(value: unknown): string {
  if (!record(value) || value.version !== 1) return '需要 version 为 1 的 MITshell 风格文件'
  if (Object.keys(value).some(k => !['version', 'name', 'base', 'colors'].includes(k))) return '风格文件包含不支持的字段'
  if (typeof value.name !== 'string' || !value.name.trim() || value.name !== value.name.trim() ||
    value.name.length > 32 || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value.name)) return '请填写 1～32 字的风格名称'
  if (value.base !== 'light' && value.base !== 'dark') return '基础风格应为 light 或 dark'
  if (!record(value.colors)) return '缺少 colors 配色对象'
  for (const [key, color] of Object.entries(value.colors)) {
    if (!Object.hasOwn(colorLabels, key)) return '不支持的配色项，请核对模板中的字段名'
    if (!hex(color)) return colorLabels[key as ColorKey] + '请使用 #RRGGBB 格式'
  }
  const colors = { ...palettes[value.base], ...value.colors }
  for (const key of ['face', 'paper', 'hover', 'selected', 'tab-passive'] as const) {
    if (contrast(colors.text, colors[key]) < 3) return '正文与“' + colorLabels[key] + '”对比度过低，请调整颜色'
  }
  return ''
}

export async function readStyle(file: File): Promise<CustomStyle> {
  if (file.size > 16 * 1024) throw new Error('风格文件不能超过 16 KB')
  const text = await file.text()
  let value: unknown
  try { value = JSON.parse(text) }
  catch { throw new Error('文件内容无效，请选择 UTF-8 编码的 JSON 文件') }
  const error = styleError(value)
  if (error) throw new Error(error)
  return value as CustomStyle
}

// 默认风格不覆盖任何 CSS 变量。外部文件只能给已声明的颜色赋值。
export function styleVars(style?: CustomStyle): Record<string, string> {
  if (!style) return {}
  const colors = palette(style)
  const foreground = (bg: string) => luminance(bg) > 0.179 ? '#101318' : '#ffffff'
  const vars: Record<string, string> = {
    'color-scheme': style.base, '--on-tab': foreground(colors['tab-active']),
    '--on-accent': foreground(colors.accent), '--on-muted': foreground(colors.muted),
  }
  for (const key of Object.keys(colorLabels) as ColorKey[]) vars['--' + key] = colors[key]
  return vars
}
export function preset(base: Base): CustomStyle {
  return { version: 1, name: '我的风格', base, colors: {} }
}

// 不改动快速命令保存的原色。
export function commandColor(color: string, style?: CustomStyle) {
  if (!style) return color
  const p = palette(style)
  return [p.face, p.paper, p.selected, p.hover].some(bg => contrast(color, bg) < 3) ? p.text : color
}
