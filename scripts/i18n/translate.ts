/**
 * EVR-5: translates the texts of the app (docs/translations.md).
 *
 *   bun run i18n:translate de                 what is missing in German, and what was made from an English text that has changed
 *   bun run i18n:translate all                the same for every language
 *   bun run i18n:translate de --dry-run       only says how many texts that are
 *   bun run i18n:translate de --second-look   reads every text of German again and repairs it (it also does so for what it has just translated)
 *
 * `--model` and `--look-with` choose the models, `--limit <n>` stops after n texts, `--keys <pattern>` takes only some, `--again` translates them from nothing, also when nothing changed.
 *
 * A text goes to the model with its key, the file it stands in and the terms of `terms.json`. What comes back is held to its English text by `translation-check.ts`; what is
 * wrong goes back with the reason, three times, and is then left out: the page shows English there. A text that somebody corrected by hand stays until its English changes.
 * At the end the names that a screen reader says are held to the words on their buttons (`heard-names.ts`), and those that leave them out are asked for again.
 */
import { parseArgs } from 'node:util'
import terms from '../../packages/shared/src/i18n/terms.json'
import { APP_LANGUAGES, TRANSLATED_LANGUAGES, type TranslatedLanguage } from '../../packages/shared/src/i18n/app-languages'
import { problemsOf } from '../../packages/shared/src/i18n/translation-check'
import { formsOf, hashOf, itemsOf, keyOf, type Item, type MadeFrom, type Messages } from '../../packages/shared/src/i18n/translation-items'
import { collectBuiltInWords } from './built-in-words'
import { readLocale, readMadeFrom, writeLocale, writeMadeFrom } from './files'
import { nameProblem, namesOfPages } from './heard-names'
import { askJson, MODELS, Usage, type Model } from './model'
import { scopeOf } from './scope'

const AT_ONCE = 24
const ITEMS = 50
const CHARACTERS = 5000

/** An item with the languages' own forms: what is there, or was there for an older English text. */
interface Work { item: Item; forms: string[]; now: Record<string, string>; reasons: string[] }
type Forms = Record<string, string>

const termsFor = (language: TranslatedLanguage) => Object.entries(terms.languages[language].terms as Record<string, string>).map(([english, word]) => `${english} = ${word}`).join('; ')

export function rulesFor(language: TranslatedLanguage): string {
  const { englishName } = APP_LANGUAGES[language]
  return `You translate the user interface of a web app in which people work with an AI agent on their code and documents, from British English into ${englishName}. You are a native speaker who writes for software every day.

How ${englishName} sounds here: ${terms.languages[language].speaks}
Write what a good ${englishName} product would say in this place, not word for word. Short: labels and buttons should not be longer than they must. Say the whole meaning, leave nothing out and add nothing.

Fixed terms (English = ${englishName}), in the grammatical form that the sentence needs: ${termsFor(language)}.
Never translated: ${terms.stay.join(', ')}; names of companies, products and programming languages; names of commands, files, settings and fields of code.

"labels", when the question has them, are names of pages, settings and buttons that the texts speak of, with their translation in the app: use exactly these words when a text names that page, setting or button.

What a program checks:
- {{variables}} stay exactly as they are, each as often as in English, also what is behind a comma in them. Put them where the sentence needs them. A variable may hold a name, a number or a date: build the sentence so that it is right for every value.
- Tags such as <b>…</b> or <0>…</0>, words in single braces such as {file}, web and email addresses, \`code\`, /commands and --options stay exactly as they are.
- Lines stay lines. The text ends with the same kind of mark as the English one: a full stop, a question mark, a colon, "…" or nothing.
- No HTML that is not in the English text.

The key and the file say where a text stands (a key with ".title" is a heading, ".aria" is read out by a screen reader, ".placeholder" stands in an empty field, "Hint" or ".hint" is a small line of help). Look at the texts around it: they are from the same page and must fit each other.`
}
const TRANSLATE = `

You get a JSON object with "texts": for each number the "key", the file it is "in" and its "en" text. When "en" is an object, it has the forms of a plural, and "forms" says which plural forms you must write (as Intl.PluralRules names them). "before" is an older translation: keep its words where they are still right. "wrong" says why your last answer was refused.
Answer with a JSON object only: for each number the translation as a string, or for a plural an object with one string for each of the "forms".`
const LOOK = `

Another translator has done the work, and you read it before it is published. You get a JSON object with "texts": for each number the "key", the file it is "in", the "en" text and the translation "is".
Look for: a wrong or lost meaning; a word taken for the wrong part of speech or the wrong sense (a button "Open" or "Archive" is something one does, a status is not); wrong grammar, gender, case or agreement; a term that is not the fixed one; a sentence that no native speaker would write; English words that should be translated; a wrong form of address.
Do not change what is already good, and do not change only for taste.
Answer with a JSON object only that has the numbers you repair, each with the whole repaired translation (a string, or an object with the same forms as "is"). Answer {} when all is good.`

