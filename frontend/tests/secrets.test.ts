import { beforeEach, expect, it, vi, type Mock } from "vitest"
import { createPinia, setActivePinia } from 'pinia'
import { useWorkspace } from '../src/core/workspace'
import type { createHost } from '../src/adapters/host'
import type { Terminal } from '@xterm/xterm'
import { endpoint } from '../src/core/ssh'
import { createIdleSender } from '../src/core/keepAlive'
import { useSSH } from '../src/composables/useSSH'
import { credentialKey, normalizeSecret, rejected, rejectedMessage, rejectedKeyMessage, secretError } from '../src/core/secrets'

// @vitest-environment happy-dom

const p = { name: '开发', group: '测试', host: 't.invalid', port: 22, user: 'u' }
const secret = { method: 'password' as const, password: 'pw', keyFile: '' }
let calls: { connect: Mock<(r: never) => Promise<{ id: string; fingerprint: string }>> }
let host: ReturnType<typeof createHost>

function setup(fail?: string, fingerprint = '') {
  calls = {
    connect: vi.fn(async () => {
      if (fail) throw new Error(fail)
      return { id: 'ssh-new', fingerprint }
    }),
  }
  const saved = new Map<string, unknown>()
  host = {
    ssh: { ConnectSSH: calls.connect, ReadSSH: vi.fn(), CloseSSH: vi.fn(), ResizeSSH: vi.fn() },
    secrets: {
      LoadSecret: vi.fn(async (key: string) => ({ value: saved.get(key) ?? { method: 'password', password: '', keyFile: '' }, found: saved.has(key) })),
      SaveSecret: vi.fn(async (key: string, value: unknown) => { saved.set(key, value) }),
      DeleteSecret: vi.fn(async (key: string) => { saved.delete(key) }),
    },
  } as unknown as ReturnType<typeof createHost>
  const terms = new Map<string, Terminal>()
  return { ssh: useSSH(host, terms, () => {}, () => {}, createIdleSender(vi.fn(), () => false)), saved, terms }
}

beforeEach(() => { setActivePinia(createPinia()) })

it('凭据按“组/名称”关联，校验方法与字段，识别服务器拒绝', () => {
  expect(credentialKey(p)).toBe('测试/开发')
  expect(secretError(secret)).toBe('')
  expect(secretError({ method: 'key', password: '', keyFile: 'k' })).toBe('')
  // 空密码也可以记住：服务器允许无认证登录时重连不再提示。
  expect(secretError({ method: 'password', password: '', keyFile: '' })).toBe('')
  for (const bad of [{ method: 'other', password: 'pw', keyFile: '' },
    { method: 'password', password: 'pw', keyFile: 'k' }, { method: 'key', password: 'p', keyFile: 'k' }]) expect(secretError(bad)).toBeTruthy()
  expect(rejected('Error: SSH 认证未完成，请检查用户名、密码、密钥和服务器认证方式')).toBe(true)
  expect(rejected('无法加载私钥：open k: no such file')).toBe(true)
  expect(rejected('无法连接，请检查主机和端口')).toBe(false)
})

it('记住密码后双击直接连接，不再要求输入', async () => {
  const { ssh } = setup()
  ssh.open('', p)
  expect(await ssh.autoConnect(p, secret)).toBe('connected')
  expect(calls.connect).toHaveBeenCalledTimes(1)
  expect(calls.connect.mock.calls[0][0]).toMatchObject({ password: 'pw', keyFile: '' })
  expect(ssh.panel).toBeUndefined()
  expect(useWorkspace().session('ssh-new')?.connected).toBe(true)
})

it('服务器拒绝密码时清除凭据并提示重新输入，网络失败保留凭据', async () => {
  const { ssh, saved } = setup('SSH 认证未完成，请检查用户名、密码、密钥和服务器认证方式')
  saved.set(credentialKey(p), secret)
  ssh.open('', p)
  expect(await ssh.autoConnect(p, secret)).toBe('rejected')
  expect(host.secrets.DeleteSecret).toHaveBeenCalledWith('测试/开发')
  expect(ssh.error).toBe(rejectedMessage)

  const network = setup('无法连接，请检查主机和端口')
  network.ssh.open('', p)
  expect(await network.ssh.autoConnect(p, secret)).toBe('failed')
  expect(host.secrets.DeleteSecret).not.toHaveBeenCalled()
  expect(network.ssh.error).toContain('无法连接')
})

it('私钥无法读取时保留路径并提示重新选择；首次连接返回指纹等待核对', async () => {
  const { ssh } = setup('无法加载私钥：权限不足')
  ssh.open('', p)
  expect(await ssh.autoConnect(p, { method: 'key', password: '', keyFile: 'k' })).toBe('rejected')
  expect(ssh.error).toBe(rejectedKeyMessage)
  expect(host.secrets.DeleteSecret).not.toHaveBeenCalled()
  const first = setup('', 'ssh-ed25519 SHA256:abc')
  first.ssh.open('', p)
  expect(await first.ssh.autoConnect(p, secret)).toBe('trust')
  expect(first.ssh.fingerprint).toBe('ssh-ed25519 SHA256:abc')
  expect(first.ssh.busy).toBe(false)
})

