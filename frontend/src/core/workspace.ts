import { usePreferences } from './settings'
import { defineStore } from 'pinia'

// 会话 ID 是运行期的稳定标识：按创建顺序递增，关闭后不复用，发送目标一律按 ID 定位。
export type Id = string
export interface Session { id: Id; name: string; pane: number }
export type Direction = 'right' | 'down'

let counter = 0
export const newId = (): Id => `s-${++counter}`

const letter = (n: number) => (n < 26 ? String.fromCharCode(65 + n) : String(n + 1))
const MIN_WEIGHT = 0.2 // 任一窗格至少占相邻两格合计的 20%

export const useWorkspace = defineStore('workspace', {
  state: () => ({
    sessions: [{ id: 'demo-a', name: '终端 A', pane: 0 }, { id: 'demo-b', name: '终端 B', pane: 1 }] as Session[],
    active: 'demo-a' as Id,
    // 当前同屏的窗格（会话 ID）及其宽度或高度比例；只显示一个时为单窗。
    panes: ['demo-a', 'demo-b'] as Id[],
    weights: [1, 1] as number[],
    dir: 'right' as Direction,
    fullscreen: false,
    sharedText: '',
    drafts: { 'demo-a': '', 'demo-b': '' } as Record<Id, string>,
    created: 2, // 已创建的标签总数，用于命名
  }),
  getters: {
    // 共享只影响撰写文档，活动终端和输入路由不改变。
    draftText(state): string {
      return usePreferences().sharedDraft ? state.sharedText : state.drafts[state.active] ?? ''
    },
    // 编号只用于呈现，组内保持全局创建/插入顺序。
    groups(state): Session[][] {
      const groups: Session[][] = Array.from({ length: state.panes.length }, /* 为每个窗格单建标签列表 */ () => [])
      for (const session of state.sessions) groups[session.pane].push(session)
      return groups
    },
    name: state => (id: Id) => state.sessions.find(s => s.id === id)?.name ?? '',
  },
  actions: {
    // 标签切换只替换本格的可见 ID，其余窗格、比例及终端实例保持不变。
    focus(id: Id) {
      const session = this.sessions[this.indexOf(id)]
      if (!session) return
      this.panes[session.pane] = id
      this.active = id
    },
    // 判断本会话是否占据可见终端。
    visible(id: Id) { return this.panes.includes(id) },
    // 拆分：把指定会话（缺省为第一个不在窗格里的标签）加入当前窗格，最多四格。
    split(dir?: Direction, id?: Id) {
      if (this.panes.length >= 4) return false
      const target = id ?? this.sessions.map(s => s.id).find(x => !this.panes.includes(x))
      if (!target || this.panes.includes(target) || this.indexOf(target) < 0) return false
      this.sessions[this.indexOf(target)].pane = this.panes.length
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
    // 换向保留所有分组，同向增加窗格。
    arrange(dir: Direction) {
      if (this.panes.length > 1 && dir !== this.dir) this.dir = dir
      else this.split(dir)
    },
    // 取消拆分：只保留当前窗格。
    merge() {
      for (const session of this.sessions) session.pane = 0
      this.panes = [this.active]
      this.weights = [1]
    },
    // 快捷键在单窗与多窗之间切换。
    toggleSplit() { if (this.panes.length > 1) this.merge(); else this.split() },
    // 拖动第 i 条分隔条：把比例从右侧（或下侧）窗格移给左侧（或上侧）窗格。
    resize(i: number, delta: number) {
      if (i < 0 || i + 1 >= this.weights.length) return // 没有这条分隔条
      const total = this.weights[i] + this.weights[i + 1]
      this.weights[i] = Math.min(total - MIN_WEIGHT, Math.max(MIN_WEIGHT, this.weights[i] + delta))
      this.weights[i + 1] = total - this.weights[i]
    },
    // 带锚点时在指定分屏内插入，无锚点保留原来的单窗新建入口。
    open(name?: string, after?: Id): Id {
      const id = newId()
      const source = this.sessions[this.indexOf(after ?? this.active)] ?? this.sessions[this.indexOf(this.active)]
      this.sessions.splice(this.indexOf(source.id) + 1, 0, { id, pane: source.pane, name: name ?? `终端 ${letter(this.created)}` })
      this.created++
      this.drafts[id] = ''
      this.focus(id)
      if (!after) this.merge()
      return id
    },
    // 复制标签：在其后新建一个同名副本并激活，草稿不复制。
    duplicate(id?: Id): Id {
      const source = id ?? this.active
      return this.open(this.name(source) + ' 副本', source)
    },
    // 优先补位本组相邻标签。仅在组清空时移除对应分隔条和权重。
    close(target?: Id) {
      const id = target ?? this.active
      const i = this.indexOf(id)
      if (i < 0 || this.sessions.length <= 1) return false
      const { pane } = this.sessions[i]
      const group = this.groups[pane]
      const pos = group.findIndex(/* 定位同组邻居 */ s => s.id === id)
      const neighbor = group[pos + 1] ?? group[pos - 1]
      this.sessions.splice(i, 1)
      delete this.drafts[id]
      if (this.panes[pane] !== id) return true
      if (neighbor) this.panes[pane] = neighbor.id
      else {
        this.panes.splice(pane, 1)
        this.weights.splice(pane, 1)
        for (const s of this.sessions) if (s.pane > pane) s.pane--
      }
      if (this.active === id) this.active = this.panes[pane] ?? this.panes[pane - 1]
      return true
    },
    // 全局顺序用于显示与插入，不用作发送目标。
    indexOf(id: Id) { return this.sessions.findIndex(s => s.id === id) },
  },
})