function shape(work: Work, withNow: 'before' | 'is'): Record<string, unknown> {
  const english = work.item.isPlural ? work.item.english : work.item.english['']
  const now = work.item.isPlural ? work.now : work.now['']
  return {
    key: work.item.key,
    ...(PLACES.get(work.item.key) ? { in: PLACES.get(work.item.key)!.split('/').at(-1) } : {}),
    en: english,
    ...(work.item.isPlural && withNow === 'before' ? { forms: work.forms } : {}),
    ...(now !== undefined && Object.keys(work.now).length > 0 ? { [withNow]: now } : {}),
    ...(work.reasons.length > 0 ? { wrong: work.reasons.join(' ') } : {}),
  }
}

/** Some answers put the numbers into "texts" again, or give the whole question back with the repaired text under "is". */
function answerOf(answer: Record<string, unknown> | null, at: number): unknown {
  const said = answer?.[at] ?? (answer?.texts as Record<string, unknown> | undefined)?.[at]
  return said && typeof said === 'object' && 'key' in said && 'is' in said ? said.is : said
}

/** The forms of an answer, with what a program finds wrong. */
function read(answer: unknown, work: Work, language: TranslatedLanguage): { forms: Forms; reasons: string[] } {
  const forms: Forms = {}
  const reasons: string[] = []
  const all = Object.values(work.item.english)
  for (const form of work.forms) {
    // Japanese, Korean and Chinese have one form, and a model then often gives the text alone
    const text = work.item.isPlural && !(work.forms.length === 1 && typeof answer === 'string') ? (answer as Record<string, unknown> | null | undefined)?.[form] : answer
    const english = work.item.english[form] ?? work.item.english.other ?? work.item.english['']!
    const problems = problemsOf({ key: keyOf(work.item, form), english, text, language, forms: all })
    if (problems.length > 0) reasons.push(`${form === '' ? '' : `${form}: `}${problems.join(' ')}`)
    else forms[form] = text as string
  }
  return { forms, reasons }
}

