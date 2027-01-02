/** A stand-in for the editor's program: it answers on its socket as that one does, and it "installs" extensions, without a network and in some milliseconds. */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const CLI = `
const names = { 'socket': 'socket', 'session-socket': 'session-socket', 'user-data-dir': 'user-data-dir', 'extensions-dir': 'extensions-dir', 'app-name': 'app-name' }
exports.parse = (argv) => {
  const args = { all: argv }
  for (let i = 0; i < argv.length; i++) { const name = argv[i].replace(/^--/, ''); if (names[name]) args[names[name]] = argv[i + 1] }
  return args
}
exports.setDefaults = async (args) => args
`

const ENTRY = `
const http = require('node:http')
const { readFileSync, writeFileSync, mkdirSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const argv = process.argv.slice(2)
const after = (name) => { const at = argv.indexOf(name); return at < 0 ? undefined : argv[at + 1] }

const dir = after('--extensions-dir')
const listOf = (folder) => { try { return JSON.parse(readFileSync(join(folder, 'extensions.json'), 'utf8')) } catch { return [] } }
const install = after('--install-extension'), uninstall = after('--uninstall-extension')
if (install) {
  const [id, version = '9.9.9'] = install.split('@')
  if (id.startsWith('gone.')) { console.error("Extension '" + id + "' not found."); process.exit(1) }
  if (version === '0.0.1') { console.error("Extension version not found"); process.exit(1) }
  const relativeLocation = id + '-' + version
  mkdirSync(join(dir, relativeLocation), { recursive: true })
  writeFileSync(join(dir, relativeLocation, 'package.json'), JSON.stringify({ name: id.split('.')[1], displayName: 'The ' + id, from: JSON.parse(process.env.EXTENSIONS_GALLERY).serviceUrl }))
  writeFileSync(join(dir, 'extensions.json'), JSON.stringify([...listOf(dir).filter((one) => one.identifier.id !== id), { identifier: { id }, version, relativeLocation }]))
  process.exit(0)
}
if (uninstall) {
  writeFileSync(join(dir, 'extensions.json'), JSON.stringify(listOf(dir).filter((one) => one.identifier.id !== uninstall)))
  process.exit(0)
}
process.on('message', ({ type, args }) => {
  if (type !== 'handshake') return
  if (process.env.FAKE_EDITOR_FAILS) { console.error('no such library'); process.exit(3) }
  const config = { productConfiguration: { nameShort: 'x', enableTelemetry: true, telemetryEndpoint: 'https://telemetry.test', voiceWsUrl: 'wss://voice.test', extensionsGallery: { serviceUrl: 'https://store.test' } }, folderUri: { path: '/w' } }
  const page = '<!doctype html><html><head><meta id="vscode-workbench-web-configuration" data-settings="' + JSON.stringify(config).replace(/&/g, '&amp;').replace(/"/g, '&quot;') + '"></head><body></body></html>'
  const server = http.createServer((request, response) => {
    if (request.url === '/healthz') return response.end('{}')
    if (request.url === '/headers') return response.end(JSON.stringify(request.headers))
    if (request.url === '/args') return response.end(JSON.stringify(args.all))
    if (request.url === '/frame.html') { response.writeHead(200, { 'content-type': 'text/html' }); return response.end('<!doctype html><p>a frame</p>') }
    if (request.url === '/crash') { console.error('it fell over'); process.exit(7) }
    response.writeHead(200, { 'content-type': 'text/html' })
    response.end(page)
  })
  server.on('upgrade', (request, socket) => {
    socket.write('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\n\\r\\n')
    socket.on('data', (chunk) => socket.write(chunk))
    socket.on('error', () => {})
  })
  server.listen(args.socket)
  // The windows of the editor, and what opens a file in one
  const window = args['session-socket'] + '.window'
  http.createServer((request, response) => {
    let text = ''
    request.on('data', (chunk) => { text += chunk }).on('end', () => { writeFileSync(join(args['user-data-dir'], 'opened.json'), text); response.end('{}') })
  }).listen(window)
  http.createServer((request, response) => response.end(JSON.stringify({ socketPath: window }))).listen(args['session-socket'])
  process.on('exit', () => { rmSync(window, { force: true }) })
})
process.on('SIGTERM', () => process.exit(0))
process.on('disconnect', () => process.exit(0))
process.send({ type: 'handshake' })
`

export function writeFakeEditor(folder: string): string {
  mkdirSync(join(folder, 'out', 'node'), { recursive: true })
  mkdirSync(join(folder, 'lib'), { recursive: true })
  const themes = join(folder, 'lib', 'vscode', 'extensions', 'theme-defaults', 'themes')
  mkdirSync(themes, { recursive: true })
  for (const [name, color] of [['light', '#fafafa'], ['dark', '#111111']] as const) writeFileSync(join(themes, `${name}_modern.json`), JSON.stringify({ colors: { 'editor.background': color } }))
  writeFileSync(join(folder, 'package.json'), JSON.stringify({ name: 'code-server', main: 'out/node/entry.js' }))
  writeFileSync(join(folder, 'out', 'node', 'cli.js'), CLI)
  writeFileSync(join(folder, 'out', 'node', 'entry.js'), ENTRY)
  return folder
}
