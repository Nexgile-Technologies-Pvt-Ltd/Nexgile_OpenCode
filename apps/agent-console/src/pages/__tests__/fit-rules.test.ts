/** The rules about what agents speak, and about texts without sense (GRD-5), in words. In the browser: apps/agent-console/e2e/package-rules.e2e.ts. */
import { expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { heldAs, saysIn, type TopicList } from '../FitRules.tsx'
import type { Content, Place } from '../kinds.ts'
import { linesOfPackage } from '../PackageRules.tsx'

const EVERYWHERE: Place[] = ['input', 'from_outside', 'to_model', 'to_system']
const LIST: TopicList = { topics: [{ name: 'Parcels', about: 'Where a parcel is.', examples: [] }, { name: 'Invoices', about: 'What a bill says.', examples: ['Is it paid?'] }], sure: 'usual', several: 'allowed_part', then: 'say', says: null, away: 'go_on' }
const OF: NonNullable<Content['packages']>[number] = { name: 'a', title: 'A', version: '1.0.0', data: [], own: [], topics: [], harm: [], ordersWait: false, hiddenAs: { date: null, link: null }, onlyTopics: [], sense: null, severity: { then: [], of: [] }, judged: { questions: [], own: [] }, waits: null }

test('what a package adds: its topics in one line, and texts without sense in another', () => {
  const lines = linesOfPackage(textsOf('en'), { ...OF, onlyTopics: [{ ...LIST, says: { any: 'I help with parcels.' } }], sense: { least: '0.95', then: 'refuse', says: null } }, EVERYWHERE)
  expect(lines).toMatchObject([
    { what: 'Its agents speak about these topics alone: Parcels, Invoices', places: null, then: 'content.fit.say', look: 'ask' },
    { what: 'Random letters, broken letters, the same again and again, and rows of signs or small pictures, from 95% sure.', about: '', places: null, then: 'content.fit.refuse', look: 'refuse' },
  ])
  expect(lines[0]!.about).toEndWith('It says: “I help with parcels.”')
  expect(linesOfPackage(textsOf('de'), { ...OF, sense: { least: '0.8', then: 'ask_again', says: null } }, EVERYWHERE)[0]!.what).toContain('ab 80\u00A0% Sicherheit')
})

test('each choice has its sentence, in both languages', () => {
  for (const language of ['en', 'de'] as const) {
    const words = (more: Partial<TopicList>) => heldAs(textsOf(language), { ...LIST, ...more })
    const all = [words({}), words({ sure: 'loose' }), words({ sure: 'strict' }), words({ several: 'refuse' }), words({ away: 'wait' })]
    expect(new Set(all.map(String)).size).toBe(all.length)
  }
})

test('what a person reads: one text for all, or each language by its name', () => {
  expect(saysIn(textsOf('en'), null)).toEqual([])
  expect(saysIn(textsOf('en'), { any: 'Hello' })).toEqual(['It says: “Hello”'])
  expect(saysIn(textsOf('en'), { de: 'Hallo', any: 'Hello' })).toEqual(['In German it says: “Hallo”', 'In all other languages it says: “Hello”'])
  expect(saysIn(textsOf('de'), { de: 'Hallo', any: 'Hello' })).toEqual(['Auf Deutsch heißt es dann: „Hallo“', 'Auf allen anderen Sprachen heißt es dann: „Hello“'])
})
