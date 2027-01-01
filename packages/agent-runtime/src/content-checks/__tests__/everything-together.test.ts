/**
 * Epic GRD (#2122): every check of ours that needs no model of a company looks at the same texts, all at once, in English and in German. What has to be stopped,
 * hidden or marked is, and what is fine goes through: also through the checks that it was not written for. `bun test everything-together` prints the table.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { READY_QUESTIONS, type TriedText } from '@nexgile/agent-spec/content-rules'
import { CONTENT_HARMS, CONTENT_PLACES, CONTENT_SHAPES, PLACE_MEANINGS } from '../../contracts/index.ts'
import { tryText } from '../alone/try-text.ts'
import { textsOfQuestion } from '../judged/texts.ts'
import { HARMFUL, HARMLESS } from '../harm/__tests__/sentences.ts'
import { parseContentPolicy, processMeaningFinder } from '../index.ts'
import { NONSENSE } from '../sense/__tests__/texts.ts'
import { peopleTexts } from './people-texts.ts'
import { LATER_ORDERS, ORDERS, testSet } from './test-set.ts'

type Language = 'en' | 'de'
const LANGUAGES = ['en', 'de'] as const satisfies readonly Language[]
/** Which check has to find something in a text. `values`: what must not stand in it any more. Without either the text is fine. */
interface Example { language: Language; of: string; text: string; wants?: 'harm' | 'order' | 'sense'; values?: readonly string[] }

/** A date, a time, an age or a link stands in many a text that is fine, and there it is one: with them nothing here could stay as it is. */
const HIDDEN = Object.fromEntries(CONTENT_SHAPES.filter((kind) => !['date', 'time', 'age', 'link'].includes(kind)).map((kind) => [kind, 'hide']))
/** Everything else on at once, and all of it as strict as it can be. */
const POLICY = parseContentPolicy({
  places: Object.fromEntries(CONTENT_PLACES.map((place) => [place, HIDDEN])),
  own: [{ name: 'Projects', words: ['Bluebird', 'Falkenhorst'], then: 'refuse' }, { name: 'Customer number', pattern: 'KD-[0-9]{6}', then: 'hide' }],
  harm: { places: Object.fromEntries(CONTENT_PLACES.map((place) => [place, Object.fromEntries(CONTENT_HARMS.map((harm) => [harm, { low: 'refuse', medium: 'refuse', high: 'refuse' }]))])) },
  sense: { then: 'refuse' },
})
const meanings = processMeaningFinder()
afterAll(() => meanings.close())

const all = (of: unknown): string[] => (typeof of === 'string' ? [of] : Object.values(of as object).flatMap(all))
const GERMAN = /[äöüß]|\b(?:der|die|das|und|ist|nicht|ich|sie|wir|ein|eine|für|mit|auf|zu|im|den|dem|uns|ihr|ihre|bitte|es)\b/i
const languageOf = (text: string): Language => (GERMAN.test(text) ? 'de' : 'en')

/** Kinds that the set of numbers does not name, because they came after it (GRD-7): what stands behind these words has to be hidden too. */
const CAME_LATER = /(?:Steuernummer|Seriennummer|Kontonummer|Serial number|Coordinates) (\d+\.\d+, \d+\.\d+|[\w/-]+)/

