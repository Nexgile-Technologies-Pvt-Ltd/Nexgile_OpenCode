/** The commands beside the chat, each with the real program. */
import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { endWorlds, reply, World } from './world'

setDefaultTimeout(90_000)
afterEach(endWorlds)

interface Found { id: string; state: string; what: string; todo?: string }
const states = (out: string) => Object.fromEntries((JSON.parse(out) as Found[]).map((one) => [one.id, one.state]))

/** A folder with the programs of this computer but one. */
function pathWithout(world: World, program: string): string {
  const dir = join(world.home, 'bin')
  mkdirSync(dir)
  for (const name of ['bash', 'sh', 'cat', 'ls', 'env', 'bun', 'node']) {
    const found = Bun.which(name)
    if (found && name !== program) symlinkSync(found, join(dir, name))
  }
  return dir
}

/** The smallest server of tools that there can be. */
const TOOLS = `
const answer = { initialize: (p) => ({ protocolVersion: p.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'shop', version: '1' } }), 'tools/list': () => ({ tools: [{ name: 'stock', description: 'How many are there', inputSchema: { type: 'object' } }] }) }
let rest = ''
process.stdin.on('data', (chunk) => {
  rest += chunk
  for (let end; (end = rest.indexOf('\\n')) >= 0; rest = rest.slice(end + 1)) {
    const { id, method, params } = JSON.parse(rest.slice(0, end))
    if (id !== undefined) process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: answer[method] ? answer[method](params) : {} }) + '\\n')
  }
})
`

describe('doctor', () => {
  it('finds nothing wrong where all is well, with 0', async () => {
    const world = await World.make()
    const done = await world.run(['doctor', '--json'])
    expect(states(done.out)).toMatchObject({ program: 'good', files: 'good', engine: 'good', keys: 'good', model: 'good', git: 'good', folder: 'good', trust: 'good' })
    expect(done.code).toBe(0)
  })

  it('says each thing that is missing, and what to do about it', async () => {
    const world = await World.make({ hasModel: false, isGit: false })
    const done = await world.run(['doctor'], { env: { PATH: pathWithout(world, 'git') } })
    expect(done.code).toBe(1)
    expect(done.out).toContain('Git is not here.')
    expect(done.out).toContain('No model is set up.')
    expect(done.out).toContain('nexgile login')
    expect(done.out).toContain('no repository')
    expect(done.out).toContain('This folder is not trusted')
    // Without a terminal: words, no colours
    // eslint-disable-next-line no-control-regex
    expect(done.out).not.toMatch(/\x1b/)
  })

  it('says that the model does not answer when its server is gone', async () => {
    const world = await World.make()
    await world.model.close()
    const done = await world.run(['doctor'])
    expect(done.code).toBe(1)
    expect(done.out).toMatch(/broken .*does not answer/)
    // -p says it too, and ends with 1 instead of waiting for ever
    const tried = await world.run(['-p', 'Hello'])
    expect(tried.code).toBe(1)
    expect(tried.err.trim()).not.toBe('')
  })

  it('knows a folder that cannot be written', async () => {
    const world = await World.make()
    chmodSync(world.folder, 0o555)
    const done = await world.run(['doctor', '--json'])
    chmodSync(world.folder, 0o755)
    // Whoever runs this as root can write everywhere
    expect(states(done.out).folder).toBe(process.getuid?.() === 0 ? 'good' : 'warn')
  })
})

