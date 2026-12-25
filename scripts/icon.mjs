// Compile the supplied vector into the PNG frames of a Windows icon, offline.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]
// Reuse the rendered frames unless the source or renderer changed.
const stamp = createHash('sha256').update(readFileSync('logo.svg')).update(readFileSync(import.meta.filename)).digest('hex')
if (existsSync('build/logo.ico') && existsSync('build/logo.sha256') && readFileSync('build/logo.sha256', 'utf8') === stamp)
  process.exit(0)
const browser = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
  .filter(Boolean).map(/* Locate Chrome. */ root => join(root, 'Google/Chrome/Application/chrome.exe'))
  .find(existsSync)
if (!browser) throw new Error('Chrome is required to regenerate the Windows icon from logo.svg.')

// Use a disposable browser profile and a self-contained document with no external URLs.
function renderFrames(dir) {
  const svg = readFileSync('logo.svg').toString('base64')
  const file = join(dir, 'render.html')
  writeFileSync(file, `<!DOCTYPE html><body><img src="data:image/svg+xml;base64,${svg}">
    <script>
      // Rasterize each size directly from the SVG to preserve small strokes.
      window.onload = () => {
        const result = []
        for (const size of ${JSON.stringify(sizes)}) {
          const canvas = document.createElement('canvas')
          canvas.width = canvas.height = size
          canvas.getContext('2d').drawImage(document.images[0], 0, 0, size, size)
          result.push(canvas.toDataURL().split(',')[1])
        }
        document.body.textContent = result.join(' ')
      }
    </script>`)
  const html = execFileSync(browser, ['--headless=new', '--disable-background-networking',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--user-data-dir=' + join(dir, 'profile'), '--dump-dom', pathToFileURL(file).href],
    { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20000 })
  const data = html.match(/<body>([A-Za-z0-9+/= ]+)<\/body>/)?.[1].split(' ')
  if (data?.length !== sizes.length) throw new Error('Could not render logo.svg')
  return data.map(/* Decode PNG frames. */ png => Buffer.from(png, 'base64'))
}

// ICO uses a zero width/height byte for the 256 px frame.
function writeIcon(frames) {
  const header = Buffer.alloc(6 + 16 * frames.length)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(frames.length, 4)
  let offset = header.length
  for (const [i, png] of frames.entries()) {
    const entry = 6 + 16 * i
    header[entry] = header[entry + 1] = sizes[i] % 256
    header.writeUInt16LE(1, entry + 4)
    header.writeUInt16LE(32, entry + 6)
    header.writeUInt32LE(png.length, entry + 8)
    header.writeUInt32LE(offset, entry + 12)
    offset += png.length
  }
  writeFileSync('build/logo.ico', Buffer.concat([header, ...frames]))
}

const dir = mkdtempSync(resolve('build', 'icon-'))
try {
  writeIcon(renderFrames(dir))
  writeFileSync('build/logo.sha256', stamp)
}
finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }) }
