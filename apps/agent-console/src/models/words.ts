/** What the page of the models says, in the words of the reader. */
import { isOld, makerAt, nameOfMaker } from '@nexgile/agent-spec/model-makers'
import type { TextKey, Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import { dateIn, dayIn } from '../ui/time.ts'
import type { Connection, ModelOfRole, Role, StepInReason } from './draft.ts'
import type { Price } from './standing.ts'

const tagOf = (language: Texts['language']): string => (language === 'en' ? 'en-GB' : 'de-DE')
export const numberIn = (language: Texts['language'], value: number): string => new Intl.NumberFormat(tagOf(language), { maximumFractionDigits: 2 }).format(value)
/** `1.2 s`, and `14 s` from ten seconds on. */
export function secondsIn(language: Texts['language'], ms: number): string {
  const digits = ms < 10_000 ? 1 : 0
  return `${new Intl.NumberFormat(tagOf(language), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Math.max(ms, 100) / 1000)} s`
}
const listIn = (language: Texts['language'], words: readonly string[], type: 'conjunction' | 'disjunction'): string => new Intl.ListFormat(tagOf(language), { type }).format(words)

const KINDS: Readonly<Record<string, TextKey>> = {
  anthropic: 'models.kind.anthropic', 'azure-openai': 'models.kind.azure', 'amazon-bedrock': 'models.kind.bedrock', 'google-vertex': 'models.kind.vertex', 'google-gemini': 'models.kind.gemini', 'openai-compatible': 'models.kind.compatible',
}
/** `Azure, example.openai.azure.com`. */
export function whereOf({ t }: Pick<Texts, 't'>, connection: Connection | undefined): string {
  if (!connection) return ''
  // the host says whose it is, and the maker is what a person knows
  const its = connection.kind === 'openai-compatible' ? makerAt(`https://${connection.at}`) : null
  if (its) return `${nameOfMaker(its.maker)}, ${visible(connection.at)}`
  const kind = KINDS[connection.kind]
  return kind ? t(kind, { at: visible(connection.at) }) : visible(connection.at)
}

/** `1 is away or too slow`, `1 to 3 are away`. `index` counts from 0, so it is the number of the models before this one. */
export function whenText({ t, language }: Texts, index: number, when: readonly StepInReason[]): string {
  if (index === 0) return t('models.when.first')
  const reasons = listIn(language, when.map((reason) => t(index === 1 ? `models.when.${reason}` : `models.when.${reason}.many`)), 'disjunction')
  const before = index <= 2 ? listIn(language, Array.from({ length: index }, (_, at) => String(at + 1)), 'conjunction') : t('models.when.range', { last: String(index) })
  return t(index === 1 ? 'models.when.one' : 'models.when.many', { before, reasons })
}

/** What the Runtime calls the problem of a test. One of a newer Runtime stands there with its own sentence. */
const PROBLEMS: Readonly<Record<string, TextKey>> = {
  no_tool_call: 'models.test.no_tool_call', not_allowed: 'models.test.not_allowed', model_gone: 'models.test.model_gone', not_set_up: 'models.test.not_set_up', bad_request: 'models.test.bad_request', bad_answer: 'models.test.bad_answer', no_vector: 'models.test.no_vector', wrong_order: 'models.test.wrong_order', not_there: 'models.test.not_there', filtered: 'models.test.filtered', too_long: 'models.test.bad_request',
  no_connection: 'models.test.away', server_error: 'models.test.away', broken_answer: 'models.test.away', away: 'models.test.away', rate_limited: 'models.test.rate_limited', too_many: 'models.test.rate_limited', stopped: 'models.test.stopped',
}
/** Without a key, there is none that the vendor could refuse. */
const PROBLEMS_WITHOUT_KEY: Readonly<Record<string, TextKey>> = { not_allowed: 'models.test.not_allowed.identity', not_set_up: 'models.test.not_set_up.other' }
export function problemText({ t }: Pick<Texts, 't'>, { code, message }: { code: string; message: string }, connection?: Pick<Connection, 'signIn' | 'key'>): string {
  const isOther = connection && (code === 'not_allowed' ? connection.signIn !== 'key' : connection.key !== 'missing')
  const words = (isOther ? PROBLEMS_WITHOUT_KEY[code] : undefined) ?? (Object.hasOwn(PROBLEMS, code) ? PROBLEMS[code] : undefined)
  return words ? t(words) : visible(message)
}

/** `The identity “agents-finance” may use 3 deployments.` It counts those that have answered a test. */
export function canText({ t }: Pick<Texts, 't'>, { kind, signsInAs, good }: Pick<Connection, 'kind' | 'signsInAs' | 'good'>): string {
  const what = kind === 'azure-openai' ? 'deployments' : 'models'
  return signsInAs === null ? t(`models.provider.can.answers.${what}`, { count: good }) : t(`models.provider.can.identity.${what}`, { name: visible(signsInAs), count: good })
}

export const valueNames = ({ t, language }: Texts, values: ModelOfRole['doesNotTake']): string => listIn(language, values.map((value) => t(value === 'top_p' ? 'models.topP' : 'models.temperature')), 'conjunction')
export const namesIn = ({ language }: Pick<Texts, 'language'>, names: readonly string[]): string => listIn(language, names.map(visible), 'conjunction')
/** `2.50`, and `2,50` in German. The whole of it: nobody rounds what a model costs. */
export const dollarsIn = (language: Texts['language'], price: string): string =>
  new Intl.NumberFormat(tagOf(language), { minimumFractionDigits: 2, maximumFractionDigits: 9 }).format(price as `${number}`)
export const amountsOf = ({ language }: Pick<Texts, 'language'>, { input, output }: { input: string; output: string }) => ({ input: dollarsIn(language, input), output: dollarsIn(language, output) })

/** `list of 21 Dec 2026`. `today`: whoever reads it learns when the list is so old that it may be wrong by now (BLD-1). */
export const listText = ({ t, language }: Texts, day: string, today: string | null): string => t(today !== null && isOld(day, today) ? 'models.price.from.list.old' : 'models.price.from.list', { day: dayIn(language, day) })

/** `USD 2.50 in, 10.00 out (list of 21 Dec 2026)`, and no line ends between an amount and its words. `listDay`: when somebody has read the list that has this price. */
export function priceText(texts: Texts, price: Price, listDay: string, timeZone: string, today: string | null = null): string {
  const { t, language } = texts
  const from =
    price.from === 'new' ? t('models.price.from.new')
    : price.from === 'list' ? listText(texts, listDay, today)
    : price.changed ? t('models.price.from.page', { day: dateIn(language, Date.parse(price.changed.at), timeZone) })
    : t('models.price.from.file')
  const isFree = Number(price.input) === 0 && Number(price.output) === 0
  return `${isFree ? t('models.price.free') : t('models.price', amountsOf(texts, price))} (${from})`
}

/** The model of this role makes pictures (FIL-6), or an agent asks for one that does. */
export const isForPictures = ({ role, writes, pictures }: Pick<Role, 'role' | 'writes' | 'pictures'>): boolean => pictures !== null || (role === 'picture' && !writes)

/** What a role is for, when it has no agents by itself. */
export function roleUse({ t }: Pick<Texts, 't'>, { role, agents, writes, pictures }: Role, hasMainList: boolean): string {
  if (isForPictures({ role, writes, pictures })) return agents === 0 ? t('models.use.pictures.nobody') : t('models.use.pictures', { count: agents })
  if (!writes) return t(role === 'search-sorting' ? 'models.use.sorting' : 'models.use.embedding')
  if (role === 'search-draft') return t('models.use.draft')
  if (role === 'reserve') return t(hasMainList ? 'models.use.reserve.off' : 'models.use.reserve')
  if (role === 'judge' && agents === 0) return t('models.use.judge')
  return agents === 0 ? t('models.use.nobody') : t('models.use.agents', { count: agents })
}
