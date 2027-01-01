/**
 * `nexgile data "turnover of December by country"` (USE-2 #2466, docs/terminal/data.md): a question to the company map and the sources that it names. The platform asks them as from
 * the web app, with the same sign-in, rights, limits and record. Nothing of the answer is written down on this computer, and nothing here decides what somebody may ask.
 */
import { randomUUID } from 'node:crypto'
import type { MapAnswer, MapPlaces } from '@nexgile/platform-client'
import type { AskEnd } from '@nexgile/platform-client/ask-lines'
import { UsageError } from '../args'
import { called, named, one, ORGANISATION_REFUSED, type Choose } from '../cloud/where'
import { EXIT, type ExitCode } from '../exit-codes'
import { openHere } from '../here'
import type { Output } from '../output'
import { Prompter } from '../plain/prompt'
import { hasInput, readInput } from '../print/input'
import { clean, harmless } from '../screen/text'
import { t } from '../words'
import { dataHelp, parseDataArgs } from './args'
import { openMap, type MapClient } from './client'
import { DATA_EXIT, endOf, NoAnswer } from './no-answer'
import { readWords, type NotRead } from './reading'
import { csvText, json, jsonOf, ofCard, ofNumber, textOf, type Shown } from './show'

/** A question of a person or of a token with `data:read` at most, as the platform takes it. */
const MOST_SIGNS = 4_000

export async function data(argv: string[], env: Record<string, string>, output: Output): Promise<ExitCode> {
  const args = parseDataArgs(argv)
  const isAsked = args.question !== '' || (!args.isHelp && hasInput())
  if (args.isHelp || !isAsked) { output.out(dataHelp()); return args.isHelp ? EXIT.done : EXIT.usage }
  const question = args.question || (await readInput(process.stdin, () => output.note('Reading the question from the pipe.'))).trim()
  if (question === '') throw new UsageError('There is no question in the pipe.')
  if (question.length > MOST_SIGNS) throw new UsageError(`A question has at most ${MOST_SIGNS.toLocaleString('en')} characters.`)
  const here = openHere({ env })
  here.engine.onAsking = () => { void import('../engine/key-store/asking').then(({ ASKING }) => output.note(ASKING)) }
  const map = openMap(here, env)
  let isStopped = false
  const stop = () => { isStopped = true; void Promise.race([map.stop().catch(() => {}), new Promise((done) => { setTimeout(done, 1_000) })]).then(() => process.exit(EXIT.interrupted)) }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  const isWatched = args.form === 'text' && process.stdin.isTTY === true && process.stdout.isTTY === true
  const waiting = waitingLine(args.form === 'text' && process.stderr.isTTY === true)
  try {
    const shown = await answer(map, question, { org: args.org ?? (env.NEXGILE_ORG || undefined), waiting, asking: isWatched ? asking(waiting) : null, say: (words) => { waiting.off(); output.note(words) } })
    waiting.off()
    if (args.form === 'json') output.out(json(jsonOf(shown)))
    else if (args.form === 'csv') process.stdout.write(csvText(shown, args.isSemicolon))
    else output.lines(textOf(shown, { cells: output.cells, now: Date.now(), hasStatement: args.hasStatement, hasHint: output.isTerminal && !args.hasStatement, ...(output.isTerminal ? {} : { mostLines: Number.MAX_SAFE_INTEGER }) }))
    return DATA_EXIT.answered
  } catch (error) {
    waiting.off()
    if (isStopped) return EXIT.interrupted
    const end = endOf(error)
    if (!end) throw error
    if (args.form === 'json') output.out(json({ answered: false, question, why: end.why, message: end.message, instead: end.instead }))
    else output.note([end.message, ...(end.instead.length > 0 ? ['', INSTEAD[end.why] ?? t('companyMap.ask.closest'), ...end.instead.map((one) => `  ${one}`)] : [])].join('\n'))
    return DATA_EXIT[end.end]
  } finally {
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
    await here.close()
  }
}

