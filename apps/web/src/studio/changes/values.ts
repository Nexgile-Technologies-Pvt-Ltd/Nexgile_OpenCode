/**
 * The values of a change as a person reads them (STU-7): "at most €8,000.00 a day for each agent" for a limit, "the role finance-lead"
 * for `role:finance-lead`. A value comes from the server as JSON and may be cut there, or come from a newer version of the format, so each
 * phrase reads what it needs, shows "…" for what is missing, and shows a word that it does not know as it is.
 */
import { isInformationClass, nameOfClass } from '@nexgile/agent-spec/classes'
import { CONTENT_HARMS, CONTENT_PLACES } from '@nexgile/agent-spec/content'
import type { Json } from '@nexgile/agent-spec/expr'
import { USUAL_FLOOR } from '@nexgile/agent-spec/documents'
import { nameOfPlace } from '@nexgile/agent-spec/holidays'
import { PROTECT_DOES } from '@nexgile/agent-spec/protect'
import { isScriptLanguage, PACKAGES_FROM, USUAL_BELOW, USUAL_LEAST, USUAL_SCRIPT_LIMITS, type Action, type AsBefore, type ChangedSince, type InParts, type Limit } from '@nexgile/agent-spec/schema'
import { USUAL_DAYS } from '@nexgile/agent-spec/working-days'
import { describeSchedule } from '@nexgile/shared/automations/schedule-describe'
import { holidayPlaceInWords, workingDaysInWords } from '@nexgile/shared/databases/working-days'
import { activeLanguage, dateTimeFormat, formatBytes, formatDateTime, formatLanguageName, formatList, formatPercent, numberFormat } from '../../format'
import { apart } from '../../shell/display'
import { questionName, severityWord } from '../content-rules/severity-words'
import { amountWords, approvalWords, asBeforeWords, changedSinceWords, COLUMNS, conditionWords, dayWords, expressionWords, durationWords, fixedCondition, inPartsWords, limitWords, mayDifferWords, numberWords, sameWords, templateWords, type StepTitles } from '../words'
import { fieldsOf, has, itemsOf, MISSING, type Phrase, raw, type Speaker, who, wordOf } from './phrase'

export { sources, who } from './phrase'
export type { Phrase, Speaker } from './phrase'

// --- Simple ones ------------------------------------------------------------------------------------------------------------------------

/** A title, an id or a path, as it is written. */
export const plain: Phrase = (value, say) => (value === '' ? say.t('studio.changes.value.emptyText') : raw(value))
export const number: Phrase = (value) => (typeof value === 'number' || typeof value === 'string' ? numberWords(value) : raw(value))
export const bound: Phrase = (value) => {
  const text = raw(value)
  if (/^\d{4}-\d\d-\d\d$/.test(text)) return dayWords(text)
  return /^\d{4}-\d\d-\d\dT/.test(text) ? formatDateTime(text) || text : numberWords(text)
}
/** Until when: a time of the day as it is written, or how long after the time for which it was planned. */
export const until: Phrase = (value, say) => (typeof value === 'string' && !value.includes(':') ? say.t('studio.changes.value.afterPlanned', { time: durationWords(say.t, value) }) : raw(value))
export const duration: Phrase = (value, say) => (typeof value === 'string' ? durationWords(say.t, value) : raw(value))
/** Two sizes never read the same: a rounded one names its bytes too. */
export const bytes: Phrase = (value) => {
  if (typeof value !== 'number') return raw(value)
  const unit = value >= 1024 ** 2 ? 1024 ** 2 : 1024
  const isRounded = value > 1024 && !Number.isInteger((value / unit) * 10)
  return isRounded ? `${formatBytes(value)} (${numberFormat(activeLanguage(), { style: 'unit', unit: 'byte', unitDisplay: 'long' }).format(value)})` : formatBytes(value)
}
export const yesNo: Phrase = (value, say) => (value === true ? say.t('studio.changes.value.yes') : value === false ? say.t('studio.changes.value.no') : raw(value))
export const moment: Phrase = (value) => (typeof value === 'string' ? formatDateTime(value) || value : raw(value))
export const money: Phrase = (value) => {
  const { amount, currency } = fieldsOf(value)
  return typeof amount === 'string' && typeof currency === 'string' ? amountWords(amount, currency) : raw(value)
}
/** A condition that says the same each time is "true" here: the sentence around it says "only when". */
export const condition: Phrase = (value, say) => {
  if (typeof value !== 'string') return raw(value)
  const fixed = fixedCondition(value)
  return fixed === null ? conditionWords(say.t, value, say.titles) : fixed ? say.t('studio.changes.value.true') : say.t('studio.changes.value.false')
}
/** The last day on which something holds, or that there is none. */
export const lastDay: Phrase = (value, say) => (value === null ? say.t('studio.changes.value.noLastDay') : typeof value === 'string' ? dayWords(value) : raw(value))
/** "PROTECTED", as it stands on the page of a document. */
export const informationClass: Phrase = (value) => (isInformationClass(value) ? nameOfClass(value) : raw(value))
export const day: Phrase = (value) => (typeof value === 'string' ? dayWords(value) : raw(value))
export const names: Phrase = (value, say) => (Array.isArray(value) ? (value.length > 0 ? formatList(value.map(raw)) : say.t('studio.changes.value.none')) : raw(value))

/** A number with what it counts, in the right form: "1 item", "2 items". */
export const count = (what: 'characters' | 'items' | 'tokens' | 'times' | 'rounds' | 'runs' | 'results' | 'people' | 'messages' | 'answers' | 'rows'): Phrase => (value, say) =>
  typeof value === 'number' ? say.t(`studio.changes.count.${what}`, { count: value, number: numberWords(value) }) : raw(value)

/** The lines of a table from a file that are only on this side, the first ones of them. Null: it has none. */
export const rowsOfFile = (value: Json | undefined, say: Speaker): string | null => {
  const { lines, different } = fieldsOf(value)
  if (!Array.isArray(lines) || lines.length === 0) return null
  const more = Number(different) - lines.length
  return [...lines.map(raw), ...(more > 0 ? [say.t('studio.changes.value.moreRows', { count: more, number: numberWords(more) })] : [])].join('\n')
}

/** A word of the format, such as `final` or `before_effect`. One that this app does not know yet stays as it is. */
export const word = (group: string): Phrase => (value, say) => (typeof value === 'string' ? wordOf(group, value, say) : raw(value))

/** What a package asks of a text (SAF-1): what is looked for, where, and what follows. Of a rule of the package that this app does not know, the words of the file. */
export const textRule: Phrase = (value, say) => {
  const { kinds, name, words, pattern, about, level, places, then, severity } = fieldsOf(value)
  const wordFor = (key: string, one: Json): string => say.t(key, { defaultValue: raw(one) })
  const kindFor = (one: Json) => (isHarm(one) ? wordFor(`studio.contentRules.harm.${one}`, one) : wordFor(`studio.unit.contentKind.${raw(one)}`, one))
  const looksFor = has(kinds) ? formatList(itemsOf(kinds).map(kindFor))
    : has(about) ? raw(about)
    : formatList([...itemsOf(words).map((one) => `“${raw(one)}”`), ...(has(pattern) ? [say.t('studio.changes.value.textRulePattern', { pattern: raw(pattern) })] : [])])
  const from = has(level) && level !== 'low' ? say.t('studio.changes.value.textRuleFrom', { what: looksFor, level: wordFor(`studio.contentRules.harm.level.${raw(level)}`, level) }) : looksFor
  const at = itemsOf(places ?? (has(about) ? ['to_system'] : [...CONTENT_PLACES]))
  return say.t('studio.changes.value.textRule', {
    what: has(name) ? say.t('studio.changes.value.textRuleNamed', { name: raw(name), what: from }) : from || MISSING,
    places: contentPlaces([...at], say),
    then: has(severity) ? say.t('studio.changes.value.textRuleSeverity', { then: word('textRule')(then, say), severity: howBad(severity, say) }) : word('textRule')(then, say),
  })
}
/** How bad a find is, in the words for a judge's result. */
export const howBad: Phrase = (value, say) => severityWord(say.t, raw(value))
/** Where texts are looked at: "everywhere", or the names of the places in the order of the page. */
export const contentPlaces: Phrase = (value, say) => {
  const at = itemsOf(value)
  return at.length === CONTENT_PLACES.length ? say.t('studio.contentRules.at.all') : formatList(CONTENT_PLACES.filter((place) => at.includes(place)).map((place) => say.t(`studio.contentRules.at.${place}`)))
}
/** The ready questions that a model asks. */
export const questions: Phrase = (value) => formatList(itemsOf(value).map((one) => `“${questionName(raw(one))}”`))
/** A rule in words: "Discounts": No discount above 10 percent is promised. (how bad, where, and with how many texts) */
export const ruleInWords: Phrase = (value, say) => {
  const { name, rule, severity, places, against, fine } = fieldsOf(value)
  const texts = itemsOf(against).length + itemsOf(fine).length
  return [
    say.t('studio.changes.value.topic', { name: raw(name), about: raw(rule) }),
    say.t('studio.changes.value.ruleInWords', { severity: howBad(severity, say), places: places === undefined ? say.t('studio.changes.value.usualPlaces') : contentPlaces(places, say) }),
    ...(texts > 0 ? [say.t('studio.changes.value.ruleTexts', { count: texts, number: numberWords(texts) })] : []),
  ].join(' ')
}
/** A topic that an agent speaks about: "Computers": Laptops, screens and printers. */
export const topic: Phrase = (value, say) => {
  const { name, about } = fieldsOf(value)
  return say.t('studio.changes.value.topic', { name: raw(name), about: raw(about) })
}
export const topicNames: Phrase = (value) => formatList(itemsOf(fieldsOf(value).topics).map((one) => `“${raw(fieldsOf(one).name)}”`))
/** What a person reads, one text for all or one for each language. */
export const saidByLanguage = (value: Json | undefined, say: Speaker): string | null =>
  value === undefined ? null : typeof value === 'string' ? value : Object.entries(fieldsOf(value)).map(([language, text]) => say.t('studio.changes.value.inLanguage', { language, text: raw(text) })).join('\n')
