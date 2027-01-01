/**
 * CTL-14 (#2394): what the page "Plugins" says, with the English sentences: what a plugin may do, what a new version changes, what holds, and why something was
 * refused. The page with the real API: `apps/web/e2e/plugins.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { ORG_PLUGIN_STANDINGS, type OrgPlugin, OrgPlugin as OrgPluginSchema, PlatformApiError, PLUGIN_TROUBLES, PLUGINS_ALLOWED, type PluginBrings, type PluginChanges } from '@nexgile/platform-client'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { ALLOWED_KEYS, bringsGroups, bringsParts, changesWords, isChangedMeanwhile, needsSomebody, PLACE_PROBLEM_KEYS, placeWords, pluginProblem, shortPlace, STANDING_KEYS, STANDING_TONES, TROUBLE_KEYS, versionWords, wholeWords } from '../pages/plugins/model'
import { Brings, Changes, PlaceProblem, StandingPill } from '../pages/plugins/parts'

const t = en as never
const AT = '2027-01-01T09:00:00.000Z'
const nothing: PluginBrings = { hooks: [], commands: [], agents: [], skills: [], sources: [], addresses: [], programs: [], scripts: [], binaries: [], instructs: false, more: 0 }
const brings = (more: Partial<PluginBrings>): PluginBrings => ({ ...nothing, ...more })
const changes = (added: Partial<PluginBrings>, gone: Partial<PluginBrings> = {}, files = { added: 0, gone: 0, changed: 1 }): PluginChanges => ({ added: brings(added), gone: brings(gone), files })
const hook = { event: 'PostToolUse', when: 'Edit', runs: 'node hooks/tell.js' }
const plugin = (more: Partial<OrgPlugin> = {}): OrgPlugin => OrgPluginSchema.parse({
  id: '0198c0de-0000-7000-8000-000000000001', name: 'ticket-helper', description: '', standing: 'recommended', from: { kind: 'file', name: 'ticket-helper.zip' }, used: { number: 1, version: '1.1.2' }, news: null, problem: null, troubles: 0, revision: 1,
  updatedAt: AT, updatedBy: null, ...more,
})

describe('what a plugin may do', () => {
  test('a new version says it as the target does', () => {
    expect(changesWords(changes({ hooks: [hook], addresses: ['api.tickets.test'] }), t, 'en')).toBe('New: 1 hook, address api.tickets.test')
    expect(changesWords(changes({ commands: ['close'] }, { hooks: [hook, hook] }), t, 'en')).toBe('New: 1 command · Gone: 2 hooks')
    expect(changesWords(changes({}, {}, { added: 1, gone: 0, changed: 2 }), t, 'en')).toBe('It can do nothing new. 3 files are different.')
  })

  test('what can do the most stands first; of many names two stand there and the rest is counted', () => {
    const all = brings({
      hooks: [hook, hook], programs: ['node', 'gh', 'jq'], addresses: ['a.test', 'b.test', 'c.test', 'd.test'], sources: [{ name: 'tickets', kind: 'address', reaches: 'https://a.test/mcp' }], instructs: true, commands: ['one'], agents: ['two', 'three'],
      skills: ['four'], binaries: ['x.wasm'], scripts: ['run.sh', 'go.sh'],
    })
    expect(bringsParts(all, t)).toEqual([
      '2 hooks', 'programs node, gh and 1 more', 'addresses a.test, b.test and 2 more', '1 source', 'words for the agent', '1 command', '2 agents', '1 skill', '1 file that nobody can read', '2 scripts',
    ])
    expect(bringsGroups(all, t).map(({ key, rows }) => [key, rows.length])).toEqual([['hooks', 2], ['sources', 1], ['addresses', 4], ['programs', 3], ['commands', 1], ['agents', 2], ['skills', 1], ['scripts', 2], ['binaries', 1]])
    expect(bringsGroups(brings({ hooks: [hook, { ...hook, when: null }] }), t)[0]!.rows).toEqual([{ text: hook.runs, about: 'At PostToolUse, for Edit' }, { text: hook.runs, about: 'At PostToolUse' }])
    expect(bringsGroups(brings({ commands: ['close', '/open'] }), t)[0]!.rows.map(({ text }) => text)).toEqual(['/close', '/open'])
  })

  test('one that does nothing by itself says so, and every field of what it brings is told', () => {
    expect(wholeWords(changes({}), t, 'en')).toBe('Nothing in its files does anything by itself.')
    expect(wholeWords(changes({ instructs: true }), t, 'en')).toBe('Words for the agent')
    for (const field of Object.keys(nothing) as Array<keyof PluginBrings>) {
      if (field === 'more') continue
      const one = brings({ [field]: field === 'instructs' ? true : field === 'hooks' ? [hook] : field === 'sources' ? [{ name: 's', kind: 'program', reaches: 'node' }] : ['x'] })
      expect([field, bringsParts(one, t).length]).toEqual([field, 1])
      expect([field, textOf(render(<Brings brings={one} name="all" />))]).not.toEqual([field, en('web.settings.plugins.brings.nothing')])
    }
  })

  test('what stands in its files is shown as text, a long list begins closed, and what was left out is counted', () => {
    const html = render(<Brings brings={brings({ hooks: [{ event: 'Stop', when: null, runs: '<b>rm -rf</b> & more' }], commands: Array.from({ length: 11 }, (_, n) => `c${n}`), more: 4 })} name="all" />)
    expect(html).toContain('&lt;b&gt;rm -rf&lt;/b&gt; &amp; more')
    expect(html).not.toContain('<b>')
    expect(html).toMatch(/<details[^>]*><summary[^>]*>3 more<\/summary>/)
    expect(textOf(html)).toContain('4 entries more than can be shown here.')
  })

  test('the dialog of a new version shows what is new, what is gone, and the files', () => {
    const words = textOf(render(<Changes changes={changes({ hooks: [hook] }, { addresses: ['old.test'] }, { added: 1, gone: 2, changed: 3 })} />))
    for (const one of ['What is new', hook.runs, 'What is gone', 'old.test', 'Files: 1 new, 3 different, 2 gone.']) expect(words).toContain(one)
    expect(textOf(render(<Changes changes={changes({})} />))).toContain('It can do nothing that the version in use cannot do.')
  })
})

describe('what holds', () => {
  test('each has its words and its colour, and what waits is told apart from what is allowed', () => {
    const names = [...ORG_PLUGIN_STANDINGS, null].map((standing) => textOf(render(<StandingPill standing={standing} />)))
    expect(names).toEqual(['For everybody', 'Recommended', 'Allowed', 'Forbidden', 'Waits for you'])
    expect(new Set(Object.values(STANDING_TONES)).size).toBe(5)
    for (const { name, hint } of [...Object.values(STANDING_KEYS), ...Object.values(ALLOWED_KEYS)]) for (const key of [name, hint]) expect(en(key)).not.toContain('web.')
    expect(PLUGINS_ALLOWED.map((one) => en(ALLOWED_KEYS[one].name))).toEqual(['All', 'Only the list', 'None'])
  })

  test('a version without a name is known by its number', () => {
    expect([versionWords({ version: '1.2.0', number: 3 }, t), versionWords({ version: null, number: 3 }, t)]).toEqual(['1.2.0', 'version 3'])
  })

  test('where it comes from', () => {
    expect([
      placeWords({ kind: 'file', name: 'a.zip' }, t), placeWords({ kind: 'repository', address: 'https://github.com/acme/plugins', ref: 'next', path: 'tickets' }, t), placeWords({ kind: 'repository', address: 'https://git.acme.test/team/plugins.git', ref: null, path: '' }, t),
      placeWords({ kind: 'marketplace', id: plugin().id, name: 'acme-plugins', address: 'https://github.com/acme/plugins' }, t), placeWords({ kind: 'nowhere', address: null }, t), placeWords({ kind: 'nowhere', address: 'https://github.com/acme/bad' }, t),
    ]).toEqual([
      'It comes from the file a.zip.', 'It comes from the repository acme/plugins@next, tickets.', 'It comes from the repository git.acme.test/team/plugins.', 'It comes from the marketplace acme-plugins.', 'Only its name is known.', 'Its name is known, and its address: acme/bad.',
    ])
    expect(shortPlace('https://github.com/acme/plugins')).toBe('acme/plugins')
  })

  test('somebody is needed for a version that waits, a place that cannot be read and a workspace with trouble, and never for one that is forbidden', () => {
    const news = { number: 2, version: '1.2.0', changes: changes({}), risky: 0 }
    const problem = { code: 'gone' as const, words: '', at: AT }
    expect([plugin(), plugin({ news }), plugin({ problem }), plugin({ troubles: 2 }), plugin({ news, problem, troubles: 2, standing: 'forbidden' })].map(needsSomebody)).toEqual([false, true, true, true, false])
    for (const key of [...PLUGIN_TROUBLES.map((one) => TROUBLE_KEYS[one]), ...Object.values(PLACE_PROBLEM_KEYS)]) expect(en(key, { when: 'now' })).not.toContain('web.')
    expect(textOf(render(<PlaceProblem problem={{ code: 'refused', words: 'The name is another one.', at: AT }} />))).toMatch(/^What stands at its address cannot be taken\. Looked at .+\. The reason: The name is another one\.$/)
  })
})

describe('why something was refused', () => {
  const refused = (status: number, code: string, details: Record<string, unknown>) => pluginProblem(new PlatformApiError({ status, code: code as never, message: 'No.', details, requestId: plugin().id }))
  const said = ({ key, values }: { key: string; values?: Record<string, string | number> }) => en(key, values)

  test('every reason of the platform has a sentence of its own', async () => {
    const source = await Promise.all(['org-plugins/service.ts', 'org-plugins/places.ts'].map((file) => Bun.file(new URL(`../../../../platform-api/src/modules/${file}`, import.meta.url)).text()))
    const reasons = new Set(source.flatMap((text) => [...text.matchAll(/(?:conflict\(|reason: )'([a-z_]+)'/g)].map(([, one]) => one!)))
    for (const one of ['person_needed', 'no_plugin', 'name']) reasons.delete(one) // for programs only, and the two of `rule`
    expect([...reasons].sort()).toEqual(['already_there', 'marketplace_forbidden', 'name_taken', 'no_marketplace', 'no_source', 'no_version', 'version_conflict', 'version_needed'])
    const sentences = [...reasons].map((reason) => said(refused(409, 'conflict', { reason })))
    expect(new Set(sentences).size).toBe(sentences.length)
    for (const one of sentences) expect(one).not.toMatch(/web\.|\{\{/)
  })

  test('what keeps files from being a plugin names the file and the limits', async () => {
    const bundle = await Bun.file(new URL('../../../../../packages/shared/src/plugins/bundle.ts', import.meta.url)).text()
    const rules = [...bundle.match(/readonly reason: ([^,]+),/)![1]!.matchAll(/'([a-z_]+)'/g)].map(([, one]) => one!)
    expect(rules.length).toBeGreaterThan(6)
    for (const rule of [...rules, 'secret']) expect(said(refused(422, 'bundle_invalid', { rule, file: 'hooks/a.sh' }))).not.toMatch(/web\.|\{\{/)
    expect(said(refused(422, 'bundle_invalid', { rule: 'secret', file: 'config.json' }))).toContain('“config.json”')
    expect(said(refused(422, 'bundle_invalid', { rule: 'too_large' }))).toContain('50 MB')
    expect(said(refused(422, 'bundle_invalid', { rule: 'too_many_files' }))).toContain('2,000 files')
    expect(said(refused(413, 'payload_too_large', {}))).toContain('50 MB')
  })

  test('a full list, somebody who was faster, and everything else', () => {
    expect(said(refused(409, 'limit_reached', { limit: 'org_plugins' }))).toBe('The list can have at most 1,000 plugins. Remove one that nobody needs.')
    expect(said(refused(409, 'limit_reached', { limit: 'org_plugin_marketplaces' }))).toContain('50 marketplaces')
    expect(isChangedMeanwhile(new PlatformApiError({ status: 409, code: 'conflict', message: '', details: { reason: 'version_conflict', currentVersion: 2 }, requestId: plugin().id }))).toBe(true)
    expect(refused(429, 'rate_limited', {}).retryAfterSeconds).toBeGreaterThan(0)
  })
})