/** What stands above the list of other questions. */
const INSTEAD: Readonly<Record<string, string>> = { which: 'Ask one of these:', number: 'This token asks:', split: 'It can be split by:', rest: 'It can be split by:', several: 'Ask for one of them:' }

interface Ask {
  org: string | undefined
  /** Somebody sits at a terminal and can be asked */
  asking: { choose: Choose; confirm(question: string): Promise<boolean> } | null
  waiting: Pick<Waiting, 'on'>
  say(words: string): void
}

export async function answer(map: MapClient, question: string, { org, asking, waiting, say }: Ask, now = new Date()): Promise<Shown> {
  const places = await map.places()
  const { organisation } = await placeOf(places, org, asking?.choose ?? null)
  const at = { organisation: organisation.slug, as: places.as.name }
  if (places.onlyNumbers) return numberOf(map, organisation.id, question, at, now)
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  waiting.on()
  for (let asked = question, follows: string | null = null, id = randomUUID() as string, rules: Parameters<MapClient['ask']>[1]['rules']; ;) {
    const end = await map.ask(organisation.id, { id, question: asked, follows, ...(timeZone ? { timeZone } : {}), ...(rules ? { rules } : {}) })
    if ('ruled' in end) {
      if (end.ruled === 'refused') throw new NoAnswer(end.isUnchecked ? 'away' : 'refused', 'rule', ruleWords(end))
      const goesOn = asking && await asking.confirm(`A rule of your organisation looks at this question: ${names(end.rules)}. Send it as it is?`)
      if (!goesOn) throw new NoAnswer('refused', 'rule', `A rule of your organisation looks at this question (${names(end.rules)}), and nothing was sent. ${asking ? 'Ask it without what the rule is about.' : 'A person can decide it in the app or in a terminal.'}`)
      rules = { key: end.key, through: [], said: { of: end.of, goesOn: true, asked: end.asked } }
      waiting.on()
      continue
    }
    if ('error' in end) throw problemOf(end)
    const { which } = end.answer
    if (end.answer.result !== 'which' || !which) return given(end.answer, at)
    const title = clean(which.question ?? t('companyMap.ask.which'))
    const options = which.options.map((option) => clean(option).replace(/\s+/g, ' '))
    const chosen = asking ? await asking.choose(title, options) : null
    if (chosen === null) throw new NoAnswer('refused', 'which', title, options)
    say('')
    ;[asked, follows, id, rules] = [which.options[chosen]!, id, randomUUID(), undefined]
    waiting.on()
  }
}

const names = (all: readonly string[]): string => all.map((one) => `“${clean(one)}”`).join(', ')
const ruleWords = ({ rules, contact, isUnchecked }: Extract<AskEnd, { ruled: 'refused' }>): string =>
  isUnchecked || rules.length === 0 ? 'The rules for messages could not be checked, so nothing was sent. Try again in a minute.' : `A rule of your organisation does not let this question through: ${names(rules)}. Nothing was sent.${contact ? ` Whom to ask: ${clean(contact)}` : ''}`

const PLACE = {
  ...ORGANISATION_REFUSED,
  off: 'the company map, or questions to databases, are not switched on there',
  rights: 'you may not ask there. It needs the role Editor, or for a token the right data:read',
  closed: 'an administrator keeps other programs out of the company map, so a token asks nothing in words. nexgile login cloud signs you in, and then you can ask',
  sign_in: 'the sign-in of this computer was not asked for the company map. nexgile login cloud asks you once more',
} satisfies Record<NonNullable<MapPlaces['items'][number]['refused']>, string>

/** One that is none of theirs is no wrong call: a script hears it on the day when its person has left. */
function theirs(items: MapPlaces['items'], org: string): MapPlaces['items'] {
  try {
    return called(items, org)
  } catch (error) {
    if (error instanceof UsageError) throw new NoAnswer('noRight', 'nowhere', error.message)
    throw error
  }
}

