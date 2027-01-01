/** CTL-13 (#2393): what Nexgile and the engine say to a model themselves stays whole under every rule, and the texts of a customer between it are looked at. */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureConfigDir } from '@nexgile/shared/config'
import { DEFAULT_MODES } from '@nexgile/shared/modes'
import { getSystemPrompt } from '@nexgile/shared/prompts'
import { type EnvironmentFacts, environmentPromptSection } from '@nexgile/shared/prompts/environment-section'
import { getToolDefsAsJsonSchema } from '@nexgile/session-tools-core'
import type { MessageRulesHere } from '../../rules/index.ts'
import { MessageBook } from '../book.ts'
import { MessageChecker } from '../checker.ts'
import { type HitHere, MessageGate } from '../gate.ts'
import { MESSAGE_FOUND_KINDS } from '@nexgile/platform-client'

// the instructions read what is set by default from the (temporary) folder of the settings
ensureConfigDir()
// numbers alone: the end that `mkdtemp` makes up, such as "Pj", can look like the initials of a person, and the folder stands in the instructions
const dir = join(tmpdir(), `nx-own-${process.pid}`)
mkdirSync(dir)
const checker = new MessageChecker({ secret: 'x'.repeat(43) })
afterAll(() => {
  checker.close()
  rmSync(dir, { recursive: true, force: true })
})

const NOT_PERSONAL = new Set<string>(['secret', 'own', 'file', 'subject', 'service'])
const EVERYTHING: MessageRulesHere = {
  key: 'all', exceptions: [], contact: '', excerpts: false, rules: [
    { id: '01890a5d-ac96-774b-bcce-b302099a8001', name: 'Everything', what: { kind: 'personal', kinds: MESSAGE_FOUND_KINDS.filter((kind) => !NOT_PERSONAL.has(kind)) }, then: 'hide' },
    { id: '01890a5d-ac96-774b-bcce-b302099a8002', name: 'Keys', what: { kind: 'keys' }, then: 'refuse' },
    { id: '01890a5d-ac96-774b-bcce-b302099a8003', name: 'Words', what: { kind: 'words', words: ['orchestrator', 'Artifacts', 'Blue Heron'] }, then: 'refuse' },
  ],
} as MessageRulesHere

/** The body as the model gets it, and what was written down about it. */
async function sent<T extends object>(body: T): Promise<{ body: T; hits: HitHere[] }> {
  const hits: HitHere[] = []
  const gate = new MessageGate({ sessionOf: (chat) => chat, rulesOf: () => EVERYTHING, checker, book: new MessageBook(join(dir, `${crypto.randomUUID()}.json`)), hits: (more) => { hits.push(...more) }, excerpt: 0 })
  const pass = await gate.look({ sessionId: 'one', method: 'POST', body: new TextEncoder().encode(JSON.stringify(body)).buffer as ArrayBuffer, encoding: null }, new AbortController().signal)
  if (pass?.state === 'refused') throw new Error(pass.message)
  return { body: pass?.state === 'other' ? (JSON.parse(new TextDecoder().decode(pass.body)) as T) : body, hits }
}
const promptOf = (mode: string, over: { engine?: string; preferences?: string; profile?: 'coding'; preset?: 'mini' } = {}) =>
  getSystemPrompt(over.preferences ?? '', undefined, dir, dir, over.preset, over.engine ?? 'Claude Code', true, undefined, over.profile, { mode: 'write', accountMemory: true, projectMemory: true, includeSensitive: false } as never, undefined, null, mode, { checkUiChanges: 'auto', browserAvailable: true, seesImages: true } as never)

