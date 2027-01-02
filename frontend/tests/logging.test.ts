import { createPinia, setActivePinia } from 'pinia'
import { expect, it } from 'vitest'
import { logDefaults, logError, logPreview, sessionLogDefaults, sessionLogError } from '../src/core/logging'
import { memoryPreferences } from './fixtures'
import { usePreferences } from '../src/core/settings'
import { createDispatcher, type Intent } from '../src/core/send'

it('默认不开启日志，拒绝非法路径、自动开启或越界选项，保存及重置不影响会话', async () => {
  setActivePinia(createPinia())
  const prefs = usePreferences(), port = memoryPreferences()
  expect(prefs.saved.logging).toBeUndefined()
  const logging = logDefaults()
  expect(logging.days).toBe(0)
  for (const patch of [{ folder: '..' }, { prefix: 'a/b' }, { days: -1 }, { sizeMiB: 0 }, { enabled: true }])
    expect(logError({ ...logging, ...patch })).toBeTruthy()
  await prefs.update(port, { logging, profiles: [] })
  await prefs.load(port)
  expect(prefs.saved.logging).toEqual(logging)
  prefs.open()
  prefs.reset()
  await prefs.save(port)
  expect(prefs.saved).toEqual({ profiles: [] })
})

it('单会话阻塞时限制排队条数与字节，其他会话仍可中断并可恢复发送', async () => {
  let release!: () => void
  const gate = new Promise<void>(done => { release = done })
  const dispatch = createDispatcher({ async send({ sessionId }) {
    if (sessionId === 'slow') await gate
    return { sessionId, output: '' }
  } }, async () => true)
  const request: Intent = { source: 'terminal', text: 'x', targets: ['slow'] }
  const pending = Array.from({ length: 256 }, () => dispatch(request))
  expect((await dispatch(request))[0].result.status).toBe('rejected')
  expect((await dispatch({ ...request, text: '\x03', targets: ['fast'] }))[0].result.status).toBe('fulfilled')
  release()
  await Promise.all(pending)
  expect((await dispatch({ ...request, text: '中'.repeat(350000) }))[0].result.status).toBe('rejected')
  expect((await dispatch(request))[0].result.status).toBe('fulfilled')
})

it('会话日志模板限制路径和类型，预览区分文件名和行首时间', () => {
  const settings = sessionLogDefaults()
  expect(settings.autoStart).toBe(false)
  expect(sessionLogError(settings)).toBe('')
  for (const patch of [{ directory: '..' }, { filename: 'a/b.log' }, { filename: 'a.exe' }, { filename: 'NUL.log' },
    { autoStart: 'true' }, { timeFormat: '%q' }, { timeFormat: '' }, { sizeMiB: -1 }])
    expect(sessionLogError({ ...settings, ...patch })).toBeTruthy()
  const now = new Date(2027, 0, 2, 3, 4, 5, 6)
  const profile = { name: 'db/a:b', user: 'demo', host: 'host.example' }
  expect(logPreview(settings.filename, profile, true, now)).toBe('db_a_b_2027-01-02_03-04-05.log')
  expect(logPreview('[%a.%N #%l] %% %u@%{h}', profile, false, now)).toBe('[2027/1/2 03:04:05.006 #1] % demo@host')
})
