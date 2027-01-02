/**
 * A text that an agent wants to send and that nobody has finished (docs/agents/unfinished-letters.md): "Dear [Customer Name]", "you find the label attached"
 * with nothing attached, "Let me know if you want it shorter", a telephone number that it has read nowhere, "3 × 49.90 EUR, that is 139.70 EUR". Nothing has
 * gone out yet, and it can finish its letter itself. That costs nobody anything, so it hears that first. What it sends again all the same, a person reads (`gateway/unfinished.ts`).
 */
import { asksPerson, formsOfTexts, type Given, knownIn, MOST_UNFINISHED, nowhereIn, otherwiseOfTexts, type Reader, salutationsOfTexts, signedOfTexts, strayIn, textsOfInput, unfinishedIn, type Unfinished, type UnfinishedKind, type WorkedOut } from '@nexgile/agent-spec/unfinished'
import { nameOfLanguage } from '@nexgile/agent-spec/written-in'
import type { Json, JsonObject, Refusal } from '../contracts/index.ts'
import { toldOfMarks } from '../gateway/as-it-arrives.ts'

/** So often it hears of it for one tool in one step. Whoever has not found the name after that does not find it at the next time either. */
const MOST_ROUNDS = 3

export const NOT_FINISHED: { code: Refusal; message: string } = {
  code: 'not_finished', message: 'The text of the action is not finished: it has a gap, speaks of an attachment that is not there, says something to whoever works with the agent, names a telephone number, an account, an address or a link that the agent has read nowhere, addresses somebody as Mr or Ms without having read it, or has worked out a sum or a day of the week wrongly.',
}

interface Heard {
  /** The answers of the model in which it was told so. All that one answer asks for is told at once. */
  rounds: Set<number>
  /** What it was told, as it stands there. */
  written: Map<string, number>
}

export class UnfinishedTold {
  private readonly heard = new Map<string, Heard>()

  /**
   * `text`: what the agent hears in the place of its action. Null: nothing is open there, or it sends again what it was told of already. `nowhere` is for the
   * gateway then, which cannot know what the agent was given. `given` null: nobody can tell. `hasRoom`: it can answer twice more, once with a better text and
   * once to end. Without that, a "Mr" that is only guessed is no reason to use its last answer up. `today`: the day on which it writes. `here`: how those write who write to this area.
   */
  look(
    tool: { id: string; name: string; title: string; description: string; input: unknown }, input: JsonObject, round: number, given: Given | null, { hasRoom, ...reader }: Reader & { hasRoom: boolean; today: string },
  ): { text: string | null; nowhere: Unfinished[] } {
    const { texts, hasPlace, ...around } = textsOfInput(tool, tool.input, input)
    const nowhere = readNowhere(texts, given, reader, input)
    const found = [...unfinishedIn(texts, { ...around, today: reader.today }), ...nowhere].slice(0, MOST_UNFINISHED)
    const passes = { text: null, nowhere }
    if (found.length === 0 || (!hasRoom && !found.some(asksPerson))) return passes
    const before = this.heard.get(tool.name) ?? { rounds: new Set<number>(), written: new Map<string, number>() }
    const isNew = found.some(({ kind, written }) => (before.written.get(`${kind} ${written}`) ?? round) === round)
    if (!isNew || (!before.rounds.has(round) && before.rounds.size >= MOST_ROUNDS)) return passes
    before.rounds.add(round)
    for (const { kind, written } of found) if (!before.written.has(`${kind} ${written}`)) before.written.set(`${kind} ${written}`, round)
    this.heard.set(tool.name, before)
    return { text: tellIt(found, hasPlace), nowhere }
  }
}

/**
 * The same in the answer of an agent, for the steps behind it: they send it as it is, and none of them writes it anew. What goes along with it nobody knows
 * here. Null: nothing is open there.
 */