async function placeOf({ items }: MapPlaces, org: string | undefined, choose: Choose | null): Promise<MapPlaces['items'][number]> {
  if (items.length === 0) throw new NoAnswer('noRight', 'nowhere', 'You belong to no organisation there yet.')
  const wanted = org === undefined ? items : theirs(items, org)
  const usable = wanted.filter(({ refused }) => refused === null)
  if (usable.length === 0) {
    const whys = [...new Set(wanted.map(({ refused }) => refused!))]
    const says = wanted.length === 1 ? `In ${named(wanted[0]!)} nothing can be asked from here: ${PLACE[wanted[0]!.refused!]}.` : `Nothing can be asked from here:\n${wanted.map((place) => `${named(place)}: ${PLACE[place.refused!]}.`).join('\n')}`
    throw new NoAnswer('noRight', whys.length === 1 ? whys[0]! : 'rights', says)
  }
  return one(usable, 'You can ask in several organisations.', choose)
}

// ── what came of it ───────────────────────────────────────────────────────────

const REASONS_OF = new Set(['meaning', 'missing', 'hidden'])

/** The answer, or why there is no number, as the app says it. */
function given(answer: MapAnswer, at: { organisation: string; as: string }): Shown {
  const { card, no, reasons } = answer
  const closest = answer.closest.map(({ kind, text }) => clean(kind === 'page' ? text : t(`companyMap.ask.example.${kind}`, { what: text })))
  if (answer.result === 'card' && card) {
    if (card.kind !== 'nothing') return ofCard(answer, at)
    throw new NoAnswer('refused', 'nothing', [`${t('dataAnswer.doesNotSay')}.`, ...(card.why === null ? [] : [clean(card.why)])].join(' '))
  }
  if (no) throw new NoAnswer(no.why === 'away' ? 'away' : no.why === 'closed' ? 'noRight' : 'refused', no.why, clean(no.message), closest)
  throw new NoAnswer(
    reasons.some(({ why }) => why === 'hidden') ? 'noRight' : 'refused', reasons[0]?.why ?? 'other',
    [t('companyMap.ask.cannot'), ...reasons.map(({ why, of }) => (of !== null && REASONS_OF.has(why) ? t(`companyMap.ask.why.${why}Of`, { of: clean(of) }) : t(`companyMap.ask.why.${why}`)))].join(' '),
    closest,
  )
}

const MODEL = 'An owner or an admin sees to it in the AI settings of the app.'
const PROBLEMS: Readonly<Record<string, [end: NoAnswer['end'], message: string]>> = {
  access: ['noRight', 'You may not ask there any more.'],
  off: ['noRight', 'The company map, or questions to databases, were switched off there.'],
  source: ['noRight', 'No source is open for you there.'],
  budget: ['refused', 'A budget for AI is spent, so no model was asked. The app says whose it is, and until when.'],
  no_model: ['refused', `No AI model answers there yet. ${MODEL}`],
  credentials: ['refused', `The AI provider refused the key. ${MODEL}`],
  balance: ['refused', `The account at the AI provider has no credit left. ${MODEL}`],
  too_long: ['refused', 'This question is too long for the model. Ask it in fewer words.'],
  filtered: ['refused', 'A filter of the AI provider stopped this question. Ask it in other words.'],
  steps: ['refused', 'The model found no way to answer this. Ask it in other words.'],
  gone: ['refused', 'This question was deleted while it was answered.'],
  limited: ['away', 'The AI provider is busy. Try again in a minute.'],
  timeout: ['away', 'This took too long. Try again, or ask for less at once.'],
  rules: ['away', 'The rules for messages could not be checked, so nothing was sent. Try again in a minute.'],
  unavailable: ['away', 'Nexgile Cloud does not answer just now. Try again in a minute.'],
  provider: ['away', 'The AI provider did not finish its answer. Try again.'],
}
function problemOf({ error }: Extract<AskEnd, { error: string }>): NoAnswer {
  const why = Object.hasOwn(PROBLEMS, error) ? error : 'provider'
  return new NoAnswer(PROBLEMS[why]![0], why, PROBLEMS[why]![1])
}

