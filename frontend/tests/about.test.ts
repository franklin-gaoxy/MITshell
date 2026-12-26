import { expect, it } from 'vitest'
import manifest from '../package.json'
import { appVersion, frameworks, versionText } from '../src/core/about'

it('关于窗口与复制内容使用应用版本及前后端的实际版本号', () => {
  expect(appVersion).toBe(manifest.version)
  expect(versionText).toContain('MITshell ' + appVersion)
  expect(frameworks.map(group => group.title)).toEqual(['前端', '后端与桌面'])
  for (const group of frameworks) {
    expect(group.entries.length).toBeGreaterThan(0)
    for (const [name, version] of group.entries) {
      expect(version).toMatch(/^\d+\.\d+\.\d+/)
      expect(versionText).toContain(name + ' ' + version)
    }
  }
})
