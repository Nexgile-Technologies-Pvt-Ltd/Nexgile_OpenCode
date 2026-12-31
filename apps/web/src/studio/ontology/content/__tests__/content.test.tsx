/** "Topics and sense" of a project (GRD-5): what a save writes into its first file, and the page as somebody finds it. In the browser: apps/web/e2e/studio/only-topics.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { type PackageFiles, readPackage } from '@nexgile/agent-spec/files'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { FitRules } from '../../../content-rules/fit-rules'
import { ContentPage, type ContentPageProps } from '../ContentPage'
import { isSame, ownRulesOf, together, unsavedOf, withOwnRules } from '../own-rules'

setupI18n()
const HEAD = 'agent-package.yaml'
const BEGIN = 'format: nexgile.agents/v1\nname: it-help\nversion: 1.0.0 # by hand\ntitle: IT help\ndescription: Helps with computers.\nowner: person:ann@acme.test\n'
const packageOf = (more = '', head = BEGIN): PackageFiles => new Map([[HEAD, new TextEncoder().encode(head + more)]])
const textOf = (files: PackageFiles) => new TextDecoder().decode(files.get(HEAD))
const write = (files: PackageFiles, rules: FitRules) => {
  const made = withOwnRules(files, readPackage(files).package.model, rules)
  if (!made.ok) throw new Error(made.problem.message)
  return made.files
}
const NONE: FitRules = { onlyTopics: null, sense: null }
const VPN = { name: 'Network', about: 'WLAN, VPN, no internet.', examples: ['VPN asks again: "and again"'] }

describe('what a save writes', () => {
  test('only the two rules, and what somebody wrote by hand stays', () => {
    const files = write(packageOf(), { onlyTopics: { topics: [VPN], sure: 'strict' }, sense: {} })
    expect(textOf(files).startsWith(BEGIN)).toBe(true)
    expect(ownRulesOf(readPackage(files).package.model)).toEqual({ onlyTopics: { topics: [VPN], sure: 'strict' }, sense: {} })
    expect(readPackage(files).problems.map(({ code }) => code)).toEqual(['missing'])
  })
  test('nothing to write, nothing is touched', () => {
    const files = packageOf('content_rules: { sense: { least: "0.9" } } # careful\n')
    expect(textOf(write(files, { onlyTopics: null, sense: { least: '0.9' } }))).toBe(textOf(files))
    expect(textOf(write(packageOf(), NONE))).toBe(BEGIN)
  })
  test('other rules of the project stay, and the last rule takes the empty place with it', () => {
    const both = packageOf('content_rules:\n  own:\n    - { name: Falcon, words: [falcon], then: hide }\n  sense: {}\n')
    expect(readPackage(both).problems.map(({ code }) => code)).toEqual(['missing'])
    const without = write(both, NONE)
    expect(textOf(without)).toContain('name: Falcon')
    expect(textOf(without)).not.toContain('sense')
    const alone = write(packageOf('content_rules:\n  sense: {}\nkeep_files: 30d\n'), NONE)
    expect(textOf(alone)).not.toContain('content_rules')
    expect(textOf(alone)).toContain('keep_files: 30d')
  })
  test('to and fro gives the same rules', () => {
    const rules: FitRules = { onlyTopics: { topics: [VPN, { name: 'Räder', about: 'Alles über Räder.' }], several: 'refuse', then: 'ask_again', says: { de: 'Nur Räder.', any: 'Wheels only.' }, away: 'wait' }, sense: { least: '0.5', then: 'note' } }
    const files = write(packageOf(), rules)
    expect(ownRulesOf(readPackage(files).package.model)).toEqual(rules)
    expect(textOf(write(write(files, NONE), rules))).toBe(textOf(files))
  })
})

test('the order of the fields is no difference, and the order of the topics is one', () => {
  expect(isSame({ topics: [{ name: 'a', about: 'b' }], sure: 'strict' }, { sure: 'strict', topics: [{ about: 'b', name: 'a' }] })).toBe(true)
  expect(isSame({ topics: [1, 2] }, { topics: [2, 1] })).toBe(false)
  expect(isSame(null, {})).toBe(false)
})
describe('what one person has changed and what others saved meanwhile', () => {
  const was: FitRules = { onlyTopics: { topics: [VPN] }, sense: {} }
  const is: FitRules = { ...was, sense: { least: '0.9' } }
  test('nothing changed: what the project says', () => {
    expect(together(null, was)).toEqual({ rules: was, isChanged: false, isMoved: false })
    expect(together({ was, is: was }, NONE)).toEqual({ rules: NONE, isChanged: false, isMoved: false })
  })
  test('the other part of somebody else is kept, and never written over', () => {
    const theirs = { ...was, onlyTopics: { topics: [VPN], sure: 'strict' as const } }
    expect(together({ was, is }, theirs)).toEqual({ rules: { ...theirs, sense: { least: '0.9' } }, isChanged: true, isMoved: false })
  })
  test('the same part: the person hears of it, unless both chose the same', () => {
    expect(together({ was, is }, { ...was, sense: { then: 'refuse' } })).toEqual({ rules: is, isChanged: true, isMoved: true })
    expect(together({ was, is }, { ...was, sense: null })).toMatchObject({ isMoved: true })
    expect(together({ was, is }, is)).toEqual({ rules: is, isChanged: false, isMoved: false })
  })
})
test('the server gets both parts, also the one that is off', () => expect(unsavedOf({ onlyTopics: null, sense: {} })).toEqual({ only_topics: null, sense: {} }))

describe('the page', () => {
  const props = (files: PackageFiles, more: Partial<ContentPageProps> = {}): ContentPageProps => ({
    client: { call: () => new Promise<never>(() => {}) }, org: { orgId: 'o', slug: 'acme' }, project: { id: 'p' } as ContentPageProps['project'], version: 3, files, read: readPackage(files), mayEdit: true, onReload: async () => {}, children: <nav>lists</nav>, ...more,
  })
  const page = (files: PackageFiles, more: Partial<ContentPageProps> = {}) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><ContentPage {...props(files, more)} /></I18nextProvider>)
  const RULES = 'content_rules:\n  only_topics: { topics: [{ name: Network, about: "WLAN, VPN." }] }\n'
  test('three cards, and nothing to save', () => {
    const shown = page(packageOf(RULES))
    expect([...shown.matchAll(/data-rules-card="([^"]+)"/g)].map(([, name]) => name)).toEqual(['only-topics', 'sense', 'talk-to-try'])
    expect(shown).toContain('Network')
    expect(shown).not.toContain('data-content-unsaved')
    expect(shown).not.toMatch(/studio\.[a-z]|\{\{|undefined/)
  })
  test('who may not change the project can read the rules and try them', () => {
    const shown = page(packageOf(RULES), { mayEdit: false })
    expect(shown).toContain('Network')
    expect(shown).toContain('data-try-send')
    expect(shown.match(/<button/g)!.length).toBeLessThan(page(packageOf(RULES)).match(/<button/g)!.length)
    expect(shown).not.toContain('role="switch"')
  })
  test('a first file that cannot be read is said, with the way to it, and nothing can be changed over it', () => {
    const shown = page(packageOf('content_rules: [\n'))
    expect(shown).toContain('data-content-broken')
    expect(shown).not.toContain('role="switch"')
  })
})