// ── a token that asks numbers ─────────────────────────────────────────────────

const dayOf = (at: Date): string => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`

async function numberOf(map: MapClient, orgId: string, question: string, at: { organisation: string; as: string }, now: Date): Promise<Shown> {
  const numbers = await map.numbers(orgId)
  if (numbers.length === 0) throw new NoAnswer('noRight', 'no_numbers', 'This token asks no number: none was chosen for it, or none of them counts any more. Whoever made it chooses them in the settings of the organisation.')
  const read = readWords(question, numbers, dayOf(now))
  if ('why' in read) throw notRead(read, numbers.map(({ title }) => clean(title)))
  const { number, days, by } = read
  if (number.noToken !== null) throw new NoAnswer('noRight', 'closed', clean(number.noToken))
  return ofNumber(question, await map.value(orgId, number.id, { ...days, ...(by.length > 0 ? { by: by.join(',') } : {}) }), number, at)
}

const TIMES = 'Say one time, such as December, 2026-12, last week or from 2026-12-01 to 2026-12-15.'
function notRead(read: NotRead, titles: readonly string[]): NoAnswer {
  const splits = (number: { splits: ReadonlyArray<{ title: string; way: readonly string[]; isPrivate: boolean }> }) => ['day, week, month, quarter, year', ...number.splits.filter(({ isPrivate }) => !isPrivate).map(({ title, way }) => clean([title, ...way.map((table, at) => `${at === 0 ? 'over' : 'and'} ${table}`)].join(' ')))]
  switch (read.why) {
    case 'number': return new NoAnswer('refused', 'number', `${read.words === '' ? 'The question names no number' : `This token asks no number that is called “${clean(read.words)}”`}. It asks the numbers that were chosen for it, by their names, and no model reads the question.`, titles)
    case 'several': return new NoAnswer('refused', 'several', 'The question names more than one number.', read.titles.map(clean))
    case 'rest': return new NoAnswer('refused', 'rest', `“${clean(read.words)}” is neither a time nor something to split by, and it is not left out without a word. ${TIMES}`, splits(read.number))
    case 'split': return new NoAnswer('refused', 'split', `${clean(read.number.title)} cannot be split by “${clean(read.words)}”, or not with this token.`, splits(read.number))
    case 'private': return new NoAnswer('noRight', 'private', `Split by “${clean(read.words)}” each line would stand for one thing or one person. No token gets that.`)
    case 'no_days': return new NoAnswer('refused', 'no_days', clean(read.because))
    case 'times': return new NoAnswer('refused', 'times', `The time in the question is not clear. ${TIMES}`)
  }
}

// ── the terminal ──────────────────────────────────────────────────────────────

interface Waiting { on(): void; off(): void }
/** One quiet line while the sources are asked, which is gone before anything else is written. */
function waitingLine(isShown: boolean): Waiting {
  let isOn = false
  return {
    on() { if (isShown && !isOn) { isOn = true; process.stderr.write('  Asking …') } },
    off() { if (isOn) { isOn = false; process.stderr.write('\r\x1b[K') } },
  }
}

function asking(waiting: Waiting): NonNullable<Ask['asking']> {
  const ask = async <T>(work: (prompter: Prompter) => Promise<T>): Promise<T> => {
    waiting.off()
    const prompter = new Prompter()
    try {
      return await work(prompter)
    } finally {
      prompter.close()
    }
  }
  return {
    choose: (title, options) => ask((prompter) => prompter.choose(title, options)),
    confirm: (question) => ask(async (prompter) => /^(?:y|yes)$/i.test((await prompter.line(`${harmless(question)} [y/N] `))?.trim() ?? '')),
  }
}
