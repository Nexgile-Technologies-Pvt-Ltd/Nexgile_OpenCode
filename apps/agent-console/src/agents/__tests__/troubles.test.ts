import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { PAGES } from '../../pages/index.ts'
import { LANGUAGES, textsOf } from '../../i18n/all.ts'
import { pageOf, titleOf, TROUBLES } from '../troubles.ts'

test('each trouble has a title of its own in each language, and one that nobody knows here is shown with its code', () => {
  for (const language of LANGUAGES) {
    const { t } = textsOf(language)
    expect(new Set(TROUBLES.map((code) => t(titleOf(code)))).size).toBe(TROUBLES.length)
    expect(t(titleOf('moon.full'), { code: 'moon.full' })).toContain('moon.full')
    expect(t(titleOf('constructor'), { code: 'constructor' })).toContain('constructor')
  }
})

test('each entry that the Runtime writes has a title here, so nobody reads a code', () => {
  const sources = ['packages', 'apps'].map((folder) => resolve(import.meta.dir, `../../../../../${folder}/agent-runtime/src`)).flatMap((root) => readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((path) => path.endsWith('.ts') && !/__tests__|^(testing|telemetry)\W/.test(path)).map((path) => readFileSync(join(root, path), 'utf8')).filter((source) => /rouble/.test(source)))
  const namesIn = (source: string) => [...source.matchAll(/const ([A-Z_]+)(?:: \w+)? = '([a-z_]+\.[a-z_]+)'/g)].map(([, name, code]) => [name!, code!] as const)
  const named = new Map(sources.flatMap(namesIn))
  // `code: 'a.b'`, `code: NAME`, and one of two: `code: isIt ? NAME : OTHER`
  const written = new Set(sources.flatMap((source) => [...source.matchAll(/\bcode: ?(?:[^,}'?]+\? ?)?((?:(?:'[a-z_]+\.[a-z_]+'|[A-Z_]+\b)(?: : )?)+)/g)].flatMap(([, codes]) => codes!.split(' : ')).flatMap((code) => (code.startsWith("'") ? code.slice(1, -1) : (named.get(code) ?? [])))))
  expect(written.size).toBeGreaterThan(30)
  // and what stands there as long as it is so: `settleTroubles(tx, 'a.b', …)`, `settleTroubles(tx, NAME, …)`, with the name as this file has it
  const settled = new Set(sources.flatMap((source) => {
    const here = new Map([...named, ...namesIn(source)])
    return [...source.matchAll(/\bsettleTroubles\(tx, (?:'([a-z_]+\.[a-z_]+)'|([A-Z_]+)\b)/g)].flatMap(([, code, name]) => code ?? here.get(name!) ?? [])
  }))
  expect(settled.size).toBeGreaterThan(15)
  expect([...written, ...settled, 'outside.closed', 'outside.not_delivered'].filter((code) => !(TROUBLES as readonly string[]).includes(code))).toEqual([])
})

test('the guide says of each one when it goes away, or that it stays until somebody has seen it', () => {
  const guide = readFileSync(resolve(import.meta.dir, '../../../../../docs/agents/problems.md'), 'utf8')
  const rows = (from: string, to: string) => guide.slice(guide.indexOf(from), guide.indexOf(to)).split('\n').filter((line) => line.startsWith('| `'))
  const codesIn = (lines: string[]) => lines.flatMap((line) => [...line.split(' | ')[0]!.matchAll(/`([a-z0-9_.]+)`/g)].map(([, code]) => code!))
  const [goes, stays] = [codesIn(rows('## What goes away by itself', '## What stays')), codesIn(rows('## What stays', '## For developers'))]
  expect([...goes, ...stays].toSorted()).toEqual([...TROUBLES].toSorted())
})

test('the page on which it is repaired is one of the Console', () => {
  const page = (code: string, about: Record<string, string> = {}) => pageOf({ code, about })?.parts ?? null
  for (const code of TROUBLES) expect([undefined, ...PAGES.map(({ path }) => path)]).toContain(page(code)?.[0])
  expect(page('release.taken_back', { release: 'r1' })).toEqual(['releases', 'r1'])
  expect(page('release.refused', { file: 'a.tar.gz' })).toEqual(['releases'])
  expect(page('record.wrong', { run: 'run-1' })).toEqual(['runs', 'run-1'])
  expect([page('tries.asks', { run: 'run-1', trigger: 'a.b.c' }), page('tries.over', { run: 'run-1' })]).toEqual([['runs', 'run-1'], ['runs', 'run-1']])
  expect(page('model.not_allowed')).toEqual(['models'])
  expect([page('record.wrong'), page('mail.not_sent'), page('secret.unreadable')]).toEqual([null, null, null])
  // whoever gets no email stands there with their address
  expect(page('mail.not_reached', { person: 'ben' })).toEqual(['access'])
  // whatever is wrong with a connection, its own page is the place, also when only its new secret does not work
  for (const code of ['connection.refused', 'connection.secret_ends', 'connection.certificate_ends', 'connection.account', 'connection.day_used_up', 'worker.missing']) expect(page(code, { connection: 'crm' })).toEqual(['connections', 'all', 'crm'])
  expect(page('secret.new_refused', { secret: 'crm' })).toEqual(['connections', 'all', 'crm'])
  // what a rule for texts found stands in the runs, and where only texts of other programs were not let in there is no run
  expect(pageOf({ code: 'content.rule', about: { what: 'own', rule: 'Discounts & more' } })).toEqual({ parts: ['runs'], query: 'rule=own%2FDiscounts+%26+more', text: 'problems.to.runs' })
  // one with a name of its own has a page of its own
  // what ends by itself, and no connection to a system has
  expect([page('channel.certificate_ends', { channel: 'teams' }), page('model.certificate_ends', { connection: 'azure' }), pageOf({ code: 'settings.ends_soon', about: { setting: 'signIn.clientSecret' } })]).toEqual([['channels'], ['models'], null])
  expect(pageOf({ code: 'event_address.certificate_ends', about: { trigger: 'loans.orders', certificate: 'shop.example' } })).toMatchObject({ parts: ['starts', 'systems'], open: 'loans.orders' })
  expect(page('secret.renew_soon', { named: 'shop-key', days: '7' })).toEqual(['secrets', 'shop-key'])
  expect([pageOf({ code: 'connection.refused', about: { connection: 'crm' } })?.feature, pageOf({ code: 'tools.changed', about: { connection: 'crm' } })?.feature]).toEqual(['connections', undefined])
  expect([page('alert.not_sent', { alert: 'runs-fail' }), pageOf({ code: 'alert.not_sent', about: {} })?.feature]).toEqual([['alerts'], 'alerts'])
  expect([page('outside.not_asked', { why: 'domain', domain: 'weber.test' }), page('outside.not_asked', { why: 'account' }), page('outside.closed')]).toEqual([['outside'], null, null])
  expect([page('budget.near'), page('budget.used_up')]).toEqual([['limits'], ['limits']])
  expect([page('public.agent_gone', { name: 'help' }), pageOf({ code: 'a2a.agent_gone', about: { address: 'desk' } }), page('alert.subject_gone', { alert: 'away' })]).toEqual([['public-agents'], { parts: ['connections'], query: 'list=agents', text: 'problems.to.offers', feature: 'a2a' }, ['alerts']])
  // that of an agent for people without an account is no budget of the page "Limits"
  expect([page('budget.near', { budget: 'public:help' }), page('budget.used_up', { budget: 'public-holidays' })]).toEqual([['public-agents'], ['limits']])
  expect([page('map.stopped'), page('tools.changed'), page('start.refused'), page('pages.nobody'), page('key.ends_soon'), page('release.key_ends_soon')]).toEqual([['sources'], ['tools'], ['starts'], ['pages'], ['access'], ['releases']])
})