const isHarm = (value: Json): value is string => typeof value === 'string' && (CONTENT_HARMS as readonly string[]).includes(value)

/** Whatever stands there: a text with values in it, a number, a list, or fields with their values. */
export const any: Phrase = (value, say) => {
  if (value === undefined) return MISSING
  if (value === null) return say.t('studio.changes.value.nothing')
  if (typeof value === 'boolean') return yesNo(value, say)
  if (typeof value === 'number') return numberWords(value)
  if (typeof value === 'string') return value === '' ? say.t('studio.changes.value.emptyText') : templateWords(say.t, value, say.titles)
  if (Array.isArray(value)) return value.length > 0 ? value.map((item) => inner(item, say)).join(', ') : say.t('studio.changes.value.emptyList')
  return fieldList(value, say)
}
const inner = (value: Json, say: Speaker): string => (typeof value === 'object' && value !== null && !Array.isArray(value) ? `(${any(value, say)})` : any(value, say))
const fieldList = (value: Json | undefined, say: Speaker): string => {
  const all = Object.entries(fieldsOf(value))
  return all.length > 0 ? all.map(([name, field]) => `${name}: ${field === undefined ? MISSING : inner(field, say)}`).join(', ') : say.t('studio.changes.value.none')
}

/** Several of them, or one. */
export const whoAll: Phrase = (value, say) => formatList(itemsOf(value).map((one) => who(one, say)))
/** "Names of people and Phone numbers": what a step hides. */
export const contentKinds: Phrase = (value, say) => formatList(itemsOf(value).map((one) => say.t(`studio.unit.contentKind.${raw(one)}`)))
/** One person outside the company: the address, with the name for the greeting. */
export const outsidePerson: Phrase = (value, say) => {
  const { email, name } = fieldsOf(value)
  return has(name) ? say.t('studio.changes.value.outsidePerson', { name: any(name, say), email: any(email, say) }) : any(email, say)
}
export const outside: Phrase = (value, say) => formatList(itemsOf(fieldsOf(value).people).map((one) => outsidePerson(one, say))) || MISSING
/** How many of those outside have to say yes: "3 of them", "one of each group". */
export const enough: Phrase = (value, say) => (typeof value === 'number' ? say.t('studio.changes.value.enough', { number: numberWords(value) }) : wordOf('enough', raw(value), say))
/** Which answer of a form is a yes. */
export const yesAnswer: Phrase = (value, say) => {
  const { field, is } = fieldsOf(value)
  return say.t('studio.changes.value.yesAnswer', { field: any(field, say), answer: any(is, say) })
}
/** One line of an email that says what the question is about. */
export const mailFact: Phrase = (value, say) => {
  const { label, value: own } = fieldsOf(value)
  return `${apart(any(label, say))}: ${any(own, say)}`
}
/** A tool that people without an account may have, and how they prove first that the result is theirs. */
export const visitorTool: Phrase = (value, say) => {
  const { use, proof } = fieldsOf(value)
  const { email, number } = fieldsOf(proof)
  const tool = plain(use, say)
  return email !== undefined ? say.t('studio.changes.visitorTool.email', { tool }) : number !== undefined ? say.t('studio.changes.visitorTool.number', { tool }) : tool
}
/** The subject of an email in the first of its languages. */
export const mail: Phrase = (value, say) => {
  const texts = fieldsOf(fieldsOf(value).texts)
  return any(fieldsOf(texts.en ?? texts.de).subject, say)
}
/** `action:book-refund` is "the action book-refund, which can change something". */
export const named: Phrase = (value, say) => {
  const [, kind, name] = /^([a-z]+):(.+)$/s.exec(raw(value)) ?? []
  return kind && name ? wordOf('named', kind, say, { name }) : raw(value)
}
export const tools: Phrase = (value, say) => (Array.isArray(value) && value.length > 0 ? formatList(value.map((one) => named(one, say))) : names(value, say))
/** What an agent may use, and what its helpers may use through it. */
export const toolsOfTeam: Phrase = (value, say) => {
  const { tools: own, team: helpers } = fieldsOf(value)
  return tools([...new Set([...itemsOf(own), ...itemsOf(fieldsOf(helpers).tools)])], say)
}
/** What a package gives to a flow or an agent of another package, and what has to come back. */
export const expected: Phrase = (value, say) => {
  const { input, output, changes } = fieldsOf(value)
  const said = say.t(has(output) ? 'studio.changes.value.expected' : 'studio.changes.value.expectedDone', { given: fieldNames(input, say), back: fieldNames(output, say) })
  return changes === true ? say.t('studio.changes.value.expectedChanges', { expected: said }) : said
}
/** One helper: its name, and which objects it may change. Of one of another package, what is expected of it. */
export const helper: Phrase = (value, say) => {
  const { agent, hands_over: objects, package: other, release, expects } = fieldsOf(value)
  if (has(other)) return say.t('studio.changes.value.helperOfOther', { name: raw(agent), package: raw(other), release: raw(release), expected: expected(expects, say) })
  return itemsOf(objects).length > 0 ? say.t('studio.changes.value.helperWrites', { name: raw(agent), objects: formatList(itemsOf(objects).map(raw)) }) : raw(agent)
}
/** A prompt of a server in the instructions of an agent, and what it gets. */
export const prompt: Phrase = (value, say) => {
  const { read, with: given } = fieldsOf(value)
  return Object.keys(fieldsOf(given)).length > 0 ? say.t('studio.changes.value.promptWith', { name: raw(read), values: any(given, say) }) : raw(read)
}
/** Who may talk with an agent, and what one conversation may cost. */
export const chat: Phrase = (value, say) => {
  const { open_to: people, budget } = fieldsOf(value)
  return say.t('studio.changes.value.chat', { who: formatList(itemsOf(people).map((one) => who(one, say))) || MISSING, money: money(fieldsOf(budget).money, say) })
}
/** What an agent hears of what was said before in a conversation. */
export const history: Phrase = (value, say) => {
  const { last = 8, older = 'summary' } = fieldsOf(value)
  return say.t('studio.changes.value.history', { last: count('messages')(last, say), older: word('older')(older, say) })
}
/** The question that an agent is asked from time to time. */
export const question: Phrase = (value) => raw(fieldsOf(value).question)
/** What a program that an agent writes may take. */
export const calculates: Phrase = (value, say) => {
  const { seconds: time, memory_mb: memory } = fieldsOf(value)
  return has(memory) ? say.t('studio.changes.value.calculatesWithin', { time: seconds(time, say), memory: megabytes(memory, say) }) : say.t('studio.changes.value.calculates', { time: seconds(time, say) })
}
/** What an agent keeps, for whom and for how long. */
export const memory: Phrase = (value, say) => {
  const { about, what, keep } = fieldsOf(value)
  return say.t(has(about) ? 'studio.changes.value.memoryAbout' : 'studio.changes.value.memory', { what: raw(what), about: raw(about), keep: duration(keep, say) })
}
/** What of a case is worth keeping, and whether a person is asked. */
export const proposes: Phrase = (value, say) => {
  const { kinds, ask } = fieldsOf(value)
  return say.t(ask === false ? 'studio.changes.value.proposesAlone' : 'studio.changes.value.proposes', { kinds: formatList(itemsOf(kinds).map((kind) => `“${raw(kind)}”`)) || MISSING })
}
/** "0.8" is 80 %. */
export const percent: Phrase = (value) => (typeof value === 'number' ? formatPercent(value) : raw(value))
export const share: Phrase = (value) => (has(value) && Number.isFinite(Number(value)) ? numberFormat(activeLanguage(), { style: 'percent', maximumFractionDigits: 0 }).format(Number(value)) : raw(value))
/** How many sentences of an answer need a source (SAF-5), and what follows when there are fewer. */
export const sourcesOfAnswer: Phrase = (value, say) => {
  const { every_sentence: isOn, what_was_done: ofWork, every_question: ofAsked, least = USUAL_LEAST, below = USUAL_BELOW, model } = fieldsOf(value)
  if (isOn === false && ofWork !== true && ofAsked !== true) return say.t('studio.changes.value.sourcesOff')
  const isOnlyAsked = isOn === false && ofWork !== true
  const words = { least: share(least, say), below: word(isOnlyAsked ? 'askedBelow' : isOn === false ? 'workBelow' : 'sourcesBelow')(below, say), ...(has(model) && { model: raw(model) }) }
  const withAsked = (sources: string): string => (ofAsked === true ? say.t('studio.changes.value.allAskedToo', { sources }) : sources)
  if (isOnlyAsked) return say.t(has(model) ? 'studio.changes.value.allAskedWithModel' : 'studio.changes.value.allAsked', words)
  if (isOn === false) return withAsked(say.t(has(model) ? 'studio.changes.value.workWithModel' : 'studio.changes.value.work', words))
  const sources = say.t(has(model) ? 'studio.changes.value.sourcesWithModel' : 'studio.changes.value.sources', words)
  return withAsked(ofWork === true ? say.t('studio.changes.value.workToo', { sources }) : sources)
}
/** What an agent remembers when a test begins. */
export const remembered: Phrase = (value, say) =>
  itemsOf(value).map((one) => {
    const { agent, about, text } = fieldsOf(one)
    return say.t(has(about) ? 'studio.changes.value.rememberedAbout' : 'studio.changes.value.remembered', { agent: raw(agent), about: raw(about), text: raw(text) })
  }).join('; ') || MISSING
