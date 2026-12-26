declare const __MITSHELL_VERSIONS__: Readonly<Record<
  'app' | 'vue' | 'pinia' | 'ts' | 'vite' | 'xterm' | 'editor' | 'go' | 'wails' | 'crypto', string
>>

const v = __MITSHELL_VERSIONS__
export const appVersion = v.app
export const frameworks = [
  { title: '前端', entries: [
    ['Vue', v.vue], ['Pinia', v.pinia], ['TypeScript', v.ts], ['Vite', v.vite],
    ['xterm.js', v.xterm], ['CodeMirror View', v.editor],
  ] },
  { title: '后端与桌面', entries: [
    ['Go', v.go], ['Wails', v.wails], ['SSH · golang.org/x/crypto', v.crypto],
  ] },
] as const

export const versionText = ['MITshell ' + appVersion, ...frameworks.map(group =>
  group.title + '\n' + group.entries.map(([name, version]) => name + ' ' + version).join('\n'),
)].join('\n\n')
