import type { LogOptions } from './logging'
import type { Display } from './display'
import { endpoint, type Profile } from './ssh'
import { usePreferences } from './settings'
import { defineStore } from 'pinia'

// 会话 ID 是运行期的稳定标识：由 SSH 后端签发，关闭后不复用，发送目标一律按 ID 定位。
export type Id = string
export interface Session { id: Id; name: string; pane: number; profile: Profile; connected: boolean; display?: Display; log?: { path: string; options: LogOptions } }
export type Direction = 'right' | 'down'

const MIN_WEIGHT = 0.2 // 任一窗格至少占相邻两格合计的 20%

export const useWorkspace = defineStore('workspace', {
  state: () => ({
    sessions: [] as Session[],
    active: '' as Id,
    panes: [] as Id[],
    weights: [] as number[],
    dir: 'right' as Direction,
    fullscreen: false,
    finding: '' as Id,
    sharedText: '',
    drafts: {} as Record<Id, string>,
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
    session: state => (id: Id) => state.sessions.find(s => s.id === id),
    address: state => (id: Id) => {
      const p = state.sessions.find(s => s.id === id)?.profile
      return p ? endpoint(p) + ' #' + id.slice(4, 12) : ''
    },
    connection: state => (id: Id) => {
      const s = state.sessions.find(s => s.id === id)
      return s?.profile ? (s.connected ? 'SSH 已连接' : 'SSH 已断开') : '未连接'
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
      this.panes = this.active ? [this.active] : []
      this.weights = this.active ? [1] : []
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
    attach(id: Id, profile: Profile, anchor: Id, reconnect: boolean) {
      const source = this.session(anchor)
      if (!id.startsWith('ssh-') || id.length <= 4 || this.session(id)) return false
      if (!source && (anchor || reconnect || this.sessions.length)) return false
      if (reconnect && source?.connected) return false
      const pane = source?.pane ?? 0
      if (!source) this.weights = [1]
      const entry = { id, pane, name: profile.name, profile: { ...profile }, connected: true,
        display: { ...(reconnect ? source?.display : profile.display) } }
      this.sessions.splice(this.indexOf(anchor) + (reconnect ? 0 : 1), reconnect ? 1 : 0, entry)
      this.drafts[id] = reconnect ? this.drafts[anchor] : ''
      if (reconnect) delete this.drafts[anchor]
      this.focus(id)
      return true
    },
    // 优先补位本组相邻标签。仅在组清空时移除对应分隔条和权重。
    close(target?: Id) {
      const id = target ?? this.active
      const i = this.indexOf(id)
      if (i < 0) return false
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
      if (this.active === id) this.active = this.panes[pane] ?? this.panes[pane - 1] ?? ''
      return true
    },
    // 全局顺序用于显示与插入，不用作发送目标。
    indexOf(id: Id) { return this.sessions.findIndex(s => s.id === id) },
  },
})