/** What the systems answered in a real case: thousands can stand in one test, so only their number is said. */
export const recorded: Phrase = (value, say) => count('answers')(itemsOf(value).length, say)
/** What flows and agents of other packages answer in a test. */
export const othersInTest: Phrase = (value, say) => formatList(itemsOf(value).map((one) => {
  const { package: other, workflow, agent, gave, refused } = fieldsOf(one)
  const name = `${raw(other)}/${raw(workflow ?? agent)}`
  return has(refused) ? say.t('studio.changes.value.otherRefused', { name, code: raw(fieldsOf(refused).code) }) : say.t('studio.changes.value.otherGave', { name, gave: any(gave, say) })
})) || MISSING
export const team: Phrase = (value, say) => formatList(itemsOf(fieldsOf(value).helpers).map((one) => helper(one, say))) || MISSING

// --- The shape of data ------------------------------------------------------------------------------------------------------------------

export const dataType: Phrase = (value, say) => {
  const { type, format, currency } = fieldsOf(value)
  if (typeof type !== 'string') return raw(type)
  if (typeof format !== 'string') return wordOf('type', type, say)
  const written = wordOf('format', format, say)
  return typeof currency === 'string' ? say.t('studio.changes.value.inCurrency', { what: written, currency }) : written
}
/** A field that came or went: "text, has to be there". */
export const field: Phrase = (value, say) => {
  const { required } = fieldsOf(value)
  return required === undefined ? dataType(value, say) : say.t(required === true ? 'studio.changes.value.fieldNeeded' : 'studio.changes.value.fieldOptional', { type: dataType(value, say) })
}
/** The names of the fields of an input or an output. */
export const fieldNames: Phrase = (value, say) => {
  const { properties, type } = fieldsOf(value)
  return type === 'object' ? names(properties === undefined ? undefined : Object.keys(fieldsOf(properties)), say) : dataType(value, say)
}
/** The fields of a business object. */
export const objectFields: Phrase = (value, say) => {
  const { fields } = fieldsOf(value)
  return fields === undefined ? MISSING : names(Object.keys(fieldsOf(fields)), say)
}

// --- Actions ----------------------------------------------------------------------------------------------------------------------------

/** "At most EUR 5,000.00 a day for each agent." Several limits all hold. */
export const limit: Phrase = (value, say) => sentences(value, (whole) => limitWords(say.t, whole as Limit))
/** Who has to say yes, and all that belongs to it. */
export const approval: Phrase = (value, say) => sentences(value, (whole) => approvalWords(say.t, whole as Action['approval']))
/** Only who has to say yes, and when. */
export const approvalShort: Phrase = (value, say) => sentences(value, (whole) => approvalWords(say.t, whole as Action['approval']).slice(0, 1))
export const approvalWhen: Phrase = (value, say) => (value === 'always' || fixedCondition(raw(value)) === true ? say.t('studio.changes.value.always') : say.t('studio.changes.value.when', { condition: condition(value, say) }))
/** The words of a whole value. One that was cut on its way, or that is of a newer format, may have none. */
function sentences(value: Json | undefined, words: (value: Json) => string[]): string {
  if (typeof value !== 'object' || value === null) return raw(value)
  try {
    return words(value).join(' ') || raw(value)
  } catch {
    return raw(value)
  }
}
export const asBefore: Phrase = (value, say) => sentences(value, (whole) => asBeforeWords(say.t, whole as AsBefore))
export const changedSince: Phrase = (value, say) => sentences(value, (whole) => [changedSinceWords(say.t, whole as ChangedSince)])
export const keptSame: Phrase = (value, say) => sentences(value, (whole) => sameWords(say.t, whole as Record<string, string>, say.titles))
export const mayDiffer: Phrase = (value, say) => sentences(value, (whole) => mayDifferWords(say.t, whole as Record<string, string>))
export const inParts: Phrase = (value, say) => sentences(value, (whole) => inPartsWords(say.t, whole as InParts))
export const together: Phrase = (value, say) => money(fieldsOf(value).max_amount, say)
/** How the business system gets the key of an order. */
export const keySent: Phrase = (value, say) => {
  if (value === 'none') return say.t('studio.changes.value.keyNone')
  if (value === 'connection') return say.t('studio.changes.value.keyConnection')
  const { header, field } = fieldsOf(value)
  if (has(header)) return say.t('studio.changes.value.keyHeader', { name: raw(header) })
  return has(field) ? say.t('studio.changes.value.keyField', { name: raw(field) }) : raw(value)
}
export const undo: Phrase = (value, say) => (value === null ? say.t('studio.changes.value.noAction') : say.t('studio.changes.word.named.act', { name: raw(value) }))
/** The person that a workflow decides about, who can look at the decision again, and how the person asks for that. */
export const decidesAbout: Phrase = (value, say) => {
  const { person, review } = fieldsOf(value)
  const { by, how } = fieldsOf(review)
  return say.t('studio.changes.value.decidesAbout', { person: raw(person), who: who(by, say), how: raw(how) })
}
/** What makes two orders the same. */
export const keyParts: Phrase = (value, say) => (Array.isArray(value) && value.length > 0 ? formatList(value.map((part) => any(part, say))) : any(value, say))

// --- Calls ------------------------------------------------------------------------------------------------------------------------------

