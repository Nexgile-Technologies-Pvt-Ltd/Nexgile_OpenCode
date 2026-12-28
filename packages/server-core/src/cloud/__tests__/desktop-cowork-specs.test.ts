/** CWK-1 on a computer: the specs of the repository that a chat's folder is a clone of, once the person said so. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CloudNotSignedInError } from '../cloud-account'
import { DesktopCoworkSpecs, NONE_KEPT_MS, PROJECTS_KEPT_MS, type DesktopCoworkSpecsDeps } from '../desktop-cowork-specs'

const CLOUD = 'https://cloud.acme.test'
const SHOP = { organisation: 'acme', id: '0b7b1f9e-5f0c-4f0e-9a53-2f1f6f3f0a01', key: 'SHOP', name: 'Storefront checkout', myRole: 'editor', repositories: ['Acme/Shop', 'acme/tools'] }
const BILL = { ...SHOP, id: '0b7b1f9e-5f0c-4f0e-9a53-2f1f6f3f0a02', key: 'BILL', name: 'Zones and billing', repositories: ['acme/tools'] }
const shown = (project: typeof SHOP, repository: string) => ({ id: project.id, key: project.key, name: project.name, path: `/o/acme/specs/${project.key}`, repositories: [repository] })

let dir: string
let file: string
let now: number
let address: string | null
let projects: object[]
/** What the platform answers instead, when a test wants it. */
let answer: (() => Response) | null
let requests: Array<{ tool: string; input: unknown; token: string }>
let token: string
let sourceOn: boolean
let refusedTokens: string[]
let warnings: string[]
const origins: Record<string, string | null> = {
  '/code/shop': 'git@github.com:acme/shop.git',
  '/code/tools': 'https://someone:secret@git.acme.test:8443/acme/tools.git',
  '/code/other': 'https://github.com/other/thing.git',
  '/code/none': null,
  '/code/stranger': 'https://github.com/acme/shop.git',
}
const HERE = { workspaceId: 'ws', folder: '/code/shop' }

const platform = async (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const body = JSON.parse(String(init?.body ?? '{}')) as { id?: number; method?: string; params?: { name: string; arguments: unknown } }
  if (init?.method !== 'POST') return new Response('', { status: 405 })
  if (answer) return answer()
  const say = (result: unknown) => Response.json({ jsonrpc: '2.0', id: body.id, result })
  if (body.method === 'initialize') return say({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'specs', version: '1' } })
  if (body.method === 'tools/list') return say({ tools: [] })
  if (body.method !== 'tools/call') return new Response('', { status: 202 })
  requests.push({ tool: body.params!.name, input: body.params!.arguments, token: new Headers(init.headers).get('authorization') ?? '' })
  return say({ content: [{ type: 'text', text: '' }], structuredContent: { projects } })
}

const made = (over: Partial<DesktopCoworkSpecsDeps> = {}) => new DesktopCoworkSpecs({
  address: () => address,
  account: { getMcpToken: async () => token, mcpTokenRefused: refused => { refusedTokens.push(refused); token = 'token-2' } },
  source: { isOn: () => sourceOn, switchOff: () => { sourceOn = false } },
  file,
  log: { warn: message => warnings.push(message) },
  originOf: async folder => origins[folder] ?? null,
  isTrusted: folder => folder !== '/code/stranger',
  now: () => now,
  send: platform,
  ...over,
})
let specs: DesktopCoworkSpecs

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'desktop-specs-'))
  file = join(dir, 'config', 'cowork-specs.json')
  now = 1_000_000
  address = CLOUD
  projects = [SHOP, BILL]
  answer = null
  requests = []
  token = 'token-1'
  sourceOn = false
  refusedTokens = []
  warnings = []
  specs = made()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const stateOf = async (place: { workspaceId: string; folder?: string } = HERE) => (await specs.specsOf(specs.self, place)).state

describe('the offer', () => {
  test('a folder whose repository belongs to a project is offered it, and one press turns it on for the workspace', async () => {
    expect(await specs.specsOf(specs.self, HERE)).toEqual({ state: 'offer', offBy: null, projects: [shown(SHOP, 'acme/shop')] })
    expect(specs.isOffered()).toBe(false)
    let told = 0
    specs.onChanged(() => { told++ })
    specs.setOn('ws', true)
    expect(told).toBe(1)
    expect(await specs.specsOf(specs.self, HERE)).toEqual({ state: 'on', offBy: null, projects: [shown(SHOP, 'acme/shop')] })
    expect(specs.isOffered()).toBe(true)
    // The other workspace is asked by itself
    expect(await stateOf({ ...HERE, workspaceId: 'other' })).toBe('offer')
  })

  test('the platform is asked for the list, and never told which folder is open', async () => {
    await specs.specsOf(specs.self, HERE)
    await specs.specsOf(specs.self, { workspaceId: 'ws', folder: '/code/other' })
    expect(requests).toEqual([{ tool: 'list_projects', input: { repositories: true }, token: 'Bearer token-1' }])
  })

  test('a repository of two projects has both, by owner and name in any case and on any server', async () => {
    expect((await specs.specsOf(specs.self, { workspaceId: 'ws', folder: '/code/tools' })).projects).toEqual([shown(SHOP, 'acme/tools'), shown(BILL, 'acme/tools')])
  })

  test('nothing for a folder of no project, without a remote, of no repository, or not trusted, and for a chat without a folder', async () => {
    for (const folder of ['/code/other', '/code/none', '/code/stranger', undefined]) expect(await stateOf({ workspaceId: 'ws', folder })).toBe('none')
  })

  test('nothing on a computer that is not signed in, and nobody is asked', async () => {
    address = null
    expect(await stateOf()).toBe('none')
    expect(requests).toEqual([])
    await expect(specs.accessOf(specs.self)).rejects.toThrow('not signed in')
  })

  test('the origin of a real clone counts', async () => {
    const clone = join(dir, 'clone')
    execFileSync('git', ['init', '--quiet', clone])
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/acme/shop.git'], { cwd: clone })
    specs = made({ originOf: undefined })
    expect(await stateOf({ workspaceId: 'ws', folder: clone })).toBe('offer')
  })
})

