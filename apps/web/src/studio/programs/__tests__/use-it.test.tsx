/**
 * "Use it from a program" in Studio (TLK-3) without a browser: its address, what the example is made of, and what the page says when there is none.
 * In the browser: apps/web/e2e/studio/use-it.e2e.ts. The examples themselves run in `bun run test:ready-code`.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { readPackage } from '@nexgile/agent-spec/files'
import { CODE_LANGUAGES, CODE_WAYS, readyCode } from '@nexgile/agent-spec/program-code'
import { type PackageFacts, packageFacts } from '@nexgile/agent-spec/program-facts'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { StudioPlaceForPrograms } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { matchStudioRoute, studioUseItPath } from '../../paths'
import { Example } from '../UseExample'
import { addressTyped, type CalledAt, codeFactsOf, consolePageOf, EXAMPLE_ADDRESS, isArea, keyOfPlace, NEWEST, placeIn, type UsedOne } from '../use-it'

setupI18n()
const PROJECT = '0198a000-0000-7000-8000-000000000001'
const RUNTIME = '0198a000-0000-7000-8000-000000000002'
const FIXTURES = join(import.meta.dir, '../../../../../../packages/agent-spec/fixtures/v1')

const t = i18n.getFixedT('en')

function modelOf(name: string): AgentPackage {
  const root = join(FIXTURES, name)
  const files = new Map<string, Uint8Array>()
  for (const path of readdirSync(root, { recursive: true, encoding: 'utf8' })) if (statSync(join(root, path)).isFile()) files.set(relative(root, join(root, path)).replaceAll('\\', '/'), readFileSync(join(root, path)))
  return readPackage(files).package!.model as AgentPackage
}
const [helpdesk, everything] = [modelOf('helpdesk'), modelOf('everything')]
const place = (more: Partial<StudioPlaceForPrograms> = {}): StudioPlaceForPrograms => ({
  runtime: { id: RUNTIME, name: 'Production' }, area: 'support', isTest: false, version: '1.4.0', files: { projectId: PROJECT, version: 3 }, isThere: true, address: 'https://agents.acme.test', programs: { has: ['chat', 'files', 'a2a'], open: [] }, ...more,
} as StudioPlaceForPrograms)
const at = (more: Partial<CalledAt> = {}): CalledAt => ({ address: 'https://agents.acme.test', area: 'support', programs: { has: ['chat', 'files', 'a2a'], open: [] }, ...more })
const of = (pkg: AgentPackage, kind: UsedOne['kind'], name: string): { of: UsedOne; known: PackageFacts } => ({ of: { kind, package: pkg.manifest.name, name }, known: packageFacts(pkg, { kind, name })! })
const AGENT = of(helpdesk, 'agent', 'refunds')
const show = (one: { of: UsedOne; known: PackageFacts }, query: string, called = at(), isKnown = true) =>
  renderToStaticMarkup(<I18nextProvider i18n={i18n}><Example of={one.of} known={one.known} called={called} isKnown={isKnown} query={new URLSearchParams(query)} go={() => {}} /></I18nextProvider>)
const exampleOf = (html: string) => /data-use-it-example="([^"]*)"/.exec(html)?.[1]

describe('the address of the page', () => {
  test('leads back to the same workflow or agent, with where it works and which example', () => {
    expect(studioUseItPath('acme-dev', PROJECT, { kind: 'agent', name: 'refunds' }, { at: `${RUNTIME}.support`, way: 'wait' })).toBe(`/o/acme-dev/studio/projects/${PROJECT}/program/agent/refunds?at=${RUNTIME}.support&way=wait`)
    for (const [kind, name] of [['workflow', 'check-invoice'], ['agent', 'a'], ['agent', '3-way-match']] as const) {
      const rest = studioUseItPath('x', PROJECT, { kind, name }).split('/studio/')[1]!
      expect(matchStudioRoute(rest)).toEqual({ page: 'useIt', projectId: PROJECT, kind, name })
    }
    expect(matchStudioRoute(`projects/${PROJECT.toUpperCase()}/program/agent/a`)).toMatchObject({ page: 'useIt', projectId: PROJECT })
  })
  test.each(['program', 'program/agent', 'program/skill/a', 'program/agent/A', 'program/agent/..', 'program/agent/a/b', 'program/agent/-a', `program/agent/${'a'.repeat(101)}`])('and nothing else: %s', (rest) => {
    expect(matchStudioRoute(`projects/${PROJECT}/${rest}`)).toEqual({ page: 'notFound' })
  })
  test('the project keeps its own pages', () => {
    expect(matchStudioRoute(`projects/${PROJECT}/picture`)).toMatchObject({ page: 'project', view: 'picture' })
    expect(matchStudioRoute('projects/7/program/agent/a')).toEqual({ page: 'notFound' })
  })
})

describe('where it works', () => {
  const [real, tests] = [place(), place({ area: 'support-test', isTest: true })]
  test('the address of the page chooses, and without it the first one', () => {
    expect(placeIn([real, tests], null)).toBe(real)
    expect(placeIn([real, tests], keyOfPlace(tests))).toBe(tests)
    expect(placeIn([real, tests], 'something.else')).toBe(real)
    expect(placeIn([real, tests], NEWEST)).toBeNull()
    expect(placeIn([], keyOfPlace(real))).toBeNull()
  })
  test('an address that a person types', () => {
    for (const [typed, address] of [[' https://agents.acme.test/ ', 'https://agents.acme.test'], ['http://127.0.0.1:4300', 'http://127.0.0.1:4300'], ['https://acme.test/agents//', 'https://acme.test/agents']] as const) expect(addressTyped(typed)).toBe(address)
    for (const wrong of ['', 'agents.acme.test', 'ftp://acme.test', 'javascript:alert(1)', 'https://kim:secret@acme.test', 'https://acme.test?key=1', 'https://acme.test/#a', 'https://']) expect([wrong, addressTyped(wrong)]).toEqual([wrong, null])
    expect(['finance', 'finance-2', '', 'Finance', '2nd', 'a b', '-a', 'a'.repeat(64)].map(isArea)).toEqual([true, true, false, false, false, false, false, false])
  })
})

describe('what the example is made of', () => {
  test('the parts that the area has, and what is open there', () => {
    const { known, of } = AGENT
    expect(codeFactsOf(known, of, at())).toMatchObject({ hasChat: true, hasFiles: true, a2a: { isPartOn: true, isOpen: false, address: null, card: null }, tool: 'https://agents.acme.test/api/v1/areas/support/agents/helpdesk/refunds/mcp' })
    expect(codeFactsOf(known, of, at({ programs: { has: [], open: [] } }))).toMatchObject({ hasChat: false, hasFiles: false, a2a: { isPartOn: false } })
    // where nobody has said it, the example shows how it will be
    expect(codeFactsOf(known, of, at({ programs: null }))).toMatchObject({ hasChat: true, hasFiles: true, a2a: { isPartOn: true, isOpen: true, address: 'https://agents.acme.test/a2a/support/refunds' } })
    const open = codeFactsOf(known, of, at({ programs: { has: ['a2a'], open: [{ kind: 'workflow', name: 'refunds', address: 'other' }, { kind: 'agent', name: 'refunds', address: 'give-back' }] } }))
    expect(open.a2a).toEqual({ isPartOn: true, isOpen: true, address: 'https://agents.acme.test/a2a/support/give-back', card: 'https://agents.acme.test/a2a/support/give-back/.well-known/agent-card.json' })
  })
  test('the page of the Console with the same choice', () => {
    const chosen = { way: 'wait', language: 'java', shell: 'powershell', workflow: null } as const
    expect(consolePageOf(at(), AGENT.of, chosen)).toStartWith('https://agents.acme.test/areas/support/agents/helpdesk/refunds/code?')
    expect(consolePageOf(at(), { kind: 'workflow', package: 'helpdesk', name: 'give-back' }, chosen)).toStartWith('https://agents.acme.test/areas/support/starts/helpdesk.give-back/code?')
    expect(new URL(consolePageOf(at(), AGENT.of, chosen)).searchParams.get('way')).toBe('wait')
  })
})

describe('the page', () => {
  test('shows for each way and each language the example, or why there is none and what to do', () => {
    const ones = [AGENT, ...Object.keys(everything.workflows).slice(0, 6).map((name) => of(everything, 'workflow', name)), ...Object.keys(everything.agents).slice(0, 3).map((name) => of(everything, 'agent', name))]
    const seen = new Set<string>()
    for (const one of ones) {
      for (const way of CODE_WAYS) {
        for (const language of CODE_LANGUAGES) {
          const code = readyCode(codeFactsOf(one.known, one.of, at()), { way, language, shell: 'sh' })
          const html = show(one, `way=${way}&in=${language}&shell=sh`)
          seen.add(code.kind === 'code' ? 'code' : code.why)
          expect([way, language, exampleOf(html)]).toEqual([way, language, code.kind === 'code' ? `${way} ${language}` : code.why])
          expect(html).not.toMatch(/studio\.useIt|undefined|\[object/)
          expect(html.match(/<input type="radio"[^>]*checked=""[^>]*data-use-it-way="([^"]*)"/)?.[1] ?? /data-use-it-way="([^"]*)"/.exec(html.match(/<input[^>]*checked=""[^>]*>/)![0])![1]).toBe(way)
        }
      }
    }
    expect(seen.has('code') && seen.has('not_open') && seen.size > 3).toBe(true)
  })
  test('leads to the Console where Studio knows it, and says where it is there where it does not', () => {
    const known = show(AGENT, 'way=mcp&in=python')
    expect(known).toContain('href="https://agents.acme.test/areas/support/agents/helpdesk/refunds/code?')
    expect(known).toMatch(/target="_blank" rel="noreferrer noopener"/)
    expect(known).not.toContain('data-use-it-made-up')
    const typed = show(AGENT, 'way=stream&in=python', at({ programs: null }), false)
    expect(typed).not.toContain('data-use-it-console')
    expect(typed).toContain('data-use-it-no-console')
    expect(show(AGENT, 'way=stream&in=python', at({ address: EXAMPLE_ADDRESS, programs: null }), false)).toContain('data-use-it-made-up')
  })
  test('says that the address over A2A is the usual one while nobody has said it', () => {
    const open = { has: ['a2a', 'chat'], open: [{ kind: 'agent', name: 'refunds', address: 'give-back' }] } as CalledAt['programs']
    expect(show(AGENT, 'way=stream&in=python', at({ programs: null }), false)).toContain('data-use-it-expected')
    expect(show(AGENT, 'way=mcp&in=python', at({ programs: null }), false)).not.toContain('data-use-it-expected')
    const said = show(AGENT, 'way=stream&in=python', at({ programs: open }))
    expect(said).not.toContain('data-use-it-expected')
    expect(said).toContain('/a2a/support/give-back')
  })
  test('never holds a key, and names what the key has to be allowed', () => {
    const html = show(AGENT, 'way=stream&in=curl', at({ programs: null }), false)
    expect(html).not.toMatch(/nxa_|ngp_|eyJ/)
    expect(html).toContain(t('studio.useIt.key.area', { area: 'support' }))
    expect(html).toContain('talk with “')
  })
  test('names from a file are text, whatever they hold', () => {
    const nasty = { ...AGENT, known: { ...AGENT.known, title: '<img src=x onerror=alert(1)>', packageTitle: '"><script>' } }
    expect(show(nasty, 'way=mcp&in=curl')).not.toMatch(/<(img|script)\b/)
  })
})