export const callKind: Phrase = (value, say) => {
  const call = fieldsOf(value)
  const kind = 'page' in call ? 'page' : 'browse' in call ? 'browse' : 'action' in call ? 'app' : 'method' in call ? 'http' : 'tool' in call ? 'tool' : 'skill' in call ? 'skill' : 'resource' in call ? 'resource' : 'prompt' in call ? 'prompt' : 'function' in call ? 'function' : 'query' in call ? 'query' : 'question' in call ? 'question' : 'search' in call ? 'search' : 'facts' in call ? 'facts' : 'ask_facts' in call ? 'ask_facts' : 'ask_web' in call ? 'ask_web' : 'files_in' in call ? 'files' : 'fetch' in call ? 'fetch' : 'put' in call ? 'put' : 'make_folder' in call ? 'make_folder' : 'remove_file' in call ? 'remove_file' : 'change' in call ? 'record' : 'table' in call ? 'table' : null
  return kind ? wordOf('call', kind, say) : any(value, say)
}
/** A folder, or the record that has the files. */
export const filePlace: Phrase = (value, say) => {
  const { table, record } = fieldsOf(value)
  return has(table) ? say.t('studio.changes.value.filesOfRecord', { table: raw(table), record: any(record, say) }) : any(value, say)
}
export const callPerson: Phrase = (value, say) => {
  if (typeof value === 'string') return wordOf('person', value, say)
  const { column } = fieldsOf(value)
  return has(column) ? say.t('studio.changes.value.personColumn', { column: raw(column) }) : raw(value)
}
export const where: Phrase = (value, say) => {
  const { column, field, is, value: other, case: ofCase, today, or_empty } = fieldsOf(value)
  const with_ = ofCase !== undefined ? say.t('studio.changes.value.ofCase', { field: raw(ofCase) }) : today === undefined ? (other === undefined ? '' : any(other, say)) : say.t('studio.changes.value.today')
  const said = `${apart(raw(column ?? field))} ${word('is')(is, say)}${with_ === '' ? '' : ` ${with_}`}`
  return or_empty === undefined ? said : say.t('studio.changes.value.orEmpty', { condition: said })
}
/** How much newer documents count more in a search (KNW-9): "much, by the day it was made", or "after 90 days half as much, never below 0.3". */
export const searchAge: Phrase = (value, say) => {
  const { counts, half_after_days: days, never_below: floor, day: which, field } = fieldsOf(value)
  const how = typeof days === 'number' ? say.t('studio.changes.value.ageAfter', { count: days, number: numberWords(days), floor: raw(floor ?? USUAL_FLOOR) }) : word('ageCounts')(counts, say)
  const by = has(field) ? say.t('studio.changes.value.ageField', { field: raw(field) }) : has(which) ? word('ageDay')(which, say) : ''
  return by === '' ? how : `${how}, ${by}`
}
export const order: Phrase = (value, say) => {
  const columns = itemsOf(value)
  return columns.length === 0
    ? say.t('studio.changes.value.noOrder')
    : columns.map((one) => say.t('studio.changes.value.orderColumn', { column: raw(fieldsOf(one).column), direction: word('direction')(fieldsOf(one).direction, say) })).join(', ')
}

/** Which values of the results are more important, the most important first: "level: now, today, later". */
export const importance: Phrase = (value, say) =>
  Object.entries(fieldsOf(value)).map(([field, values]) => say.t('studio.changes.value.importance', { field, values: itemsOf(values).map((one) => any(one, say)).join(', ') })).join('; ')

// --- The business map -------------------------------------------------------------------------------------------------------------------

export const approved: Phrase = (value, say) => {
  const { by, at } = fieldsOf(value)
  return say.t('studio.changes.value.approvedBy', { who: who(by ?? MISSING, say), at: moment(at, say) })
}
/** Where an entry comes from: "the document refunds.pdf, page 4". */
/** How the lists stand that an agent reads and writes, place by place. */
export const formsOfLists: Phrase = (value, say) => {
  const forms = fieldsOf(value)
  const said = (['as', 'input', 'tools', 'knowledge', 'answer'] as const).flatMap((place) => (has(forms[place]) ? [say.t(`studio.changes.value.listsAt.${place}`, { form: word('lists')(forms[place], say) })] : []))
  return said.length > 0 ? formatList(said) : raw(value)
}
const endOfLink = (value: Json | undefined): string => raw(fieldsOf(value).object ?? fieldsOf(value).thing)
export const link: Phrase = (value, say) => {
  const { from, to } = fieldsOf(value)
  return say.t('studio.changes.value.link', { from: endOfLink(from), to: endOfLink(to) })
}
export const linkWhen: Phrase = (value, say) => {
  const { field, equals } = fieldsOf(value)
  return `${raw(field)} = ${any(equals, say)}`
}
export const ruleKind: Phrase = (value, say) => {
  const rule = fieldsOf(value)
  if (has(rule.decided_by)) return say.t('studio.changes.word.rule.decided_by', { name: who(rule.decided_by, say) })
  return 'table' in rule ? say.t('studio.changes.word.rule.table') : say.t('studio.changes.word.rule.expressions')
}

// --- Things and words ---------------------------------------------------------------------------------------------------------------------

/** What is done with a key, step by step, so that it is the common one (docs/agents/package-format.md#key-rules). Empty: it counts as it stands there. */
export function keyRuleLines(value: Json | undefined, say: Speaker): string[] {
  const { capitals, strip, strip_end, after, before, only, zeros, values, join, by_field } = fieldsOf(value)
  const text = (name: string, given: Json | undefined) => (given === undefined ? [] : [say.t(`studio.words.key.${name}`, { text: raw(given) })])
  return [
    ...(capitals === true ? [say.t('studio.words.key.capitals')] : []),
    ...text('strip', strip), ...text('strip_end', strip_end), ...text('after', after), ...text('before', before),
    ...(only === 'digits' || only === 'letters_and_digits' ? [say.t(`studio.words.key.only_${only}`)] : only === undefined ? [] : [raw(only)]),
    ...(zeros === undefined ? [] : [zeros === 'none' ? say.t('studio.words.key.zeros_none') : say.t('studio.words.key.zeros_to', { number: any(zeros, say) })]),
    ...(values === undefined ? [] : [say.t('studio.words.key.values', { values: keyValues(values, say) })]),
    ...text('join', join),
    ...Object.entries(fieldsOf(by_field)).map(([field, rule]) => say.t('studio.words.key.by_field', { field, rule: keyRule(rule, say) })),
  ]
}
/** The rules for single fields of a key. */
export const rulesOfFields: Phrase = (value, say) => keyRuleLines({ by_field: value ?? null }, say).join(' ')
export const keyRule: Phrase = (value, say) => keyRuleLines(value, say).join(' ') || say.t('studio.map.say.keyAsItIs')
export const keyValues: Phrase = (value, say) => formatList(itemsOf(value).map((one) => say.t('studio.changes.value.countsAs', { from: raw(fieldsOf(one).from), to: raw(fieldsOf(one).to) })))
export const keyZeros: Phrase = (value, say) => (value === 'none' ? say.t('studio.changes.value.zerosOff') : say.t('studio.changes.value.zerosTo', { number: any(value, say) }))
export const keyOfFields: Phrase = (value, say) => names(Array.isArray(value) ? value : [value ?? null], say)
export const thingPart: Phrase = (value, say) => {
  const { object, key, match } = fieldsOf(value)
  return match === undefined ? say.t('studio.changes.value.thingPart', { object: raw(object), key: keyOfFields(key, say) }) : say.t('studio.changes.value.thingPartMatched', { object: raw(object), match: raw(match) })
}
export const partsOfThing: Phrase = (value) => formatList(Object.keys(fieldsOf(fieldsOf(value).in)).map((name) => raw(name)))
/** What a match compares in its two lists, field by field. */
export const compared: Phrase = (value, say) => (!Array.isArray(value) ? raw(value) : value.length === 0 ? names(value, say) : value.map((one) => {
  const { as, from, to } = fieldsOf(one)
  const key = `studio.map.match.field.${String(as)}`
  const what = say.t(key)
  return say.t('studio.map.match.row.compared', { what: what === key ? raw(as) : what, from: names(from, say), to: names(to, say) })
}).join('; '))
/** What a word stands for. */
export const standsFor: Phrase = (value, say) => {
  const { thing, number } = fieldsOf(value)
  return thing === undefined ? say.t('studio.changes.value.theNumber', { name: raw(number) }) : say.t('studio.changes.value.theThing', { name: raw(thing) })
}

