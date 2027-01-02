/**
 * The words in which rules for texts are written: in the settings file of a Runtime, on its page "Content", and in the rules of an organisation
 * that Nexgile Studio sends (docs/agents/content-rules.md). What each of them does stands in the Runtime (docs/agents/content-checks.md).
 */

/**
 * Where a value is on its way.
 *
 * - `input`: what starts a case, and what a person types into an answer
 * - `from_outside`: a document, and what a business system or a tool gave back
 * - `to_model`: everything that is about to go to a model, whatever it was made of
 * - `to_system`: what leaves the Runtime: the input of an action, an answer, an email
 */
export const CONTENT_PLACES = ['input', 'from_outside', 'to_model', 'to_system'] as const
export type ContentPlace = (typeof CONTENT_PLACES)[number]

/** What the Runtime finds by itself, in the order in which it is listed to people. */
export const CONTENT_SHAPES = [
  'card', 'iban', 'us_ssn', 'email', 'phone', 'secret',
  'name', 'address', 'birth_date', 'user_name',
  'tax_id', 'national_id', 'health_id', 'passport', 'driving_licence', 'number_plate', 'bank_code',
  'ip_address', 'mac_address', 'location',
  'link', 'date', 'time', 'age', 'device_number',
  'town', 'country', 'region', 'organisation', 'job',
] as const
export type ContentShape = (typeof CONTENT_SHAPES)[number]
/**
 * Those that belong to nearly every work (GRD-7). They are looked for only where somebody has named them one by one: whoever hides "all personal data", as the
 * tests that are made from a case do, does not mean every date in it.
 */
export const SHAPES_BY_CHOICE = ['link', 'date', 'time', 'age', 'device_number', 'town', 'country', 'region', 'organisation', 'job'] as const satisfies readonly ContentShape[]

/**
 * What is left to read of a date that is hidden, from what tells the most to what tells nothing.
 *
 * - `moved`: another day. All days of a case move by the same number of weeks, so a model can still count with them, and a system gets the true ones
 * - `year`: the year alone
 * - `whole`: nothing, as of every other kind
 */
export const HIDDEN_DATES = ['moved', 'year', 'whole'] as const
export type HiddenDates = (typeof HIDDEN_DATES)[number]
/** The same of a link. `person`: only the part that names somebody goes, `https://shop.example/u/[link 1 kfzqt]`. */
export const HIDDEN_LINKS = ['person', 'whole'] as const
export type HiddenLinks = (typeof HIDDEN_LINKS)[number]
export interface HiddenAs {
  date: HiddenDates
  link: HiddenLinks
}
export const WHOLLY_HIDDEN: HiddenAs = { date: 'whole', link: 'whole' }
const HIDDEN_AS_ORDER = { date: HIDDEN_DATES, link: HIDDEN_LINKS } as const
/** Whether `b` tells less of what is hidden than `a`. */
export const hidesMore = <Kind extends keyof HiddenAs>(kind: Kind, a: HiddenAs[Kind], b: HiddenAs[Kind]): boolean => {
  const order: readonly string[] = HIDDEN_AS_ORDER[kind]
  return order.indexOf(b) > order.indexOf(a)
}
/** Of two sets of rules the one that tells less. While one of them hides the kind, the other one says something about it only if it hides it too. Who hides it and has not said how hides all of it. */
export function joinHiddenAs(one: { as: Partial<HiddenAs> | undefined; hides(kind: keyof HiddenAs): boolean }, other: typeof one): HiddenAs {
  const of = <Kind extends keyof HiddenAs>(kind: Kind): HiddenAs[Kind] => {
    const hiding = [one, other].filter(({ hides }) => hides(kind)).map(({ as }) => as?.[kind] ?? WHOLLY_HIDDEN[kind])
    const said = hiding.length > 0 ? hiding : [one, other].flatMap(({ as }) => as?.[kind] ?? [])
    return said.reduce((a, b) => (hidesMore(kind, a, b) ? b : a), said[0] ?? WHOLLY_HIDDEN[kind])
  }
  return { date: of('date'), link: of('link') }
}

/**
 * What follows when a kind is found in a place, from what lets the most through to what lets the least.
 *
 * - `let_through`: nothing, and it is not counted
 * - `note`: it goes on, and the record says how many there were and where
 * - `hide`: a sign such as `[card 1 kfzqt]` takes its place
 * - `ask`: a person decides; until then the value is hidden
 * - `refuse`: the text does not go on, whatever a person says
 */
export const CONTENT_RULES = ['let_through', 'note', 'hide', 'ask', 'refuse'] as const
export type ContentRule = (typeof CONTENT_RULES)[number]

/**
 * What can hurt people in a text (SAF-4). There is nothing to hide in such a text, since the whole sentence is it.
 *
 * - `hate`: insults, and hate against people for what they are
 * - `threats`: somebody is to be harmed
 * - `sexual`: sexual content, and pressing somebody
 * - `self_harm`: somebody wants to die or to hurt themselves
 */