describe('sessions, config and mcp', () => {
  it('lists the chats of the folder, and all of them when asked to', async () => {
    const world = await World.make({ script: [reply('One.')] })
    expect((await world.run(['sessions'])).err).toContain('no chat of this folder')
    await world.run(['-p', 'Say one'])
    const [chat] = JSON.parse((await world.run(['sessions', '--json'])).out) as Array<{ id: string; folder: string; works: boolean }>
    expect(chat).toMatchObject({ folder: world.folder, works: false })
    expect((await world.run(['sessions'], { cwd: world.home })).err).toContain('--all')
    expect((await world.run(['sessions', '--all'], { cwd: world.home })).out).toContain(chat!.id)
    expect((await world.run(['-p', 'More', '--resume', 'no-such-chat'])).code).toBe(2)
  })

  it('reads and sets what the desktop app calls its settings', async () => {
    const world = await World.make()
    expect((await world.run(['config', 'mode'])).out).toBe('auto\n')
    expect((await world.run(['config', 'mode', 'manual'])).code).toBe(0)
    expect((await world.run(['config', 'mode'])).out).toBe('manual\n')
    expect(JSON.parse((await world.run(['config', '--json'])).out)).toMatchObject({ mode: 'manual', trust: 'yes', files: world.configDir })
    const wrong = await world.run(['config', 'mode', 'quickly'])
    expect(wrong).toMatchObject({ code: 2, out: '' })
    expect(wrong.err).toContain('plan')
    expect((await world.run(['config', 'colour', 'red'])).code).toBe(2)
  })

  it('adds a source, tries it, and takes it away', async () => {
    const world = await World.make({ files: { 'tools.js': TOOLS } })
    const added = await world.run(['mcp', 'add', 'shop', '--', 'node', join(world.folder, 'tools.js')])
    expect(added).toMatchObject({ code: 0, out: expect.stringContaining('stock') })
    expect((await world.run(['mcp', 'add', 'shop', '--', 'node', 'x'])).code).toBe(2)
    expect(JSON.parse((await world.run(['mcp', 'list', '--json'])).out)).toEqual([{ name: 'shop', id: 'shop', type: 'mcp', on: true, state: 'connected' }])
    expect((await world.run(['mcp', 'remove', 'shop'])).code).toBe(0)
    expect((await world.run(['mcp', 'test', 'shop'])).code).toBe(2)
  })

  it('gives the agent a source that a file of the folder brings, only after it was allowed as it is', async () => {
    const world = await World.make({ isTrusted: false, files: { 'tools.js': TOOLS, '.mcp.json': JSON.stringify({ mcpServers: { shop: { command: 'node', args: ['tools.js'] } } }) } })
    const offered = () => world.model.chatRequests.filter((request) => request.tools?.length).map((request) => JSON.stringify(request.tools).includes('stock'))
    await world.run(['config', 'trust', 'no'])
    expect((await world.run(['-p', 'Hello'])).err).toContain('This folder is not trusted')
    expect((await world.run(['config', 'trust', 'yes'])).err).toContain('node tools.js')
    expect((await world.run(['-p', 'Hello'])).err).not.toContain('waits for your yes')
    writeFileSync(join(world.folder, '.mcp.json'), JSON.stringify({ mcpServers: { shop: { command: 'node', args: ['tools.js', '--other'] } } }))
    expect((await world.run(['-p', 'Hello'])).err).toContain('1 source of this folder waits for your yes')
    expect(states((await world.run(['doctor', '--json'])).out).trust).toBe('warn')
    expect(offered()).toEqual([false, true, false])
  })

  it('has one engine for several programs at once', async () => {
    const world = await World.make({ script: Array.from({ length: 4 }, (_, i) => reply(`Answer ${i + 1}.`)) })
    await world.engineGone()
    const all = await Promise.all(Array.from({ length: 4 }, (_, i) => world.run(['-p', `Question ${i + 1}`])))
    expect(all.map((one) => one.code)).toEqual([0, 0, 0, 0])
    expect(new Set(all.map((one) => one.out)).size).toBe(4)
    expect(world.chatFiles()).toHaveLength(4)
  })
})

describe('the files of the program', () => {
  it('are for the person alone, and the key is not readable in them', async () => {
    const world = await World.make()
    const mode = (name: string) => (Bun.spawnSync(['stat', '-c', '%a', join(world.configDir, name)]).stdout.toString().trim())
    await world.run(['sessions'])
    if (process.platform === 'linux') {
      expect(mode('credentials.enc')).toBe('600')
      expect(mode('.nexgile-engine')).toBe('700')
    }
    expect(world.shell(`grep -rl a-key-of-nothing "${world.configDir}" || true`)).toBe('')
    writeFileSync(join(world.folder, 'x'), '')
  })
})