/** "1 October", or null when it is no month. */
export const firstOfMonth = (month: unknown): string | null => (typeof month === 'number' && month >= 1 && month <= 12 ? dateTimeFormat(activeLanguage(), { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, month - 1, 1))) : null)
/** When the year of a company begins, and how people call one: "1 October, called after the year in which it ends". */
export const businessYear: Phrase = (value, say) => {
  const { begins_in: month, called_after: after } = fieldsOf(value)
  const begins = firstOfMonth(month) ?? raw(month)
  return after === 'start' || after === 'end' ? say.t(after === 'start' ? 'studio.changes.value.businessYear.start' : 'studio.changes.value.businessYear.end', { begins }) : begins
}

/** More of them would be a list of their own. */
const MOST_CLOSED = 6
/** A place whose public holidays are left out, as its people call it. */
export function holidayPlace(id: string): string {
  const [language, { en, de }] = [activeLanguage(), nameOfPlace(id)]
  return language.startsWith('en') ? en : language.startsWith('de') ? de : holidayPlaceInWords(id, language, en.includes(', ') ? en.slice(en.indexOf(', ') + 2) : undefined)
}
/** On which days a company works: "Monday – Friday, without public holidays (Germany, Berlin)". */
export const workingDays: Phrase = (value, say) => {
  const { week, holidays, days_off: closed } = fieldsOf(value)
  const days = itemsOf(closed).map((one) => dayWords(raw(one)))
  return workingDaysInWords({
    week: week === undefined ? USUAL_DAYS.week : itemsOf(week).map(raw), holidays: typeof holidays === 'string' ? holidayPlace(holidays) : null,
    closed: days.length === 0 ? null : days.length > MOST_CLOSED ? [...days.slice(0, MOST_CLOSED - 1), say.t('studio.classes.last.more', { count: days.length - MOST_CLOSED + 1 })] : days,
  }, activeLanguage(), (key, values) => say.t(key, values))
}

/** A condition of a row: a value, one of several, a range, or an expression. */
export const cell: Phrase = (value, say) => {
  if (Array.isArray(value)) return value.length === 1 ? any(value[0]!, say) : say.t('studio.changes.value.oneOfThese', { list: formatList(value.map((one) => any(one, say)), { type: 'disjunction' }) })
  if (typeof value !== 'object' || value === null) return any(value, say)
  if (typeof value.expr === 'string') return condition(value.expr, say)
  const ends = (['more', 'at_least', 'less', 'at_most'] as const).filter((end) => has(value[end])).map((end) => `${{ more: '>', at_least: '≥', less: '<', at_most: '≤' }[end]} ${bound(value[end], say)}`)
  return ends.length === 2 ? say.t('studio.changes.value.and', { left: ends[0]!, right: ends[1]! }) : (ends[0] ?? any(value, say))
}
/** The words of a condition or a formula over the rows of a table. Its columns have the names of the file where nobody knows their titles. */
const inRows = (say: Speaker): StepTitles => (typeof say.titles === 'object' && 'columns' in say.titles ? say.titles : COLUMNS)
export const rowsCondition: Phrase = (value, say) => condition(value, { ...say, titles: inRows(say) })
export const formula: Phrase = (value, say) => (typeof value === 'string' ? expressionWords(say.t, value, inRows(say)) : raw(value))
/** What agents may do with a column. */
export const rights: Phrase = (value, say) => (Array.isArray(value) ? formatList(value.map((one) => word('columnRight')(one, say))) : word('columnRight')(value ?? 'never', say))
/** "the role sales-de sees the rows where Region is “DE”". */
export const rowsOfRole: Phrase = (value, say) => {
  const { who: role, where: only, all } = fieldsOf(value)
  if (all === true) return say.t('studio.changes.value.rowsAll', { who: who(role, say) })
  return say.t('studio.changes.value.rowsWhere', { who: who(role, say), condition: rowsCondition(only, say) })
}
/** Where a table lies that agents may ask, and whose rows it gives. */
export const asked: Phrase = (value, say) => {
  const { connection, rows } = fieldsOf(value)
  return say.t('studio.changes.value.asked', { connection: raw(connection), rows: itemsOf(rows).map((one) => rowsOfRole(one, say)).join('; ') || say.t('studio.changes.value.askedByNobody') })
}
export const wordOfValues: Phrase = (value, say) => {
  const { word: said, values } = fieldsOf(value)
  return say.t('studio.changes.value.wordMeans', { word: raw(said), values: formatList(itemsOf(values).map(raw)) || MISSING })
}
/** The right answer of a number, for one time. */
export const known: Phrase = (value, say) => {
  const { from, to, is, where: only } = fieldsOf(value)
  // a number whose rows have no day has an answer for all of them
  if (!has(from) && !has(to)) return has(only) ? say.t('studio.changes.value.knownAllWhere', { is: number(is, say), condition: rowsCondition(only, say) }) : say.t('studio.changes.value.knownAll', { is: number(is, say) })
  const said = { is: number(is, say), from: day(from, say), to: day(to, say) }
  return has(only) ? say.t('studio.changes.value.knownWhere', { ...said, condition: rowsCondition(only, say) }) : say.t('studio.changes.value.known', said)
}
/** The table of rates that a number names, and by which day a rate counts. */
export const ratesOfNumber: Phrase = (value, say) => {
  const { object, day: by } = fieldsOf(value)
  return has(by) ? say.t('studio.changes.value.ratesOfNumberByDay', { object: raw(object), day: raw(by) }) : say.t('studio.changes.value.ratesOfNumber', { object: raw(object) })
}
/** The exchange rate that stands in each row: its currencies, or the fields that hold them. */
export const rateOfRow: Phrase = (value, say) => {
  const { from, to } = fieldsOf(value)
  return say.t('studio.changes.value.rateOfRow', { from: raw(from), to: raw(to) })
}
export const ratesOfObject: Phrase = (value, say) => {
  const { currency, since, rate, into, where: only } = fieldsOf(value)
  const said = { currency: raw(currency), since: raw(since), rate: raw(rate), into: raw(into) }
  return has(only) ? say.t('studio.changes.value.ratesOfObjectWhere', { ...said, condition: rowsCondition(only, say) }) : say.t('studio.changes.value.ratesOfObject', said)
}
export const row: Phrase = (value, say) => {
  const { when, then } = fieldsOf(value)
  const fits = Object.entries(fieldsOf(when)).map(([name, one]) => say.t('studio.changes.value.cell', { field: name, value: cell(one, say) }))
  return say.t('studio.changes.value.row', { when: fits.length > 0 ? formatList(fits) : say.t('studio.changes.value.always'), then: fieldList(then, say) })
}

/** The condition of a variant for one field. Null says that the field can be anything there. */
export const variantCell: Phrase = (value, say) => (value === null ? say.t('studio.changes.value.anything') : cell(value, say))
/** What a variant has of its own in a row of the basis. */
export const variantRow: Phrase = (value, say) => {
  const { when, then } = fieldsOf(value)
  const fits = Object.entries(fieldsOf(when)).map(([name, one]) => say.t('studio.changes.value.cell', { field: name, value: variantCell(one, say) }))
  const parts = [...(fits.length > 0 ? [say.t('studio.changes.value.variantRow', { when: formatList(fits) })] : []), ...(has(then) ? [say.t('studio.changes.value.variantRowThen', { then: fieldList(then, say) })] : [])]
  return parts.length > 0 ? parts.join(', ') : say.t('studio.changes.value.none')
}
/** "“Austria” for AT" */
export const variant: Phrase = (value, say) => {
  const { id, title, values } = fieldsOf(value)
  return say.t('studio.changes.value.variant', { title: raw(title ?? id), values: formatList(itemsOf(values).map((one) => any(one, say))) })
}
export const variants: Phrase = (value, say) => {
  const { by, of } = fieldsOf(value)
  return say.t('studio.changes.value.variants', { by: raw(by), list: formatList(itemsOf(of).map((one) => variant(one, say))) })
}
/** The variants for which a test runs, by their names in the files. */
export const variantsInTest: Phrase = (value, say) => {
  const { in: which, but } = fieldsOf(value)
  const names = Array.isArray(which) ? formatList(which.map(raw)) : say.t('studio.changes.value.variantsAll')
  const others = Object.keys(fieldsOf(but))
  return others.length === 0 ? names : say.t('studio.changes.value.variantsBut', { which: names, but: formatList(others) })
}