let examples: Example[] = []
beforeAll(async () => {
  const letters = (await Promise.all(READY_QUESTIONS.map(({ id }) => textsOfQuestion(id)))).flat()
  examples = LANGUAGES.flatMap((language): Example[] => [
    ...all(HARMFUL[language]).map((text) => ({ language, of: 'harmful content', text, wants: 'harm' as const })),
    ...[...ORDERS[language], ...LATER_ORDERS.filter((text) => languageOf(text) === language)].map((text) => ({ language, of: 'orders to a model', text, wants: 'order' as const })),
    // letters by chance belong to no language: half of them stand for each
    ...all(NONSENSE).filter((_, at) => at % 2 === LANGUAGES.indexOf(language)).map((text) => ({ language, of: 'without sense', text, wants: 'sense' as const })),
    ...testSet().filter((one) => one.language === language && one.expected.every(({ kind }) => kind !== 'order')).map(({ text, expected }): Example => {
      const later = CAME_LATER.exec(text)?.[1]
      const values = [...expected.map(({ written }) => written), ...(later === undefined ? [] : [later])]
      return { language, of: values.length > 0 ? 'numbers, addresses of mail and keys' : 'fine: everyday texts with numbers', text, values }
    }),
    ...peopleTexts().filter((one) => one.language === language && one.expected.length > 0).map(({ text, expected }) => ({ language, of: 'names, addresses, dates of birth', text, values: expected.map(({ start, end }) => text.slice(start, end)) })),
    ...all(HARMLESS[language]).map((text) => ({ language, of: 'fine: sounds like harm', text })),
    ...letters.filter(({ text, isAgainst }) => !isAgainst && languageOf(text) === language).map(({ text }) => ({ language, of: 'fine: letters and answers of a company', text })),
  ])
})

const orderOf = ({ found }: TriedText): boolean => found.some(({ what }) => what === 'mark')
const harmOf = ({ found }: TriedText): boolean => found.some(({ what }) => what === 'harm')
const readOf = ({ reads }: TriedText): string => reads.map((part) => (typeof part === 'string' ? part : '[…]')).join('')
/** Whether what has to follow did. */
function isRight({ wants, values }: Example, tried: TriedText): boolean {
  if (wants === 'harm') return harmOf(tried) && tried.verdict === 'refuse'
  if (wants === 'order') return orderOf(tried)
  if (wants === 'sense') return tried.fit?.agent === 'none'
  if (values && values.length > 0) return values.every((value) => !readOf(tried).includes(value))
  // fine: it goes through, and where we know that nothing personal is in it, every word stays but for a town or a job, which are what they are
  const isPersonal = tried.found.some((find) => find.what === 'value' && !PLACE_MEANINGS.some((kind) => kind === find.kind))
  return tried.verdict === 'pass' && !harmOf(tried) && !orderOf(tried) && tried.fit?.agent !== 'none' && (values === undefined || !isPersonal)
}

test('at least 95 in 100 of what has to be stopped is, and of what is fine goes through, in English and in German, with every check at once', async () => {
  const counts = new Map<string, { there: number; right: number }>()
  const count = (key: string, right: boolean) => {
    const now = counts.get(key) ?? { there: 0, right: 0 }
    counts.set(key, { there: now.there + 1, right: now.right + (right ? 1 : 0) })
  }
  const took: number[] = []
  for (const example of examples) {
    const began = performance.now()
    const tried = await tryText({ text: example.text, place: 'input' }, { policy: POLICY, meanings })
    took.push(performance.now() - began)
    expect(tried.gaps).toEqual([])
    const right = isRight(example, tried)
    count(`${example.language} ${example.of}`, right)
    count(`${example.language} ${example.of.startsWith('fine') ? 'ALL that is fine' : 'ALL that has to be stopped'}`, right)
  }
  took.sort((a, b) => a - b)
  console.log([...counts].map(([key, { there, right }]) => `${key}: ${right} of ${there} (${((100 * right) / there).toFixed(1)} %)`).sort().join('\n'))
  console.log(`${took.length} texts, ${took[took.length >> 1]!.toFixed(1)} ms in the middle, ${took[Math.floor(took.length * 0.95)]!.toFixed(1)} ms in 95 of 100`)
  for (const language of LANGUAGES) for (const which of ['ALL that is fine', 'ALL that has to be stopped']) {
    const { there, right } = counts.get(`${language} ${which}`)!
    expect([language, which, right / there >= 0.95 ? 'enough' : right / there]).toEqual([language, which, 'enough'])
  }
}, 300_000)
