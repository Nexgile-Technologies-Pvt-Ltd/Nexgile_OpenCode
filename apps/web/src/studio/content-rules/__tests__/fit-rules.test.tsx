/** "Only these topics" and "Without sense" (GRD-5): what a change writes, and the cards as somebody reads them. In the browser: apps/web/e2e/studio/only-topics.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { FIT_LIMITS, OrganizationRulesSchema, SENSE_EXAMPLES } from '@nexgile/agent-spec/content-rules'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { type FitRules, fieldsOf, leastsWith, saysOf, senseExamples, topicOf, topicProblems, withOnlyTopics, withSense, withTopic } from '../fit-rules'
import { type FitEdit, OnlyTopicsCard, SenseCard } from '../FitRules'
import { fitRulesOf, type Rules, withContent, withFit } from '../rules'

setupI18n()
const t = i18n.t.bind(i18n)
const html = (node: React.ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const plain = (shown: string) => shown.replaceAll(/<[^>]+>/g, ' ').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll(/\s+/g, ' ').trim()

const VPN = { name: 'Network', about: 'WLAN, VPN, no internet.', examples: ['VPN asks again and again'] }
const PC = { name: 'Computers', about: 'Laptops, screens, printers.' }
const NONE: FitRules = { onlyTopics: null, sense: null }

describe('what a change writes', () => {
  test('a topic is added, changed at its place, and taken away; the last one takes the rule with it', () => {
    const one = withTopic(null, VPN)(NONE)
    expect(one).toEqual({ onlyTopics: { topics: [VPN] }, sense: null })
    const two = withTopic(null, PC)(one)
    expect(withTopic('Network', { ...VPN, name: 'WLAN' })(two).onlyTopics!.topics.map(({ name }) => name)).toEqual(['WLAN', 'Computers'])
    // somebody else took it away meanwhile
    expect(withTopic('Gone', PC)(one).onlyTopics!.topics).toEqual([VPN, PC])
    expect(withTopic('Gone', null)(one)).toEqual(one)
    expect(withTopic('Network', null)(one)).toEqual(NONE)
  })
  test('one choice says only what it changes, and text that is emptied goes', () => {
    const rules = withOnlyTopics({ sure: 'strict' })(withTopic(null, VPN)(NONE))
    expect(rules.onlyTopics).toEqual({ topics: [VPN], sure: 'strict' })
    expect(withOnlyTopics({ says: undefined })({ ...rules, onlyTopics: { ...rules.onlyTopics!, says: 'Hello there' } })).toEqual(rules)
    expect(withSense({ least: '0.9' })(withSense({})(NONE)).sense).toEqual({ least: '0.9' })
    expect(withSense(null)(withSense({})(rules))).toEqual(rules)
  })
  test('in the rules of the organisation: an empty rule about sense stays, whatever else is changed', () => {
    const on = withFit(withSense({}))({ content: { places: { input: { iban: 'hide' } } } } as Rules)
    expect(on.content).toEqual({ places: { input: { iban: 'hide' } }, sense: {} })
    const later = withContent(on, { readable: ['Nexgile'] })
    expect(later.content!.sense).toEqual({})
    expect(fitRulesOf(later)).toEqual({ onlyTopics: null, sense: {} })
    expect(withFit(withSense(null))(on)).toEqual({ content: { places: { input: { iban: 'hide' } } } })
    expect(withFit(withSense(null))(withFit(withSense({}))({}))).toEqual({})
  })
  test('what the cards write is what the format takes', () => {
    const full = withSense({ least: '0.5', then: 'refuse', says: { de: 'Wie bitte?', any: 'Pardon?' } })(withOnlyTopics({ sure: 'loose', several: 'refuse', then: 'ask_again', away: 'wait', says: 'I help with these.' })(withTopic(null, VPN)(NONE)))
    expect(OrganizationRulesSchema.safeParse(withFit(() => full)({})).error).toBeUndefined()
  })
})

describe('what is wrong with a topic', () => {
  const problems = (more: object, others: string[] = []) => topicProblems(t, { ...fieldsOf(VPN), ...more }, others)
  test('nothing, with everything as long as it may be', () => {
    expect(problems({ name: 'N'.repeat(80), about: 'a'.repeat(FIT_LIMITS.about), examples: Array.from({ length: FIT_LIMITS.examples }, (_, n) => `${n}`.padEnd(FIT_LIMITS.example, 'x')).join('\n') })).toEqual({})
    expect(topicOf({ name: ' Network ', about: ' x y z ', examples: ' \n one \none\n' })).toEqual({ name: 'Network', about: 'x y z', examples: ['one'] })
  })
  test.each([
    [{ name: ' ' }, 'name'], [{ name: 'N'.repeat(81) }, 'name'], [{ name: 'a "b"' }, 'name'], [{ name: 'computers' }, 'name'], [{ about: 'ab' }, 'about'], [{ about: 'a'.repeat(FIT_LIMITS.about + 1) }, 'about'],
    [{ examples: Array.from({ length: FIT_LIMITS.examples + 1 }, (_, n) => `one ${n}`).join('\n') }, 'examples'], [{ examples: 'x' }, 'examples'], [{ examples: 'x'.repeat(FIT_LIMITS.example + 1) }, 'examples'],
  ])('%j', (more, field) => expect(Object.keys(problems(more, ['Computers']))).toEqual([field]))
})

test('the text that a person reads: one for all is a text, and more have their languages', () => {
  expect([saysOf({ any: ' Hello ' }), saysOf({ de: 'Hallo' }), saysOf({ any: 'Hello', de: ' ' }), saysOf({ any: ' ' })]).toEqual(['Hello', { de: 'Hallo' }, 'Hello', undefined])
})
test('from careful to strict more examples are stopped, and a number out of a file keeps its place', () => {
  const stopped = leastsWith('0.8').map((least) => senseExamples(least).filter(({ isStopped }) => isStopped).length)
  expect(stopped).toEqual([1, 2, 2, 3, 3, 4, 4, 4])
  expect(leastsWith('0.75')).toEqual(['0.99', '0.95', '0.9', '0.85', '0.8', '0.75', '0.7', '0.6', '0.5'])
  expect(leastsWith('0.70')).toHaveLength(8)
  expect(SENSE_EXAMPLES.filter(({ sure }) => sure === 0).length).toBeGreaterThan(1)
})

describe('the cards', () => {
  const edit: FitEdit = { place: 'test', isLocal: false, choose: () => {}, save: async () => {} }
  const topics = (rules: Partial<FitRules>, may: FitEdit | null = edit) => html(<OnlyTopicsCard rules={{ ...NONE, ...rules }} edit={may} />)
  const sense = (rules: Partial<FitRules>, may: FitEdit | null = edit) => html(<SenseCard rules={{ ...NONE, ...rules }} edit={may} />)
  test('off: what that means, and a switch', () => {
    expect(plain(topics({}))).toBe('Only these topics Off: an agent speaks about everything that its task allows.')
    expect(topics({})).toContain('role="switch" aria-checked="false"')
    expect(plain(sense({}, null))).toBe('Without sense Off Off: a text by which nobody means anything goes to the agent.')
  })
  test('the topics as a table, with every choice', () => {
    const shown = topics({ onlyTopics: { topics: [VPN, { ...PC, name: '<b>', examples: ['one', 'two', 'three', 'four'] }] } })
    expect(plain(shown)).toContain('Network WLAN, VPN, no internet. “VPN asks again and again”')
    expect(plain(shown)).toContain('2 of up to 20')
    expect(plain(shown)).toContain('<b> Laptops, screens, printers. “one” “two” 2 more')
    expect(plain(shown)).toContain('Strict Usual Loose Two topics in one text')
    expect(shown).toContain('aria-pressed="true" data-segment="usual"')
  })
  test('with 20 topics no more can be added', () => {
    const shown = topics({ onlyTopics: { topics: Array.from({ length: 20 }, (_, n) => ({ ...PC, name: `Topic ${n}` })) } })
    expect(/<button[^>]*data-rules-add[^>]*>/.exec(shown)![0]).toContain('disabled=""')
  })
  test('who only reads sees every word and changes nothing', () => {
    const shown = topics({ onlyTopics: { topics: [VPN], says: { de: 'Hallo', any: 'Hello' } } }, null) + sense({ sense: { least: '0.9', says: 'Pardon?' } }, null)
    expect(shown).not.toMatch(/<button|<select|<textarea|<input/)
    for (const words of ['Usual', 'Answer only the allowed part', 'German: Hallo', 'From 90%', 'Ask again in a friendly way', 'Pardon?']) expect(plain(shown)).toContain(words)
  })
  test('a sentence that nobody will read is not asked for', () => {
    expect(topics({ onlyTopics: { topics: [VPN], then: 'refuse' } })).not.toContain('data-rules-fit-text')
    expect(sense({ sense: { then: 'note' } })).not.toContain('data-rules-fit-text')
    expect(plain(sense({ sense: { then: 'note' } }))).toContain('noted 0.99: random letters')
  })
  test('the examples say what the slider does', () => {
    expect(plain(sense({ sense: { least: '0.5' } }))).toContain('“Ã¼ber Ã¤ltere GerÃ¤te” stopped 0.71: broken letters')
    expect(plain(sense({ sense: {} }))).toContain('“Ã¼ber Ã¤ltere GerÃ¤te” goes on 0.71')
    expect(plain(sense({ sense: {} }))).toContain('“SKU-4711/BX” fine: number of an article')
  })
})