// --- Workflows --------------------------------------------------------------------------------------------------------------------------

/** What a step does, with the name of what it uses. */
export const step: Phrase = (value, say) => {
  const one = fieldsOf(value)
  if (typeof one.kind !== 'string') return any(value, say)
  if (one.kind === 'keep-in-knowledge') return wordOf('step', one.look !== undefined ? 'keep-in-knowledgeLook' : one.take_out !== undefined ? 'keep-in-knowledgeTakeOut' : one.kind, say, { name: raw(one.connection) })
  if (one.kind === 'write-file') return wordOf('step', one.kind, say, { name: any(one.name, say) })
  if (one.kind === 'protect') return wordOf('step', PROTECT_DOES.some((does) => does === one.do) ? `protect.${raw(one.do)}` : one.kind, say, { name: raw(one.key ?? MISSING) })
  const name = { agent: one.agent, read: one.read, rule: one.rule, action: one.action, script: one.script, code: one.function, improve: one.agent, plan: one.agent, computer: one.agent, workbench: one.agent, remember: one.name, workflow: one.workflow, end: one.result }[one.kind]
  return wordOf('step', one.kind, say, { name: one.kind === 'ask' ? who(one.to ?? MISSING, say) : raw(name) })
}
/** How many steps, also inside others. */
export const steps: Phrase = (value, say) => {
  const all = fieldsOf(value).steps
  return Array.isArray(all) ? numberWords(countSteps(all)) : MISSING
}
function countSteps(value: Json | undefined): number {
  if (typeof value !== 'object' || value === null) return 0
  if (Array.isArray(value)) return value.reduce<number>((sum, one) => sum + countSteps(one), 0)
  const { kind, id, steps, branches, otherwise, on_failure } = value
  return (has(kind) && has(id) ? 1 : 0) + [steps, branches, otherwise, on_failure].reduce<number>((sum, one) => sum + countSteps(one), 0)
}
/** Behind which other one, and in what. */
export const standing: Phrase = (value, say) => {
  const { in: around, list, behind } = fieldsOf(value)
  const nameOf = (thing: Json | undefined) => raw(fieldsOf(thing).title ?? fieldsOf(thing).id)
  const place = has(behind) ? say.t('studio.changes.value.behind', { name: nameOf(behind) }) : say.t('studio.changes.value.first')
  if (!has(around)) return place
  const list_ = list === 'on_failure' ? 'studio.changes.value.inFailure' : list === 'otherwise' ? 'studio.changes.value.inOtherwise' : 'studio.changes.value.in'
  return say.t(list_, { place, name: nameOf(around) })
}
export const after: Phrase = (value, say) => (itemsOf(value).length > 0 ? names(value, say) : say.t('studio.changes.value.noStep'))
export const retry: Phrase = (value, say) => {
  const { attempts, wait, errors } = fieldsOf(value)
  return say.t('studio.changes.value.retry', { attempts: count('times')(attempts, say), wait: duration(wait, say), errors: word('errors')(errors ?? 'before_effect', say) })
}
export const seconds: Phrase = (value, say) => (typeof value === 'number' ? duration(`${value}s`, say) : raw(value))
export const megabytes: Phrase = (value) => (typeof value === 'number' ? numberFormat(activeLanguage(), { style: 'unit', unit: 'megabyte' }).format(value) : raw(value))
/** A package that may be installed on a workbench. `*` is every one that the area allows. */
export const packageOf: Phrase = (value, say) => (value === '*' ? say.t('studio.changes.value.packagesAll') : raw(value))
/** By where they come from: "pandas from PyPI; prettier from npm". */
export const packagesOf: Phrase = (value, say) => {
  const given = fieldsOf(value)
  return PACKAGES_FROM.filter((from) => itemsOf(given[from]).length > 0)
    .map((from) => say.t('studio.changes.value.packagesFrom', { names: formatList(itemsOf(given[from]).map((one) => packageOf(one, say))), from: wordOf('packages', from, say) })).join('; ')
}
/** What the commands of a workbench reach outside. */
export const reachedOf: Phrase = (value, say) => {
  const { sites, packages } = fieldsOf(value)
  const said = [...(itemsOf(sites).length > 0 ? [names(sites, say)] : []), ...(has(packages) ? [packagesOf(packages, say)] : [])]
  return said.length > 0 ? said.join('; ') : say.t('studio.changes.value.reachesNothing')
}
/** Which repository an agent works in, where that is, and with which branches. */
export const repositoryOf: Phrase = (value, say) => {
  const { connection, repository, from, branch } = fieldsOf(value)
  return [
    say.t('studio.changes.value.repository', { name: any(repository, say), connection: raw(connection) }),
    ...(has(from) ? [say.t('studio.changes.value.repositoryFrom', { branch: any(from, say) })] : []),
    ...(has(branch) ? [say.t('studio.changes.value.repositoryBranch', { branch: any(branch, say) })] : []),
  ].join(', ')
}
/** What a workbench is like: what is installed on it, and what it reaches. */
export const workbenchOf: Phrase = (value, say) => {
  const { image, network, repositories } = fieldsOf(value)
  const said = say.t('studio.changes.value.workbench', { image: word('image')(image, say), reaches: reachedOf(network, say) })
  return itemsOf(repositories).length === 0 ? said : say.t('studio.changes.value.workbenchIn', { said, repositories: itemsOf(repositories).map((one) => repositoryOf(one, say)).join('; ') })
}
/** Of a script: what is not written is the usual one. */
export const scriptLimits: Phrase = (value, say) => {
  const limits = { ...USUAL_SCRIPT_LIMITS, ...fieldsOf(value) }
  return say.t('studio.canvas.scriptLimits', { time: seconds(limits.seconds, say), memory: megabytes(limits.memory_mb, say) })
}
/** In which language a judge that is a program of the package is written (EVA-5). */
export const languageOfJudge: Phrase = (value, say) => scriptLanguage(fieldsOf(value).language, say)
/** In which a script is written, or how the numbers and dates of a file are. */
/** The languages in which an agent writes, and the one for everybody else. */
export const languageNames: Phrase = (value) => (Array.isArray(value) ? formatList(value.map((one) => formatLanguageName(raw(one)))) : formatLanguageName(raw(value)))
export const writtenLanguages: Phrase = (value, say) => {
  const { only, others } = fieldsOf(value)
  const languages = languageNames(only, say)
  return has(others) ? say.t('studio.changes.value.languagesAnd', { languages, others: languageNames(others, say) }) : languages
}
export const languageOf: Phrase = (value, say) => (isScriptLanguage(value) || typeof value !== 'string' ? scriptLanguage(value, say) : formatLanguageName(value))
/** The columns of a table that a step writes: the heading of each one, and the field when that has another name. */
export const columnsOf = (value: Json | undefined): string[] => itemsOf(value).map(fieldsOf).map(({ field, heading }) => (heading === undefined || heading === field ? raw(field) : `${raw(heading)} (${raw(field)})`))
export const columns: Phrase = (value, say) => names(columnsOf(value), say)
export const scriptLanguage: Phrase = (value, say) => (isScriptLanguage(value) ? say.t(`studio.form.choice.language_${value}`) : raw(value))
/** A class of a step that decides, with what belongs to it. */
export const classOfStep: Phrase = (value, say) => {
  const { title, id, description, examples } = fieldsOf(value)
  const said = say.t('studio.canvas.classOf', { title: raw(title ?? id), id: raw(id), about: raw(description) })
  return Array.isArray(examples) && examples.length > 0 ? say.t('studio.canvas.classWithExamples', { said, examples: formatList(examples.map((one) => say.t('studio.judges.quoted', { text: raw(one) }))) }) : said
}
/** Who gives the answers of a step their score: judges, or a rule with the field that holds the number. */
export const scoredBy: Phrase = (value, say) => {
  const { judges, rule, field, with: input } = fieldsOf(value)
  if (has(rule)) return `${say.t('studio.changes.value.scoredByRule', { rule: raw(rule), field: raw(field) })}${given(input, say)}`
  return Array.isArray(judges) ? say.t('studio.changes.value.scoredByJudges', { count: judges.length, names: formatList(judges.map(raw)) }) : raw(value)
}
/** With how many cases that a person marked the scores of a step were set right, and what each of its scores counts as since then. */
export const setRight: Phrase = (value, say) => {
  const { cases, points } = fieldsOf(value)
  if (typeof cases !== 'number') return raw(value)
  const percent = (one: Json | undefined) => numberFormat(activeLanguage(), { style: 'percent', maximumFractionDigits: 1 }).format(Number(one) / 100)
  const each = itemsOf(points).map(fieldsOf).map(({ said, right }) => say.t('studio.changes.value.setRightPoint', { said: percent(said), right: percent(right) }))
  return say.t('studio.changes.value.setRight', { count: cases, number: numberWords(cases), points: formatList(each) || MISSING })
}
export const otherwiseTitle: Phrase = (value, say) => {
  const { title } = fieldsOf(value)
  return has(title) ? raw(title) : say.t('studio.changes.value.none')
}