export function openInAnswer(agent: { id: string; title?: string; description?: string }, schema: unknown, answer: Json, given: Given | null, reader: Reader & { today: string }): string | null {
  const { texts, hasSubject } = textsOfInput({ id: agent.id, title: agent.title ?? '', description: agent.description }, schema, answer)
  const found = [...unfinishedIn(texts, { attachments: 'unknown', hasSubject, today: reader.today }), ...readNowhere(texts, given, reader, answer)].slice(0, MOST_UNFINISHED)
  if (found.length === 0) return null
  const lines = found.map((one) => `- ${one.path === '' ? WHAT[one.kind]('answer', one).replace('"answer"', 'It') : WHAT[one.kind](one.path.slice(1), one)}`)
  return `Your answer is used as it stands, and ${found.every(isWorkedOut) ? 'something in it is worked out wrongly' : found.every(isKnown) ? 'it asks for something that has been written already' : found.every(isOfWriter) ? 'something is not right in what it says about its writer' : found.every(isOfForm) ? 'it speaks to somebody with the wrong word for “you”' : found.every(isOtherwise) ? 'whoever reads it can take something in it for something else' : 'it is not finished'}:\n${lines.join('\n')}\n${adviceFor(found).join(' ')} When everything stands there on purpose, give the same answer again.`
}

const FILL = 'Fill each gap with what you know from this case. What you do not know, look up with your tools. Never make it up: where you cannot find it, write the text so that it does not need it.'

const LOOK_UP = 'Take each telephone number, account, address and link from what you have read, or look it up with your tools. Never write one from memory: where you cannot find it, write the text without it.'
const ADDRESS = 'A first name does not say it. Take the form of address from what you have read, or look it up with your tools. Where nothing says it, write the whole name without it, such as “Dear Kim Weber” or “Guten Tag Kim Weber”.'
const IN_ITS_LETTERS = 'Write the words in other letters in the language of the rest, because whoever reads the text does not know what they mean.'
/** The mistake can be in the number before it, and the day can be the wrong one. So it is not told to put in what comes out. */
const WORK_OUT = 'Look at each of these numbers and days again in what you have read, and work them out anew. Correct the one that is wrong: that can be what comes out, or what stands before it.'
/** When nothing is found for it, a question without the number looks as if nobody had read the letter. */
const HAVE_IT = 'Do not ask for what stands there already: whoever reads the text has written it, and would write it again. Use it, and look it up with your tools. When nothing is found for it, or it is not the one that you need, name it in the text and say what is wrong with it.'
/** Whoever reads a name under a letter asks for this person. */
const SIGN = 'Do not make up a person: whoever gets the text asks for them. Sign with the name of the team or the company as you have read it, or as your instructions say. When nothing says it, end without a name.'
const NO_HUMAN = 'You are an AI agent, and whoever reads the text has a right to know it. Say so, or leave the sentence out, and say how they reach a person when you know that.'
/** One form in a letter, also in "schick uns" and "schicken Sie uns", which no program sees. */
const ONE_FORM = 'Speak to whoever gets the text in the same way from the greeting to the last line, also in the verbs, such as “schick” or “schicken Sie”. Use the form that your instructions say. When they say none, use the one in which whoever gets the text writes, and otherwise the one for people whom you do not know: “Sie”, “vous”, “usted”, “Lei”, “u”, “o senhor”, “Pan”.'
const IN_WORDS = 'Write the month as a word in the language of the text, such as “3 April 2027” or “3. April 2027”: then a day can only be one. When nothing that you have read says which day is meant, look it up, and do not guess.'
const AS_THEY_WRITE = 'Write numbers as the language of the text writes them: “1,250.50” in English, “1.250,50” in German, Dutch or Italian, “1 250,50” in French, Polish or Swedish. In the answers of your tools a point always stands before the parts.'
const BY_THE_CLOCK = 'A time that ends in “Z”, “UTC” or “+00:00” is the one of Greenwich, and most systems write it so. Write times and days by the clock that is named here, or by the one of whoever gets the text when something says where they are. Then write beside the time which clock it is, such as “14:00 UTC” or “9:00 in New York”.'
const isOtherwise = ({ kind }: Pick<Unfinished, 'kind'>): boolean => kind === 'other_day' || kind === 'other_number' || kind === 'other_clock'
const isOfForm = ({ kind }: Pick<Unfinished, 'kind'>): boolean => kind === 'form_of_you'
const isKnown = ({ kind }: Pick<Unfinished, 'kind'>): boolean => kind === 'known'
const isHuman = ({ kind }: Pick<Unfinished, 'kind'>): boolean => kind === 'human'
const isOfWriter = (one: Pick<Unfinished, 'kind'>): boolean => one.kind === 'signed' || isHuman(one)
const isWorkedOut = ({ kind }: Pick<Unfinished, 'kind'>): boolean => kind === 'sum' || kind === 'weekday'
const adviceFor = (found: readonly Unfinished[]): string[] => {
  const has = (...kinds: UnfinishedKind[]): boolean => found.some(({ kind }) => kinds.includes(kind))
  return [...(has('gap', 'attachment', 'to_us') ? [FILL] : []), ...(has('nowhere') ? [LOOK_UP] : []), ...(has('salutation') ? [ADDRESS] : []), ...(has('sum', 'weekday') ? [WORK_OUT] : []), ...(has('letters') ? [IN_ITS_LETTERS] : []), ...(has('known') ? [HAVE_IT] : []), ...(has('signed') ? [SIGN] : []), ...(has('human') ? [NO_HUMAN] : []), ...(has('form_of_you') ? [ONE_FORM] : []), ...adviceOfOtherwise(has)]
}
const adviceOfOtherwise = (has: (kind: UnfinishedKind) => boolean): string[] => [...(has('other_day') ? [IN_WORDS] : []), ...(has('other_number') ? [AS_THEY_WRITE] : []), ...(has('other_clock') ? [BY_THE_CLOCK] : [])]
/** What its writer was never given: a number, an address, a word in other letters, and whether somebody is a man or a woman. And what it was given, and asks for all the same, as whom it signs, with which word for "you" it speaks, and what its reader takes for something else. */
const readNowhere = (texts: Parameters<typeof nowhereIn>[0], given: Given | null, reader: Reader, input: Json): Unfinished[] => [...(given === null ? [] : [...nowhereIn(texts, given), ...strayIn(texts, given), ...salutationsOfTexts(texts, given), ...knownIn(texts, given), ...formsOfTexts(texts, given), ...otherwiseOfTexts(texts, given, reader, input)]), ...signedOfTexts(texts, given)]