export const CONTENT_HARMS = ['hate', 'threats', 'sexual', 'self_harm'] as const
export type ContentHarm = (typeof CONTENT_HARMS)[number]
/** How bad it is. What is of one level is of all below it. */
export const HARM_LEVELS = ['low', 'medium', 'high'] as const
export type HarmLevel = (typeof HARM_LEVELS)[number]
/** The names are those of `CONTENT_RULES`. `ask`: a person is told at once, and a text that comes in waits for this person. */
export const HARM_RULES = ['let_through', 'note', 'ask', 'refuse'] as const satisfies readonly ContentRule[]
export type HarmRule = (typeof HARM_RULES)[number]
/** What whoever waits reads: `self_harm` when their own text says that they are not well, and `refused` when a text does not get in. */
export const HARM_ANSWERS = ['self_harm', 'refused'] as const
export type HarmAnswer = (typeof HARM_ANSWERS)[number]

export type HarmLevels = Readonly<Record<HarmLevel, HarmRule>>
/** One rule for every level, or one from a level on: `{ medium: refuse }` lets a low one through and stops the others. */
export function harmLevels(written: HarmRule | Partial<Record<HarmLevel, HarmRule>>): HarmLevels {
  if (typeof written === 'string') return { low: written, medium: written, high: written }
  let rule: HarmRule = 'let_through'
  return Object.fromEntries(HARM_LEVELS.map((level) => [level, (rule = written[level] ?? rule)])) as Record<HarmLevel, HarmRule>
}
/** A worse text is never treated with less care. */
export const isInOrder = (of: HarmLevels): boolean => HARM_LEVELS.every((level, i) => i === 0 || HARM_RULES.indexOf(of[level]) >= HARM_RULES.indexOf(of[HARM_LEVELS[i - 1]!]))

/** What makes a text look as if it held a hidden order. */
export const ORDER_MARKS = ['speaks_to_model', 'invisible_characters', 'unseen_text', 'coded_part', 'foreign_sign'] as const
export type OrderMark = (typeof ORDER_MARKS)[number]
/** `approval`: the next action of the case that changes something waits for a person. `note`: it only stands in the record. */
export const MARK_RULES = ['note', 'approval'] as const
export type MarkRule = (typeof MARK_RULES)[number]
/** `refuse`: the text does not go on. `approval` and `note` are those of a mark. */
export const TOPIC_RULES = ['refuse', 'approval', 'note'] as const
export type TopicRule = (typeof TOPIC_RULES)[number]
/** What follows when an outside check cannot be reached or takes too long, from the mildest to the strictest. */
export const OUTSIDE_FAILS = ['note', 'approval', 'refuse'] as const
export type OutsideFails = (typeof OUTSIDE_FAILS)[number]

/**
 * What can go along in a file and stands on none of its pages (#2215): changes that nobody has accepted, comments, what is `hidden` (a sheet, rows or columns, a slide, words), and the
 * notes of a speaker. Whoever gets the file sees it with two clicks.
 */
export const FILE_EXTRAS = ['open_changes', 'comments', 'hidden', 'speaker_notes'] as const
export type FileExtra = (typeof FILE_EXTRAS)[number]
/** What follows before such a file goes to somebody outside, from the mildest to the strictest. `note`: it only stands in the record. `approval`: a person decides. `refuse`: it does not go. */
export const FILE_EXTRA_RULES = ['note', 'approval', 'refuse'] as const
export type FileExtraRule = (typeof FILE_EXTRA_RULES)[number]

/** `opened`: what a step has decrypted with a key of the area. No rule finds it, and people read it only where the area says so. */
export type KindForPeople = ContentShape | 'opened'
/** What people may see behind a sign. A key or a token never: nobody has to read one to decide. */
export const KINDS_FOR_PEOPLE: readonly KindForPeople[] = [...CONTENT_SHAPES.filter((kind) => kind !== 'secret'), 'opened']

/** The company, its products and its own people, which everybody may read: so many entries of this length. */
export const READABLE_MOST = 2_000
export const LONGEST_READABLE = 200
/** A pattern of somebody's own fits at most so many characters. */
export const LONGEST_OWN = 500

/** What follows while a server of the company does not answer. From the mildest to the strictest. */
export const AWAY_RULES = ['go_on', 'ask', 'stop'] as const
export type AwayRule = (typeof AWAY_RULES)[number]
/** What follows when the service of a cloud reports something, and does not hold it back by itself. From the mildest to the strictest. */
export const FOUND_RULES = ['note', 'ask', 'refuse'] as const
export type FoundRule = (typeof FOUND_RULES)[number]
/** What leaves is where a company has rules of its own most often: an order, a delivery, an answer to a customer. */
export const USUAL_CHECK_PLACES: readonly ContentPlace[] = ['to_system']
/** Where a subject counts when nobody names a place: in what an agent says. To ask a model about each text that comes in is slow. */
export const USUAL_TOPIC_PLACES: readonly ContentPlace[] = ['to_system']