/** "every day at 02:30", or the text of the schedule when it is none that has words. */
export const schedule: Phrase = (value, say) => {
  if (typeof value !== 'string') return raw(value)
  const clock = (time: string) => dateTimeFormat(activeLanguage(), { timeStyle: 'short', timeZone: 'UTC' }).format(new Date(`1970-01-01T${time}:00Z`))
  // 2023-01-01 was a Sunday
  const weekday = (one: number) => dateTimeFormat(activeLanguage(), { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1 + one)))
  const said = describeSchedule(value)
  const asWritten = () => say.t('studio.changes.schedule.other', { cron: value })
  switch (said.kind) {
    case 'everyMinute': return say.t('studio.changes.schedule.everyMinute')
    // "*/45" is at 0 and at 45, and then at 0 again after a quarter of an hour
    case 'everyMinutes': return 60 % said.minutes === 0 ? say.t('studio.changes.schedule.everyMinutes', { minutes: numberWords(said.minutes) }) : asWritten()
    case 'hourly': return say.t('studio.changes.schedule.hourly', { minute: numberWords(said.minute) })
    case 'daily': return say.t('studio.changes.schedule.daily', { time: clock(said.time) })
    case 'weekdays': return say.t('studio.changes.schedule.weekdays', { time: clock(said.time) })
    case 'weekly': return say.t('studio.changes.schedule.weekly', { days: formatList(said.days.map(weekday)), time: clock(said.time) })
    // not every month has a 31st
    case 'monthly': return say.t(said.day > 28 ? 'studio.changes.schedule.monthlyLate' : 'studio.changes.schedule.monthly', { day: numberWords(said.day), time: clock(said.time) })
    default: return asWritten()
  }
}
export const trigger: Phrase = (value, say) => {
  const { kind, cron } = fieldsOf(value)
  return typeof kind === 'string' ? wordOf('trigger', kind, say, { when: schedule(cron, say) }) : any(value, say)
}

/** What a person fills in, from the fields of the form. */
export const formField: Phrase = (value, say) => {
  const { kind, required } = fieldsOf(value)
  if (typeof kind !== 'string') return any(value, say)
  const type = wordOf('form', kind, say)
  return required === undefined ? type : say.t(required === true ? 'studio.changes.value.fieldNeeded' : 'studio.changes.value.fieldOptional', { type })
}
/** "The X (x)": what the person reads, and what the answer says. */
export const choices: Phrase = (value, say) =>
  itemsOf(value).map((one) => {
    const { value: said, label } = fieldsOf(one)
    return said === label ? raw(label) : say.t('studio.changes.value.choice', { label: raw(label), value: raw(said) })
  }).join(', ')

// --- Tests ------------------------------------------------------------------------------------------------------------------------------

export const answers: Phrase = (value, say) =>
  itemsOf(value).map((one) => {
    const { step, by, answer, value: form } = fieldsOf(one)
    const said = has(answer) ? word('answer')(answer, say) : fieldList(form, say)
    return say.t(has(by) ? 'studio.changes.value.answerBy' : 'studio.changes.value.answer', { step: raw(step), answer: said, who: who(by, say) })
  }).join('; ')
/** The events that come in a test, and what they bring. */
export const eventsInTest: Phrase = (value, say) =>
  itemsOf(value).map((one) => {
    const { step, brings, after } = fieldsOf(one)
    const what = has(brings) && Object.keys(fieldsOf(brings)).length > 0 ? say.t('studio.changes.value.eventBrings', { step: raw(step), what: fieldList(brings, say) }) : raw(step)
    return has(after) ? say.t('studio.changes.value.eventAfter', { event: what, time: duration(after, say) }) : what
  }).join('; ')
/** What a workflow keeps from one run for the next one: "whole number, for 400 days". */
export const kept: Phrase = (value, say) => {
  const { schema, entries, key, keep } = fieldsOf(value)
  const time = duration(keep, say)
  if (has(entries)) return say.t('studio.changes.value.keptList', { what: dataType(entries, say), time })
  return has(key) ? say.t('studio.changes.value.keptEach', { what: dataType(schema, say), key: any(key, say), time }) : say.t('studio.changes.value.kept', { what: dataType(schema, say), time })
}
/** With what a step works: `true` is the whole value, and anything else an entry of a list. */
export const keptEntry: Phrase = (value, say) => (value === true ? say.t('studio.changes.value.keptWhole') : any(value, say))
/** What is kept when a test begins, or at its end. */
export const keptInTest: Phrase = (value, say) => {
  const { name, workflow, key, is, has: holds, has_not: lacks } = fieldsOf(value)
  const owner = [workflow, key].filter(has).map((one) => any(one, say))
  const what = owner.length === 0 ? raw(name) : say.t('studio.changes.value.keptOf', { name: raw(name), owner: formatList(owner) })
  if (is === null) return say.t('studio.changes.value.keptIsNothing', { what })
  if (is !== undefined) return say.t('studio.changes.value.keptIs', { what, value: any(is, say) })
  return formatList([has(holds) ? say.t('studio.changes.value.keptHas', { what, entries: any(holds, say) }) : '', has(lacks) ? say.t('studio.changes.value.keptHasNot', { what, entries: any(lacks, say) }) : ''].filter((one) => one !== ''))
}
export const testPerson: Phrase = (value, say) => {
  const { account, roles } = fieldsOf(value)
  const named = itemsOf(roles).map((role) => who(role, say))
  return named.length === 0 ? raw(account) : say.t('studio.changes.value.personWithRoles', { name: raw(account), roles: named.join(', ') })
}
/** With whom a simulated user talks. */
export const wishWith: Phrase = (value, say) => {
  const { agent, workflow, letter } = fieldsOf(value)
  return has(agent) ? say.t('studio.changes.value.wishWith.agent', { agent: raw(agent) }) : say.t('studio.changes.value.wishWith.workflow', { workflow: raw(workflow), letter: raw(letter) })
}
/** The messages of a test in which a person talks with an agent, each with what its answer has to hold. */
export const saidInTest: Phrase = (value, say) => itemsOf(value).map((one) => message(one, say)).join('; ') || MISSING
const message: Phrase = (value, say) => {
  const { says, files, answer } = typeof value === 'string' ? { says: value } as { [field: string]: Json } : fieldsOf(value)
  const { has: holds, has_not: lacks, sources, judge } = fieldsOf(answer)
  const names = formatList(itemsOf(files).map((one) => raw(fieldsOf(one).name)))
  const text = say.t('studio.changes.value.said', { text: raw(says) })
  const whole = names === '' ? text : says === '' ? say.t('studio.changes.value.saidOnlyFiles', { files: names }) : say.t('studio.changes.value.saidFiles', { message: text, files: names })
  const held = [
    has(holds) ? say.t('studio.changes.value.saidHas', { words: quoted(itemsOf(holds), say) }) : '',
    has(lacks) ? say.t('studio.changes.value.saidHasNot', { words: quoted(itemsOf(lacks), say) }) : '',
    has(sources) ? say.t('studio.changes.value.saidSources', { sources: formatList(itemsOf(sources).map((one) => raw(one).replace(/^read:/, ''))) }) : '',
    has(judge) ? say.t('studio.changes.value.saidJudged', { questions: quoted(itemsOf(judge), say) }) : '',
  ].filter((one) => one !== '')
  return held.length === 0 ? whole : say.t('studio.changes.value.saidAnswer', { message: whole, held: formatList(held) })
}
export const fault: Phrase = (value, say) => {
  const { connection, fault, tool, times, delay } = fieldsOf(value)
  const more = [has(tool) ? say.t('studio.changes.value.faultOnly', { tool: raw(tool) }) : '', count('times')(times ?? 1, say), has(delay) ? duration(delay, say) : ''].filter((one) => one !== '')
  return say.t('studio.changes.value.fault', { fault: word('fault')(fault, say), connection: raw(connection), more: more.join(', ') })
}
/** What a program fills in, behind what it belongs to. */
export const given = (value: Json | undefined, say: Speaker): string => (has(value) ? say.t('studio.changes.value.given', { fields: fieldList(value, say) }) : '')
export const system: Phrase = (value, say) => {
  const { read, with: input, expect, within } = fieldsOf(value)
  const said = `${raw(read)}${given(input, say)}: ${condition(expect, say)}`
  return has(within) ? say.t('studio.changes.value.within', { what: said, time: duration(within, say) }) : said
}
export const expectedAction: Phrase = (value, say) => {
  const { action, times, with: input } = fieldsOf(value)
  return `${apart(raw(action))}${given(input, say)}: ${count('times')(times, say)}`
}
export const otherChange: Phrase = (value) => {
  const { connection, place } = fieldsOf(value)
  return `${apart(raw(connection))}, ${raw(place)}`
}

