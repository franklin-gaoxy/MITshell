import { describe, it, expect, vi } from 'vitest'
import fixture from '../../contracts/input.v1.json'
import { createDispatcher, type Input } from '../src/core/send'
import { preview } from '../src/adapters/host'

function harness(yes = true) {
  const send = vi.fn(preview.send)
  const confirm = vi.fn(async () => yes)
  return { send, confirm, dispatch: createDispatcher({ send }, confirm) }
}
describe('发送协议', () => {
  it('Go / Web 共用 UTF-8 回显样例', async () => {
    const h = harness()
    const [r] = await h.dispatch({ targets:['demo-b'], source:'composer', text:'echo 你好', execute:true })
    expect(h.send).toHaveBeenCalledWith(fixture.request)
    expect(r.result).toEqual({ status:'fulfilled', value:fixture.response })
  })
  it('Ctrl+C 与方向键逐字透传，不追加换行', async () => {
    const h = harness()
    const text = '\x03\x1b[A'
    await h.dispatch({ targets:['demo-a'], source:'terminal', text })
    expect(h.send.mock.calls[0][0].text).toBe(text)
    expect(h.confirm).not.toHaveBeenCalled()
  })
  it('多行粘贴取消后零发送', async () => {
    const h = harness(false)
    await h.dispatch({ targets:['demo-b'], source:'paste', text:'a\nb' })
    expect(h.confirm).toHaveBeenCalledOnce()
    // 确认回调拿到原始文本用于预览，目标列表与多行标记不变
    expect(h.confirm).toHaveBeenCalledWith(['demo-b'], true, 'a\nb', false)
    expect(h.send).not.toHaveBeenCalled()
  })
  it('禁止原始键入群发', async () => {
    const h = harness()
    await expect(h.dispatch({targets:['a','b'],source:'terminal',text:'a'})).rejects.toThrow()
    expect(h.send).not.toHaveBeenCalled()
  })
  it('确认期间切换目标仍按原列表发出且去重', async () => {
    const h = harness()
    const targets = ['demo-b','demo-b','demo-a']
    const work = h.dispatch({ targets, source:'quick', text:'pwd\r', execute:true })
    targets.splice(0,3,'other')
    await work
    expect(h.confirm).toHaveBeenCalledOnce()
    expect(h.send.mock.calls.map(([x])=>[x.sessionId,x.text])).toEqual([['demo-b','pwd\r'],['demo-a','pwd\r']])
  })
  it('群发部分失败逐项返回，绝不自动重发', async () => {
    const h = harness()
    // 会话 ID 按格式校验，含空格的 ID 会被传输层拒绝
    const replies = await h.dispatch({targets:['demo-a','bad id'],source:'history',text:'ls'})
    expect(replies.map(r=>r.result.status)).toEqual(['fulfilled','rejected'])
    expect(h.send).toHaveBeenCalledTimes(2)
  })
  it('同会话按序，不阻塞其他会话，失败后队列恢复', async () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const seen: string[] = []
    const send = async (x: Input) => {
      seen.push(x.text)
      if (x.text==='1') { await gate; throw Error() }
      return preview.send(x)
    }
    const dispatch = createDispatcher({send},async()=>true)
    const write = (id:string,text:string)=>dispatch({source:'terminal',targets:[id],text})
    const a = write('demo-a','1')
    const b = write('demo-a','2')
    await write('demo-b','3')
    expect(seen).toEqual(['1','3'])
    release()
    await Promise.all([a,b])
    expect(seen).toEqual(['1','3','2'])
  })
  it('拒绝回执串台', async () => {
    const dispatch = createDispatcher({send:async()=>fixture.response},async()=>true)
    const [r] = await dispatch({source:'terminal',targets:['demo-a'],text:'x'})
    expect(r.result.status).toBe('rejected')
  })
})