describe('what Nexgile says to a model itself', () => {
  test('the instructions of every mode, for both engines, go on without a sign and without a line in the record', async () => {
    const prompts = [
      ...DEFAULT_MODES.map(({ slug }) => promptOf(slug)), promptOf('code', { engine: 'Nexgile Code Backend' }), promptOf('code', { profile: 'coding' }), promptOf('code', { preset: 'mini' }),
    ]
    const { body, hits } = await sent({ system: prompts.map((text) => ({ type: 'text', text })) })
    expect(hits).toEqual([])
    expect(body.system.map(({ text }) => text)).toEqual(prompts)
  }, 60_000)

  test('so does what it says about the system that a workspace runs on, and the hosts that an organisation has added are looked at', async () => {
    const machine = { docker: true, packages: true, databases: [], phones: null } as unknown as EnvironmentFacts['cloudMachine']
    const on = (platform: NodeJS.Platform, release: string, more: Partial<EnvironmentFacts> = {}) =>
      environmentPromptSection({ platform, release, arch: 'arm64', profile: null, sandboxEnabled: true, cloudHosts: ['registry.npmjs.org'], cloudFolders: { home: '/home/runner', config: '/workspace/.config' }, cloudMemoryMb: 8192, cloudMachine: machine, ...more })
    const sections = [
      on('linux', '6.12.1'), on('darwin', '25.6.0', { ownSystem: 'macos', cloudMachine: undefined }),
      on('win32', '10.0.26100', { version: 'Windows Server 2025 Standard', ownSystem: 'windows', cloudMachine: undefined }),
    ]
    expect(await sent({ system: sections.join('\n') })).toEqual({ body: { system: sections.join('\n') }, hits: [] })
    const { body, hits } = await sent({ system: on('darwin', '25.6.0', { cloudHosts: ['registry.npmjs.org', 'anna.keller@files.example.com'] }) })
    expect(body.system).toMatch(/only these hosts: registry\.npmjs\.org, \[email \d+ [a-z]+\]\./)
    expect(hits.map(({ kind }) => kind)).toEqual(['email'])
  }, 60_000)

  test('so do the descriptions of its tools and of the engine’s own, in the form of every provider', async () => {
    const own = getToolDefsAsJsonSchema({ prefix: 'mcp__session__' })
    expect(own.length).toBeGreaterThan(40)
    const says = 'Asks the Orchestrator. Example: anna.berger@example.com'
    const body = {
      tools: [
        ...own.map(({ name, description, inputSchema }) => ({ name, description, input_schema: inputSchema })), { name: 'Bash', description: says, input_schema: {} },
        { type: 'function', function: { name: 'read', description: says } }, { functionDeclarations: [{ name: 'web_search', description: says }] }, { toolSpec: { name: 'Edit', description: says } },
      ],
    }
    expect(await sent(body)).toEqual({ body, hits: [] })
  }, 60_000)

  test('a tool of a source that somebody connected is looked at, also one that calls a field or an example after a tool of ours', async () => {
    const { body, hits } = await sent({
      tools: [
        { name: 'mcp__crm__find', description: 'Ask anna.berger@example.com', input_schema: { type: 'object', properties: { who: { type: 'string', description: 'Such as jan.maas@example.com' } }, examples: [{ name: 'Bash', description: 'For ida.voss@example.com' }] } },
        { name: 'Agent', description: 'Agents:\n- shop: written by kim.lange@example.com' },
      ],
      response_format: { type: 'json_schema', json_schema: { name: 'Bash', schema: { description: 'For lea.brandt@example.com' } } },
    })
    expect(JSON.stringify(body).match(/\[email \d [a-z]+\]/g)?.length).toBe(5)
    expect(JSON.stringify(body)).not.toContain('@example.com')
    expect(hits.length).toBe(5)
  })
})

describe('what a customer wrote', () => {
  test('is looked at where it stands between our lines: their preferences, and a mode whose text they changed', async () => {
    const mine = '\n<user_preferences>\n- Name: Anna Keller, anna.keller@example.com\n- Working on Blue Heron\n</user_preferences>\n'
    const prompt = promptOf('code', { preferences: mine })
    const changed = prompt.replace(/(<mode slug="code"[^\n]*\n)/, '$1Always ask Anna Keller first.\n')
    expect(changed).not.toBe(prompt)
    const { body, hits } = await sent({ system: changed })
    expect(body.system).not.toContain('Keller')
    expect(body.system).not.toContain('Heron')
    expect(body.system.replaceAll(/\[person \d+ [a-z]+\]/g, 'Anna Keller').replace(/\[email \d+ [a-z]+\]/, 'anna.keller@example.com').replace(/\[own[^\]]*\]/, 'Blue Heron')).toBe(changed)
    expect([...new Set(hits.map(({ kind }) => kind))].sort()).toEqual(['email', 'name', 'own'])
  }, 60_000)

  test('our words in a message of theirs and in what a tool answers are looked at like all others', async () => {
    const { body } = await sent({ messages: [
      { role: 'user', content: 'The orchestrator is called Artifacts' },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'You write to noreply@nexgile.com and to anna.keller@example.com' }] },
    ] })
    expect(body.messages[0]!.content).toMatch(/^The \[own[^\]]*\] is called \[own[^\]]*\]$/)
    expect(JSON.stringify(body.messages[1])).toMatch(/noreply@nexgile\.com and to \[email \d+ [a-z]+\]/)
  })
})