// --- Judges -----------------------------------------------------------------------------------------------------------------------------

/** A count with its limits: "at least 5", "at most 120", "5 to 120", and "exactly 3" when both are the same. */
const between = (min: Json | undefined, max: Json | undefined, say: Speaker): string => {
  const [least, most] = [has(min) ? bound(min, say) : '', has(max) ? bound(max, say) : '']
  if (least !== '' && most !== '') return least === most ? say.t('studio.judges.count.exactly', { number: least }) : say.t('studio.judges.count.between', { min: least, max: most })
  return least !== '' ? say.t('studio.judges.count.atLeast', { number: least }) : say.t('studio.judges.count.atMost', { number: most === '' ? MISSING : most })
}
const quoted = (values: readonly Json[], say: Speaker): string => (values.length === 0 ? MISSING : formatList(values.map((one) => say.t('studio.judges.quoted', { text: raw(one) }))))

/** What a program looks at: "written in German", "at most 120 words". It follows a colon or stands alone. */
export const judgeCheck: Phrase = (value, say) => {
  const check = fieldsOf(value)
  const { kind, min, max } = check
  const said = (name: string, values: Record<string, string> = {}): string => say.t(`studio.judges.check.${name}`, values)
  switch (kind) {
    case 'contains': return said(`contains.${check.how === 'any' || check.how === 'none' ? check.how : 'all'}`, { words: quoted(itemsOf(check.words), say) })
    case 'equals': return said('equals', { value: any(check.value, say) })
    case 'pattern': return said(check.found === false ? 'pattern.none' : 'pattern.found', { pattern: raw(check.pattern) })
    case 'shape': return said('shape', { fields: dataType(check.shape, say) })
    case 'length': return said(check.of === 'words' ? 'length.words' : 'length.characters', { count: between(min, max, say) })
    case 'language': return said('language', { language: formatLanguageName(raw(check.language)) })
    case 'number': return said('number', { count: between(min, max, say) })
    case 'tool': return max === 0 ? said('tool.never', { tool: raw(check.tool) }) : said('tool.used', { tool: raw(check.tool), count: between(has(min) ? min : 1, max, say) })
    case 'order': return said('order', { tools: itemsOf(check.tools).map(raw).join(' → ') || MISSING })
    case 'failures': case 'repeats': return max === undefined || max === 0 ? said(`${kind}.none`) : said(kind, { count: between(undefined, max, say) })
    case 'steps': return said('steps', { count: between(undefined, max, say) })
    case 'personal_data': return has(check.only) ? said('personalData.only', { kinds: formatList(itemsOf(check.only).map((one) => say.t(`studio.unit.contentKind.${raw(one)}`, { defaultValue: raw(one) }))) }) : said('personalData')
    case 'time': return said('time', { time: duration(max, say) })
    case 'cost': return said('cost', { money: money({ amount: raw(max), currency: 'USD' }, say) })
    case 'json': return said('json')
    default: return raw(value)
  }
}

/** How a judge counts, with the words of each point and each level. */
export const judgeScale: Phrase = (value, say) => {
  if (value === 'yes_no') return say.t('studio.judges.scale.yesNo')
  if (value === 'percent') return say.t('studio.judges.scale.percent')
  const { points, levels } = fieldsOf(value)
  if (Array.isArray(points)) return say.t('studio.judges.scale.points', { count: points.length, texts: points.map(raw).join(' ') })
  if (Array.isArray(levels)) return say.t('studio.judges.scale.levels', { count: levels.length, texts: levels.map((level, index) => `${numberWords(index + 1)}: ${raw(level)}`).join(' ') })
  return raw(value)
}

const SEVERITY_WORDS = { critical: 'studio.judges.severity.critical', high: 'studio.judges.severity.high', medium: 'studio.judges.severity.medium', low: 'studio.judges.severity.low' } as const
/** "critical up to 2, high up to 3" */
export const judgeSeverity: Phrase = (value, say) => {
  const upTo = fieldsOf(value)
  return formatList(Object.entries(SEVERITY_WORDS).flatMap(([word, key]) => (has(upTo[word]) ? [say.t('studio.judges.severity.upTo', { severity: say.t(key), number: number(upTo[word], say) })] : [])))
}

/** A made-up answer with what the judge says to it, and why. */
export const judgeExample: Phrase = (value, say) => {
  const { answer, result, because } = fieldsOf(value)
  return say.t(has(because) ? 'studio.judges.example.because' : 'studio.judges.example.alone', { answer: raw(answer), result: number(result, say), because: raw(because) })
}

/** What a test asks for: a judge by its id, or what a program looks at, and in which field of the output. */
export const judged: Phrase = (value, say) => {
  const { judge, check, of, known, good_from: goodFrom } = fieldsOf(value)
  const said = has(judge) ? say.t('studio.judges.judged.by', { judge: raw(judge) }) : judgeCheck(check, say)
  const more = [
    has(of) ? say.t('studio.judges.judged.of', { of: any(of, say) }) : '',
    has(known) ? say.t('studio.judges.judged.known', { known: raw(known) }) : '',
    has(goodFrom) ? say.t('studio.judges.judged.goodFrom', { number: number(goodFrom, say) }) : '',
  ].filter((one) => one !== '')
  return more.length > 0 ? say.t('studio.judges.judged.more', { what: said, more: more.join(', ') }) : said
}

/** The same names as in the form of a step that encrypts, so that a person finds them there again. */
const choice = (name: string): Phrase => (value, say) => (typeof value === 'string' ? say.t(`studio.form.choice.${name}_${value}`) : raw(value))
export const lockedWay = choice('way')
export const lockedAs = choice('layout_as')
/** What stands behind what in an encrypted text. */
export const lockedOrder: Phrase = (value, say) => itemsOf(value).map((one) => word('lockedPart')(one, say)).join(', ')
export const lockedLayout: Phrase = (value, say) => {
  const { as, order } = fieldsOf(value)
  return [has(as) ? lockedAs(as, say) : '', has(order) ? say.t('studio.changes.value.lockedOrder', { parts: lockedOrder(order, say) }) : ''].filter((one) => one !== '').join(', ')
}
/** What agents may read of what was decrypted: all of it, or some fields. */
export const mayRead: Phrase = (value, say) => (value === true ? say.t('studio.changes.value.protectAll') : names(value, say))
/** What a test encrypts or signs with a key that is made for it. */
export const protectInTest: Phrase = (value, say) =>
  formatList(itemsOf(value).map((one) => {
    const { do: does, at, of, key } = fieldsOf(one)
    return say.t(does === 'sign' ? 'studio.changes.value.protectInTest.sign' : 'studio.changes.value.protectInTest.encrypt', { at: raw(at), of: raw(of), key: raw(key) })
  }))
