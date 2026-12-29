import { expect, it } from 'vitest'
import { addressRange, planSessions } from '../src/core/batchSessions'
import { newProfile, profilesError } from '../src/core/ssh'

const base = { ...newProfile(undefined), user: 'tester', port: 2222, group: '测试' }

it('完整范围、简写和中文到均包含起止地址，跨段及最高地址不溢出', () => {
  for (const range of ['192.0.2.100-192.0.2.110', '192.0.2.100 到 192.0.2.110', '192.0.2.100-110']) {
    const { hosts, error } = addressRange(range)
    expect(error).toBe('')
    expect(hosts).toHaveLength(11)
    expect(hosts[0]).toBe('192.0.2.100')
    expect(hosts[10]).toBe('192.0.2.110')
  }
  expect(addressRange('192.0.2.255~192.0.3.0').hosts).toEqual(['192.0.2.255', '192.0.3.0'])
  expect(addressRange('255.255.255.255-255').hosts).toEqual(['255.255.255.255'])
  expect(addressRange('0.0.0.0-0.0.3.255').hosts).toHaveLength(1024)
})

it('拒绝倒序、非法 IP、超长范围和非法端口', () => {
  for (const range of ['', '192.0.2.1', '192.0.2.1-01', '192.0.2.1-256', '192.0.2.2-1', '192.0.2.2-3-4', '0.0.0.0-255.255.255.255']) {
    const result = addressRange(range)
    expect(result.error).toBeTruthy()
    expect(result.hosts).toEqual([])
  }
  expect(planSessions('192.0.2.1-2', { ...base, port: 0 }, []).error).toContain('端口')
})

it('同组同名与同一连接均跳过，不同组可独立保存，外观各自独立', () => {
  const existing = [
    { ...base, name: '192.0.2.1', host: 'elsewhere.invalid' },
    { ...base, name: '已有', host: '192.0.2.2' },
    { ...base, name: '192.0.2.3', host: '192.0.2.3', group: '其他' },
  ]
  const plan = planSessions('192.0.2.1-4', base, existing)
  expect(plan.error).toBe('')
  expect(plan.profiles.map(p => p.name)).toEqual(['192.0.2.3', '192.0.2.4'])
  expect(plan.profiles[0].display).not.toBe(plan.profiles[1].display)
  expect(profilesError([...existing, ...plan.profiles])).toBe('')
  expect(planSessions('192.0.2.1-2', base, existing).error).toContain('均已存在')
})