describe('the switch', () => {
  test('"Not now" is kept over a restart, and can be taken back', async () => {
    specs.setOn('ws', false)
    specs = made()
    expect(await specs.specsOf(specs.self, HERE)).toEqual({ state: 'off', offBy: 'workspace', projects: [] })
    specs.setOn('ws', true)
    specs = made()
    expect(await stateOf()).toBe('on')
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(readFileSync(file, 'utf8')).not.toContain('token')
  })

  test('a workspace whose source was set up in Settings has them without a press, and switching off turns that source off too', async () => {
    sourceOn = true
    expect(await stateOf()).toBe('on')
    specs.setOn('ws', false)
    expect(sourceOn).toBe(false)
    expect(await stateOf()).toBe('off')
  })

  test('a file that cannot be read asks again, and never counts as a yes', async () => {
    specs.setOn('ws', true)
    writeFileSync(file, '{ "ws": tr')
    specs = made()
    expect(await stateOf()).toBe('offer')
    expect(warnings).toHaveLength(1)
  })

  test('an organisation that switched it off: no offer and no line, also where it was on; its other projects stay', async () => {
    projects = [{ ...SHOP, inCowork: false }, BILL]
    specs.setOn('ws', true)
    expect(await specs.specsOf(specs.self, HERE)).toEqual({ state: 'off', offBy: 'organisation', projects: [] })
    expect((await specs.specsOf(specs.self, { workspaceId: 'ws', folder: '/code/tools' })).projects.map(project => project.key)).toEqual(['BILL'])
  })
})

describe('the platform', () => {
  test('the list is used for half a minute; a project that is gone then is gone here, and the chats are told', async () => {
    specs.setOn('ws', true)
    await stateOf()
    let told = 0
    specs.onChanged(() => { told++ })
    projects = []
    now += PROJECTS_KEPT_MS - 1
    expect(await stateOf()).toBe('on')
    expect(told).toBe(0)
    now += 1
    expect(await stateOf()).toBe('none')
    expect(told).toBe(1)
    expect(requests).toHaveLength(2)
  })

  test('a project that was connected just now is offered in the folder that had none, after five seconds', async () => {
    projects = [BILL]
    expect(await stateOf()).toBe('none')
    projects = [BILL, SHOP]
    now += NONE_KEPT_MS - 1
    expect(await stateOf()).toBe('none')
    now += 1
    expect(await stateOf()).toBe('offer')
    expect(requests).toHaveLength(2)
  })

  test('without an answer: said where they were on, nothing where they never were, and nobody waits again for half a minute', async () => {
    let asked = 0
    answer = () => { asked++; return new Response('', { status: 503 }) }
    expect(await stateOf()).toBe('none')
    const once = asked
    specs.setOn('ws', true)
    expect(await stateOf()).toBe('unreachable')
    expect(asked).toBe(once)
    answer = null
    now += PROJECTS_KEPT_MS
    expect(await stateOf()).toBe('on')
  })

  test('an older platform that does not name repositories: nothing is offered', async () => {
    projects = [{ ...SHOP, repositories: undefined }]
    expect(await stateOf()).toBe('none')
  })

  test('an access that is refused is renewed once', async () => {
    let first = true
    const send: typeof platform = async (url, init) => {
      if (!first) return platform(url, init)
      first = false
      return new Response('', { status: 401 })
    }
    specs = made({ send })
    expect(await stateOf()).toBe('offer')
    expect(refusedTokens).toEqual(['token-1'])
    expect(requests.map(request => request.token)).toEqual(['Bearer token-2'])
  })

  test('a sign-in that ended says so to the agent, without a word of the cause', async () => {
    specs = made({ account: { getMcpToken: async () => { throw new CloudNotSignedInError('secret detail') }, mcpTokenRefused: () => {} } })
    await expect(specs.accessOf(specs.self)).rejects.toThrow(/sign in again in Settings/)
    specs.setOn('ws', true)
    expect(await stateOf()).toBe('unreachable')
    expect(warnings.join()).not.toContain('secret detail')
    expect(existsSync(file)).toBe(true)
  })

  test('signing in or out is asked anew', async () => {
    await stateOf()
    let told = 0
    specs.onChanged(() => { told++ })
    specs.accountChanged()
    expect(told).toBe(1)
    await stateOf()
    expect(requests).toHaveLength(2)
  })
})