/** What an agent hears of its answer to a person: what it has written from memory, whom it has addressed without knowing how, as whom it signs, with which word for "you" it speaks, what the person takes for something else, what it has worked out wrongly, and what the person has written already. */
export const openInWords = ({ fromMemory, guessed, worked, known }: { fromMemory: readonly string[]; guessed: readonly Unfinished[]; worked: readonly WorkedOut[]; known: readonly Unfinished[] }): string =>
  [
    ...(fromMemory.length > 0 ? [`Nothing that you have read says ${fromMemory.map((one) => `“${one}”`).join(' or ')}. ${LOOK_UP}`] : []),
    ...(guessed.length > 0 ? [...guessed.map((one) => `Your answer ${SAYS[one.kind as 'salutation' | 'signed' | 'human' | 'form_of_you' | 'other_day' | 'other_number' | 'other_clock'](one)}.`), ...adviceFor(guessed)] : []),
    ...(worked.length > 0 ? [`Your answer ${worked.slice(0, MOST_UNFINISHED).map((one) => SAYS[one.kind](one)).join('. It ')}. ${WORK_OUT}`] : []),
    ...(known.length > 0 ? [...known.map((one) => `Your answer ${SAYS.known(one)}.`), HAVE_IT] : []),
    `Write the whole answer again. ${guessed.some(isHuman) ? 'When somebody else says that sentence, and not you' : 'When you are sure of it'}, give the same answer again.`,
  ].join(' ')

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
/** `4 March 2027` */
const dayInWords = (day: string): string => new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`))
const haveRead = (read: string | undefined): string => (read === undefined ? '' : `. You have read “${read}”`)
/** `Friday, 8 January 2027 at 15:00`, and of a day alone `Saturday, 3 April 2027`. */
const hereInWords = (is: string): string => new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', ...(is.includes('T') && { timeStyle: 'short' as const }), timeZone: 'UTC' }).format(new Date(`${is.slice(0, is.includes('T') ? 19 : 10)}${is.includes('T') ? '' : 'T12:00:00'}Z`))
/** The same of a field and of a whole answer. */
const SAYS = {
  other_clock: ({ written, read = '', is }: Pick<Unfinished, 'written' | 'read' | 'is'>) => `says “${written}”, and you have read “${read}”, which is the time of Greenwich${is == null ? '' : `. By the clock of ${is.slice(is.indexOf('[') + 1, -1)} it is ${hereInWords(is)}`}`,
  other_day: ({ written, read, is }: Pick<Unfinished, 'written' | 'read' | 'is'>) => `says “${written}”, and ${is == null ? 'that can be two days: to some the day stands first, and to others the month' : `whoever reads it takes it for ${dayInWords(is)}`}${haveRead(read)}`,
  other_number: ({ written, read, is }: Pick<Unfinished, 'written' | 'read' | 'is'>) => `says “${written}”, and in the language of the text that is ${is == null ? 'not more than a thousand: there this sign stands before the parts of a whole' : is}${haveRead(read)}`,
  salutation: ({ written, read }: Pick<Unfinished, 'written' | 'read'>) => `says “${written}”, and ${read === undefined ? 'nothing that you have read says whether that is a man or a woman' : `you have read “${read}”`}`,
  signed: ({ written, read }: Pick<Unfinished, 'written' | 'read'>) => (read === undefined ? `is signed by “${written}”, or says that this is its writer, and nothing that you have read says who that is` : `is signed by “${written}”, and that is whoever gets it: it begins with “${read}”`),
  human: ({ written }: Pick<Unfinished, 'written'>) => `says “${written}”, and you are an AI agent`,
  form_of_you: ({ written, read = '', inField }: Pick<Unfinished, 'written' | 'read' | 'inField'>) => (inField ? `speaks to one person in two ways: it says “${written}” and “${read}”` : `says “${written}”, and “${read}” stands in what you have read. That is the other one of the two words for “you”`),
  known: ({ written, read = '' }: Pick<Unfinished, 'written' | 'read'>) => `asks “${written}”, and “${read}” stands in what you have read`,
  sum: ({ written, is }: Pick<Unfinished, 'written' | 'is'>) => `says “${written}”, and ${is == null ? 'what stands above it does not make that' : `that makes ${is}`}`,
  weekday: ({ written, is }: Pick<Unfinished, 'written' | 'is'>) => `says “${written}”, and that day is ${is == null ? 'another day of the week' : `a ${DAYS[Number(is) - 1]}`}`,
}

const WHAT: Record<UnfinishedKind, (field: string, found: Unfinished) => string> = {
  gap: (field, { written }) => `"${field}" has a gap that nobody has filled in: “${written}”`,
  attachment: (field, { written }) => `"${field}" speaks of an attachment, and nothing is attached to this action: “${written}”`,
  to_us: (field, { written }) => `"${field}" says something to whoever works with you, and not to whoever gets the text: “${written}”`,
  nowhere: (field, { written }) => `"${field}" names “${written}”, and nothing that you have read says so`,
  salutation: (field, found) => `"${field}" ${SAYS.salutation(found)}`,
  signed: (field, found) => `"${field}" ${SAYS.signed(found)}`,
  human: (field, found) => `"${field}" ${SAYS.human(found)}`,
  form_of_you: (field, found) => `"${field}" ${SAYS.form_of_you(found)}`,
  other_day: (field, found) => `"${field}" ${SAYS.other_day(found)}`,
  other_number: (field, found) => `"${field}" ${SAYS.other_number(found)}`,
  other_clock: (field, found) => `"${field}" ${SAYS.other_clock(found)}`,
  known: (field, found) => `"${field}" ${SAYS.known(found)}`,
  sum: (field, found) => `"${field}" ${SAYS.sum(found)}`,
  weekday: (field, found) => `"${field}" ${SAYS.weekday(found)}`,
  // the gateway finds these, and tells them in its own words (`gateway/confirmed.ts`, `gateway/of-others.ts`, `gateway/grants.ts`, `not-attached`)
  marks: (field, { written }) => toldOfMarks(`"${field}"`, [written]),
  messages: (field, { written }) => `"${field}" goes out as more text messages than it has to: “${written}”`,
  wrong_amount: (field, { written }) => `"${field}" says “${written}”, and where that was read it is without the tax, in cents or in another currency`,
  not_attached: (field, { written }) => `"${field}" speaks of something that did not come with their letter: “${written}”`,
  granted: (field, { written }) => `"${field}" gives something at the cost of this company: “${written}”`,
  promised: (field, { written }) => `"${field}" says that we have promised something: “${written}”`,
  of_another: (field, { written, read }) => `"${field}" names “${written}”, and that belongs to ${read ?? 'somebody else'}`,
  for_colleagues: (field, { written }) => `"${field}" says “${written}”, and that is for colleagues`,
  closed_link: (field, { written }) => `"${field}" names “${written}”, and only colleagues can open that`,
  letters: (field, { written, language = '' }) => `"${field}" says “${written}” with the letters of ${nameOfLanguage(language)}, and nothing that you have read says so`,
  // the gateway knows that, and not the step
  language: (field, { written }) => `"${field}" is in another language than the one of whoever gets it: “${written}”`,
}

function tellIt(found: readonly Unfinished[], hasPlace: boolean): string {
  const kinds = new Set(found.map(({ kind }) => kind))
  const lines = found.map((one) => `- ${WHAT[one.kind](one.path.slice(1), one)}`)
  return [
    `${found.every(isWorkedOut) ? 'Something in the text of this action is worked out wrongly' : found.every(isKnown) ? 'The text of this action asks for something that has been written already' : found.every(isOfWriter) ? 'Something is not right in what the text of this action says about its writer' : found.every(isOfForm) ? 'The text of this action speaks to somebody with the wrong word for “you”' : found.every(isOtherwise) ? 'Whoever reads the text of this action can take something in it for something else' : 'The text of this action is not finished'}, and nobody can take it back once it is sent:\n${lines.join('\n')}${found.length === MOST_UNFINISHED ? '\nThere can be more of them.' : ''}\n`,
    ...(kinds.has('gap') ? [FILL] : []),
    ...(kinds.has('attachment') ? [hasPlace ? 'Attach what the text speaks of, or take the sentence out.' : 'This action takes no files. Take the sentence out, or say where the reader finds it.'] : []),
    ...(kinds.has('nowhere') ? [LOOK_UP] : []),
    ...(kinds.has('salutation') ? [ADDRESS] : []),
    ...(found.some(isWorkedOut) ? [WORK_OUT] : []),
    ...(kinds.has('letters') ? [IN_ITS_LETTERS] : []),
    ...(kinds.has('known') ? [HAVE_IT] : []),
    ...(kinds.has('signed') ? [SIGN] : []),
    ...(kinds.has('human') ? [NO_HUMAN] : []),
    ...(kinds.has('form_of_you') ? [ONE_FORM] : []),
    ...adviceOfOtherwise((kind) => kinds.has(kind)),
    ...(kinds.has('to_us') ? ['Take out what is not for the reader.'] : []),
    `Then ask for the action again with the whole text. When everything stands there on purpose, ask for it again with the same text${found.some(asksPerson) ? ': a person reads it before it goes out' : ''}.`,
  ].join(' ')
}