/** A name that other texts speak of: a page, a setting, a button, a mode. */
const isLabel = (text: string) => /^[A-Z]/.test(text) && text.length <= 40 && text.split(' ').length <= 4 && !/[.?:…!,{<]/.test(text)
/** English label to its translation; where one has several, the one that most have. */
function labelsOf(messages: Messages, english: Messages): Map<string, string> {
  const counts = new Map<string, Map<string, number>>()
  for (const [key, text] of Object.entries(messages)) {
    const label = english[key]
    if (label === undefined || !isLabel(label)) continue
    const has = counts.get(label) ?? new Map<string, number>()
    counts.set(label, has.set(text, (has.get(text) ?? 0) + 1))
  }
  return new Map([...counts].map(([label, has]) => [label, [...has].sort((a, b) => b[1] - a[1])[0]![0]]))
}
/** The labels that these texts name: written with a capital in the middle of a sentence, or of several words. */
function labelsIn(batch: readonly Work[], labels: ReadonlyMap<string, string>): Forms {
  const found: Forms = {}
  for (const { item } of batch) for (const text of Object.values(item.english)) {
    if (isLabel(text)) continue
    const words = [...text.matchAll(/[A-Za-z][\w'’-]*/g)]
    words.forEach((word, at) => {
      if (!/^[A-Z]/.test(word[0])) return
      const begins = /(?:^|[.?!:]\s*)$/.test(text.slice(0, word.index))
      for (let count = Math.min(4, words.length - at); count > 0; count--) {
        const last = words[at + count - 1]!
        const phrase = text.slice(word.index, last.index + last[0].length)
        const label = labels.get(phrase)
        if (label === undefined || (begins && count === 1)) continue
        if (label !== phrase) found[phrase] = label
        break
      }
    })
  }
  return Object.fromEntries(Object.entries(found).slice(0, 40))
}

/** Texts of one page stay together: the keys are sorted. */
function batchesOf(works: Work[]): Work[][] {
  const batches: Work[][] = []
  let characters = Infinity
  for (const work of works) {
    const length = Object.values(work.item.english).join('').length + work.item.key.length
    if (characters + length > CHARACTERS || batches.at(-1)!.length >= ITEMS) { batches.push([]); characters = 0 }
    batches.at(-1)!.push(work)
    characters += length
  }
  return batches
}
async function together<T>(all: readonly T[], each: (one: T, at: number) => Promise<void>): Promise<void> {
  let next = 0
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (next < all.length) { const at = next++; await each(all[at]!, at) } }))
}

let PLACES = new Map<string, string>()

/** Where the texts are kept and who translates them; a test gives its own. */
export interface Around { readLocale: typeof readLocale; writeLocale: typeof writeLocale; writeMadeFrom: typeof writeMadeFrom; askJson: typeof askJson; say: (line: string) => void; names?: ReadonlyMap<string, ReadonlySet<string>> }
const AROUND: Around = { readLocale, writeLocale, writeMadeFrom, askJson, say: console.log }

export interface Options { model: Model; lookWith: Model; limit: number; keys: RegExp; again: boolean; dryRun: boolean; secondLook: boolean }
export async function translate(language: TranslatedLanguage, items: readonly Item[], madeFrom: MadeFrom, options: Options, around: Around = AROUND): Promise<number> {
  const { say } = around
  const english = Object.fromEntries(items.flatMap((item) => Object.entries(item.english).map(([form, text]) => [keyOf(item, form), text])))
  const messages = around.readLocale(language)
  const nowOf = (item: Item, forms: readonly string[]): Forms => Object.fromEntries(forms.flatMap((form) => { const text = messages[keyOf(item, form)]; return text === undefined ? [] : [[form, text]] }))
  const works = items.map((item): Work => { const forms = formsOf(item, language); return { item, forms, now: options.again ? {} : nowOf(item, forms), reasons: [] } })
  // a text that no translation was good enough for, and that a person then wrote
  if (!options.again) for (const { item, forms, now } of works) if (madeFrom.get(language, item.key) === null && forms.every((form) => now[form] !== undefined)) madeFrom.set(language, item.key, hashOf(item))
  const isOld = ({ item, forms, now }: Work) => options.again || forms.some((form) => now[form] === undefined) || madeFrom.get(language, item.key) !== hashOf(item)
  const todo = works.filter((work) => options.keys.test(work.item.key) && (options.secondLook || isOld(work))).slice(0, options.limit)
  // what English no longer has
  const wanted = new Set(works.flatMap(({ item, forms }) => forms.map((form) => keyOf(item, form))))
  const gone = Object.keys(messages).filter((key) => !wanted.has(key))
  const { englishName } = APP_LANGUAGES[language]
  say(`${englishName}: ${works.length} texts, ${todo.length} to ${options.secondLook ? 'read again' : 'translate'}, ${gone.length} to remove`)
  if (options.dryRun) return todo.length
  for (const key of gone) delete messages[key]
  const usage = new Usage()
  const save = () => { around.writeLocale(language, messages); around.writeMadeFrom(madeFrom) }
  const system = rulesFor(language)
  const done: Work[] = options.secondLook ? todo : []
  let left = options.secondLook ? [] : [...todo]
  const ask = async (model: Model, rules: string, batch: readonly Work[], labels: ReadonlyMap<string, string>, withNow: 'before' | 'is') => {
    const named = labelsIn(batch, labels)
    return around.askJson(model, system + rules, JSON.stringify({ ...(Object.keys(named).length > 0 ? { labels: named } : {}), texts: Object.fromEntries(batch.map((work, at) => [at + 1, shape(work, withNow)])) }), usage)
  }
  const tries = new Map<Item, number>()
  const given: Work[] = []
  // the labels first, so that the sentences can name them
  let later = left.filter(({ item }) => item.isPlural || !isLabel(item.english['']!))
  left = left.filter((work) => !later.includes(work))
  if (left.length === 0) [left, later] = [later, []]
  for (let round = 1; left.length > 0; round++) {
    const again: Work[] = []
    const batches = batchesOf(left)
    const labels = labelsOf(messages, english)
    let ready = 0
    await together(batches, async (batch) => {
      const answer = await ask(options.model, TRANSLATE, batch, labels, 'before')
      batch.forEach((work, at) => {
        const { forms, reasons } = read(answerOf(answer, at + 1), work, language)
        if (reasons.length > 0) { again.push({ ...work, reasons }); return }
        for (const form of work.forms) messages[keyOf(work.item, form)] = forms[form]!
        madeFrom.set(language, work.item.key, hashOf(work.item))
        done.push({ ...work, now: forms, reasons: [] })
      })
      if (++ready % 25 === 0) { save(); say(`  ${ready} of ${batches.length} batches`) }
    })
    save()
    say(`  round ${round}: ${left.length - again.length} good, ${again.length} refused (${usage})`)
    const stay = again.filter((work) => { const count = (tries.get(work.item) ?? 0) + 1; tries.set(work.item, count); return count >= 3 })
    given.push(...stay)
    left = [...again.filter((work) => !stay.includes(work)), ...later].sort((a, b) => (a.item.key < b.item.key ? -1 : 1))
    later = []
  }
  for (const { item, reasons } of given.slice(0, 40)) say(`  left in English: ${item.key}: ${reasons.join(' ')}`)
  // the second look
  const labels = labelsOf(messages, english)
  let repaired = 0
  let refused = 0
  const batches = batchesOf(done.sort((a, b) => (a.item.key < b.item.key ? -1 : 1)))
  await together(batches, async (batch, at) => {
    const answer = await ask(options.lookWith, LOOK, batch, labels, 'is')
    batch.forEach((work, place) => {
      const better = answerOf(answer, place + 1)
      if (better === undefined) return
      const { forms, reasons } = read(better, work, language)
      if (reasons.length > 0) { refused++; if (process.env.I18N_SAY) say(work.item.key, JSON.stringify(better), reasons.join(' ')); return }
      if (work.forms.every((form) => forms[form] === work.now[form])) return
      for (const form of work.forms) messages[keyOf(work.item, form)] = forms[form]!
      repaired++
    })
    if (at % 25 === 24) save()
  })
  save()
  say(`  second look: ${done.length} read, ${repaired} repaired, ${refused} repairs refused (${usage})`)
  // the words on a button may have changed just now, so this comes last
  const names = around.names ?? new Map<string, ReadonlySet<string>>()
  const unheard = () => works.filter(({ item }) => options.keys.test(item.key)).flatMap((work): Work[] => {
    const now = nowOf(work.item, work.forms)
    const reasons = Object.entries(now).flatMap(([form, text]) => nameProblem(names, keyOf(work.item, form), text, messages) ?? [])
    return reasons.length > 0 ? [{ ...work, now, reasons: [...new Set(reasons)] }] : []
  })
  for (let round = 1, wrong = unheard(); wrong.length > 0; round++, wrong = unheard()) {
    say(`  names without the words on their buttons: ${wrong.length}`)
    if (round > 3) {
      for (const { item, reasons } of wrong.slice(0, 40)) say(`  write by hand: ${item.key}: ${reasons.join(' ')}`)
      break
    }
    await together(batchesOf(wrong), async (batch) => {
      const answer = await ask(options.model, TRANSLATE, batch, new Map(), 'before')
      batch.forEach((work, at) => {
        const { forms, reasons } = read(answerOf(answer, at + 1), work, language)
        if (reasons.length === 0) for (const form of work.forms) messages[keyOf(work.item, form)] = forms[form]!
      })
    })
    save()
  }
  return given.length
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { model: { type: 'string', default: 'deepseek-flash' }, 'look-with': { type: 'string' }, limit: { type: 'string', default: 'Infinity' }, keys: { type: 'string', default: '' }, again: { type: 'boolean', default: false }, 'dry-run': { type: 'boolean', default: false }, 'second-look': { type: 'boolean', default: false } } })
  const languages = positionals.includes('all') ? TRANSLATED_LANGUAGES : positionals.filter((code): code is TranslatedLanguage => Object.hasOwn(APP_LANGUAGES, code))
  const model = values.model as Model
  const lookWith = (values['look-with'] ?? model) as Model
  if (languages.length === 0 || !(model in MODELS) || !(lookWith in MODELS)) {
    console.error(`Name a language (${TRANSLATED_LANGUAGES.join(', ')}, or all) and models of ${Object.keys(MODELS).join(', ')}.`)
    process.exit(2)
  }
  collectBuiltInWords({ isCheck: values['dry-run'] })
  const english = readLocale('en')
  const { keys, placeOf } = scopeOf(english)
  PLACES = placeOf
  const items = itemsOf(english, keys)
  for (const item of items) if (!PLACES.has(item.key)) { const place = PLACES.get(`${item.key}_other`); if (place) PLACES.set(item.key, place) }
  const names = namesOfPages(english)
  const madeFrom = readMadeFrom()
  madeFrom.keep(new Set(items.map((item) => item.key)))
  let left = 0
  for (const language of languages) left += await translate(language, items, madeFrom, { model, lookWith, limit: Number(values.limit), keys: new RegExp(values.keys), again: values.again, dryRun: values['dry-run'], secondLook: values['second-look'] }, { ...AROUND, names })
  if (left > 0 && values['dry-run'] === false) console.log(`${left} texts stay in English. Run the command again, or write them by hand.`)
}
