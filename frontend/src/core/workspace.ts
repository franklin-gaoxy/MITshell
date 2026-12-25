import { defineStore } from 'pinia'

// 会话 ID 是运行期的稳定标识：按创建顺序递增，关闭后不复用，发送目标一律按 ID 定位。
export type Id = string
export interface Session { id: Id; name: string }
export type Direction = 'right' | 'down'

let counter = 0
export const newId = (): Id => `s-${++counter}`

const letter = (n: number) => (n < 26 ? String.fromCharCode(65 + n) : String(n + 1))
const MIN_WEIGHT = 0.2 // 任一窗格至少占相邻两格合计的 20%

export const useWorkspace = defineStore('workspace', {
  state: () => ({
    sessions: [{ id: 'demo-a', name: '终端 A' }, { id: 'demo-b', name: '终端 B' }] as Session[],
    active: 'demo-a' as Id,
    // 当前同屏的窗格（会话 ID）及其宽度或高度比例；只显示一个时为单窗。
    panes: ['demo-a', 'demo-b'] as Id[],
    weights: [1, 1] as number[],
    dir: 'right' as Direction,
    fullscreen: false,
    drafts: { 'demo-a': '', 'demo-b': '' } as Record<Id, string>,
    created: 2, // 已创建的标签总数，用于命名
  }),
  getters: {
    name: state => (id: Id) => state.sessions.find(s => s.id === id)?.name ?? '',
  },
  actions: {
    // 点击已在窗格中的标签只切换焦点；点击其他标签则单窗显示它。
    focus(id: Id) {
      if (!this.sessions.some(s => s.id === id)) return
      if (!this.panes.includes(id)) { this.panes = [id]; this.weights = [1] }
      this.active = id
    },
    visible(id: Id) { return this.panes.includes(id) },
    // 拆分：把指定会话（缺省为第一个不在窗格里的标签）加入当前窗格，最多四格。
    split(dir?: Direction, id?: Id) {
      if (this.panes.length >= 4) return false
      const target = id ?? this.sessions.map(s => s.id).find(x => !this.panes.includes(x))
      if (!target || this.panes.includes(target)) return false
      this.panes.push(target)
      this.weights.push(1)
      this.dir = dir ?? this.dir
      return true
    },
    // 已并排时允许切换方向，无需先合并、再拆分。
    canArrange(dir: Direction) {
      return (this.panes.length > 1 && dir !== this.dir)
        || (this.panes.length < 4 && this.sessions.length > this.panes.length)
    },
    arrange(dir: Direction) {
      if (this.panes.length > 1 && dir !== this.dir) this.dir = dir
      else this.split(dir)
    },
    // 取消拆分：只保留当前窗格。
    merge() { this.panes = [this.active]; this.weights = [1] },
    toggleSplit() { if (this.panes.length > 1) this.merge(); else this.split() },
    // 拖动第 i 条分隔条：把比例从右侧（或下侧）窗格移给左侧（或上侧）窗格。
    resize(i: number, delta: number) {
      if (i < 0 || i + 1 >= this.weights.length) return // 没有这条分隔条
      const total = this.weights[i] + this.weights[i + 1]
      this.weights[i] = Math.min(total - MIN_WEIGHT, Math.max(MIN_WEIGHT, this.weights[i] + delta))
      this.weights[i + 1] = total - this.weights[i]
    },
    // 新标签插在指定标签（缺省为当前标签）之后并激活，单窗显示。
    open(name?: string, after?: Id): Id {
      const id = newId()
      this.sessions.splice(this.indexOf(after ?? this.active) + 1, 0, { id, name: name ?? `终端 ${letter(this.created)}` })
      this.created++
      this.drafts[id] = ''
      this.panes = [id]
      this.weights = [1]
      this.active = id
      return id
    },
    // 复制标签：在其后新建一个同名副本并激活，草稿不复制。
    duplicate(id?: Id): Id {
      const source = id ?? this.active
      return this.open(this.name(source) + ' 副本', source)
    },
    // 至少保留一个标签；关闭当前标签后转到相邻标签。
    close(id?: Id) {
      const target = id ?? this.active
      const i = this.indexOf(target)
      if (i < 0 || this.sessions.length <= 1) return false
      this.sessions.splice(i, 1)
      delete this.drafts[target]
      const p = this.panes.indexOf(target)
      if (p >= 0) { this.panes.splice(p, 1); this.weights.splice(p, 1) }
      if (this.active === target) this.active = (this.sessions[i] ?? this.sessions[i - 1]).id
      if (!this.panes.includes(this.active)) { this.panes = [this.active]; this.weights = [1] }
      return true
    },
    indexOf(id: Id) { return this.sessions.findIndex(s => s.id === id) },
  },
})
