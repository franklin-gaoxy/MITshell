import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

// 只将展示用版本号写入前端，不打包依赖清单、本地路径或构建环境。
function packageVersion(path: string): string {
  const file = new URL(path + '/package.json', import.meta.url)
  return JSON.parse(readFileSync(file, 'utf8')).version
}

function versions(build: boolean) {
  const npm = (name: string) => packageVersion('./node_modules/' + name)
  const mod = readFileSync(new URL('../go.mod', import.meta.url), 'utf8')
  const modules = ['github.com/wailsapp/wails/v2', 'golang.org/x/crypto']
  const go = (...args: string[]) => execFileSync('go', args, {
    cwd: new URL('../', import.meta.url), encoding: 'utf8', windowsHide: true,
  }).trim()
  // 桌面构建使用实际工具链和模块。单独运行 UI 测试时无需安装 Go。
  const deps = build ? go('list', '-m', ...modules) : mod
  const backend = modules.map(name => {
    const row = deps.split(/\r?\n/).map(line => line.trim().split(/\s+/)).find(parts => parts[0] === name)
    if (!row?.[1]) throw new Error('缺少 Go 模块版本 ' + name)
    return row[1].replace(/^v/, '')
  })
  return {
    app: packageVersion('.'), vue: npm('vue'), pinia: npm('pinia'), ts: npm('typescript'),
    vite: npm('vite'), xterm: npm('@xterm/xterm'), editor: npm('@codemirror/view'),
    go: build ? go('env', 'GOVERSION').replace(/^go/, '') : mod.match(/^go (\S+)/m)?.[1],
    wails: backend[0], crypto: backend[1],
  }
}

export default defineConfig(({ command }) => ({
  plugins: [vue()],
  define: { __MITSHELL_VERSIONS__: JSON.stringify(versions(command === 'build')) },
  // 在前端目录外只开放根目录标识。
  server: { host: '127.0.0.1', fs: { allow: ['.', '../logo.svg'] } },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
}))