it('后端省略空字段时仍识别为记住的空密码', async () => {
  // Go 保存空密码时只返回 { method: 'password' }，不包含 password 与 keyFile。
  expect(secretError({ method: 'password' })).toBe('')
  expect(normalizeSecret({ method: 'key', keyFile: 'k' })).toEqual({ method: 'key', password: '', keyFile: 'k' })
  expect(normalizeSecret({ method: 'other' })).toBeUndefined()
  const { ssh } = setup()
  ssh.open('', p)
  expect(await ssh.autoConnect(p, { method: 'password' })).toBe('connected')
  expect(calls.connect.mock.calls[0][0]).toMatchObject({ password: '', keyFile: '' })
})

it('空密码也能记住，重连不再提示输入', async () => {
  const { ssh, saved } = setup()
  const empty = { method: 'password' as const, password: '', keyFile: '' }
  await ssh.remember(p, empty)
  expect(saved.get('测试/开发')).toEqual(empty)
  ssh.open('', p)
  expect(await ssh.autoConnect(p, empty)).toBe('connected')
  expect(calls.connect.mock.calls[0][0]).toMatchObject({ password: '', keyFile: '' })
})

it('记住与清除成对，改名后凭据随会话迁移', async () => {
  const { ssh, saved } = setup()
  await ssh.remember(p, secret)
  expect(saved.get('测试/开发')).toEqual(secret)
  await ssh.remember(p, { method: 'key', password: '', keyFile: '' })
  expect(saved.get('测试/开发')).toEqual(secret)
  await ssh.renameCredential(p, { ...p, name: '生产' })
  expect(saved.has('测试/开发')).toBe(false)
  expect(saved.get('测试/生产')).toEqual(secret)
  await ssh.forget({ ...p, name: '生产' })
  expect(saved.size).toBe(0)
  await ssh.forget(p)
})

it('自动连接时关闭对话框，连接提示写在终端里，连上后原位替换占位标签', async () => {
  const { ssh, terms } = setup()
  const term = { writeln: vi.fn() } as unknown as Terminal
  const ws = useWorkspace()
  let finish!: (v: { id: string; fingerprint: string }) => void
  calls.connect.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  ssh.open('', p)
  const pending = ssh.autoConnect(p, secret)
  // 对话框立即关闭，先建占位标签承载终端
  expect(ssh.panel).toBeUndefined()
  const id = ws.active
  expect(ws.session(id)?.pending).toBe(true)
  expect(ws.connection(id)).toBe('正在连接')
  expect(ssh.connecting).toBe(p.name)
  terms.set(id, term)
  await new Promise(r => setTimeout(r, 0)) // 等终端挂载后发起连接
  expect(term.writeln).toHaveBeenCalledWith('\r\n[正在连接到 ' + endpoint(p) + '…]')
  finish({ id: 'ssh-new', fingerprint: '' })
  expect(await pending).toBe('connected')
  expect(term.writeln).toHaveBeenCalledTimes(1)
  expect(ssh.connecting).toBe('')
  expect(ws.sessions.map(s => s.id)).toEqual(['ssh-new'])
  expect(ws.session('ssh-new')?.connected).toBe(true)
  expect(ws.active).toBe('ssh-new')
})

it('连不上时失败原因写在终端里；被拒绝或需核对指纹时恢复登录框并连接到同一标签', async () => {
  const { ssh, terms } = setup()
  const term = { writeln: vi.fn() } as unknown as Terminal
  const ws = useWorkspace()
  calls.connect.mockImplementationOnce(async () => { throw new Error('无法连接，请检查主机和端口') })
  ssh.open('')
  const pending = ssh.autoConnect(p, secret)
  terms.set(ws.active, term) // 占位标签的终端挂载
  expect(await pending).toBe('failed')
  // 从会话列表发起的网络失败：对话框保持关闭，原因显示在终端里，标签转为已断开
  expect(ssh.panel).toBeUndefined()
  const id = ws.active
  expect(ws.session(id)?.pending).toBe(false)
  expect(term.writeln).toHaveBeenLastCalledWith('\r\n[无法连接，请检查主机和端口]')
  calls.connect.mockImplementationOnce(async () => { throw new Error('SSH 认证未完成') })
  ssh.open(id, p, true)
  expect(await ssh.autoConnect(p, secret)).toBe('rejected')
  // 在已有标签里重连被拒绝：恢复登录框要求重新输入；终端只写入一行连接提示，不重复写入错误
  expect(ssh.panel?.prompt).toEqual({ method: 'password' })
  expect(ssh.panel?.anchor).toBe(id)
  expect(term.writeln).toHaveBeenCalledTimes(3)
  expect(term.writeln).toHaveBeenLastCalledWith('\r\n[正在连接到 ' + endpoint(p) + '…]')
  calls.connect.mockImplementationOnce(async () => ({ id: '', fingerprint: 'SHA256:abc' }))
  ssh.open(id, p, true)
  expect(await ssh.autoConnect(p, secret)).toBe('trust')
  // 核对指纹时恢复登录框并沿用本次凭据
  expect(ssh.panel?.prompt).toEqual({ method: 'password', secret })
})
