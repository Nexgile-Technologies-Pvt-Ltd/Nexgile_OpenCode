/**
 * What people call the fields of the format (STU-5). The name in the file says little to somebody who sees a form for the first time, and
 * one name can mean several things: "when" is a condition of a step, of a branch or of an approval. The more exact word wins, and a field
 * without any word keeps its name.
 */
import type { TFunction } from 'i18next'
import { isScriptLanguage, type PartName, type StepPath } from '@nexgile/agent-spec/schema'
import { isInformationClass, nameOfClass } from '@nexgile/agent-spec/classes'
import { READY } from '@nexgile/agent-spec/judges'
import { waysGroup } from '@nexgile/agent-spec/new-parts'
import { i18n } from '@nexgile/shared/i18n'
import { formatLanguageName } from '../../format'
import { questionName } from '../content-rules/severity-words'

/** The words of a key, or nothing. To ask `t` for a key that is not there would be reported as a mistake (`app-strings.ts`). */
const said = (t: TFunction, key: string): string => (i18n.exists(key) ? t(key) : '')

/** Names that a person chose stand between two fields: `connections › ledger › kind`. */
const FREE_BELOW = new Set(['properties', 'fields', 'connections', 'models', 'things', 'results', 'kept', 'columns', 'but', 'cells', 'in', 'by_field', 'leads'])

/** The names around a field, from the inside to the outside, without places in lists and names that a person chose. */
function around(part: PartName, path: StepPath): string[] {
  const names = path.slice(0, -1).filter((name, index) => typeof name === 'string' && !(index > 0 && FREE_BELOW.has(String(path[index - 1])))) as string[]
  return [part, ...names].reverse()
}

/** `kind`: the word that says which form the group around it has, such as "wait" for a step that waits. */
export function fieldWord(t: TFunction, part: PartName, path: StepPath, kind?: string): string {
  const name = String(path.at(-1))
  const [parent = part, outer = part] = around(part, path)
  // the part of a thing holds the rule for its key itself, and so does one field of a key
  const rule = parent === 'in' || parent === 'by_field' ? [`key_rule_${name}`] : []
  for (const key of [...(kind === undefined ? [] : [`${kind}_${name}`]), `${outer}_${parent}_${name}`, `${parent}_${name}`, ...rule, name]) {
    const word = said(t, `studio.form.label.${key}`)
    if (word) return word
  }
  return name
}

const CAPITAL = /^\p{Ll}/u
const capital = (text: string) => text.replace(CAPITAL, (letter) => letter.toUpperCase())
const wordOf = (t: TFunction, key: string): string | null => capital(said(t, key)) || null

/** The words of STU-7 that say the same, by the name of the field. */
const SAID_ALREADY: Readonly<Record<string, string>> = {
  access: 'access', again_open: 'cameOpen', again_over: 'cameOver', age_counts: 'ageCounts', age_day: 'ageDay', answer: 'answer', asks_back: 'asksBack', call_by: 'searchBy', call_finds: 'finds', change: 'change', clock: 'answerClock', connections_kind: 'connection', database: 'database', direction: 'direction', effect: 'effect', errors: 'errors', fault: 'fault', fits: 'fits', format: 'format', image: 'image', from_person: 'ofPerson', history_older: 'older', is: 'is',
  git: 'git', approvals: 'wishApprovals', browser_sign_in: 'signIn', many: 'many', mode: 'mode', safe_again: 'safeAgain', person: 'person', proof: 'proof', reading: 'reading', sent_as: 'sentAs', state: 'state', steps_state: 'end', expect_state: 'end', but_state: 'end', when_none: 'whenNone', then: 'failure', as: 'written', when_missed: 'missed', thanks: 'onlyThanks', same_letter: 'sameLetter', unanswered_letter: 'unansweredLetter', written: 'writtenDay', kept_in: 'keptIn', tax: 'tax', call_as: 'sentFile',
  lists_as: 'lists', lists_input: 'lists', lists_tools: 'lists', lists_knowledge: 'lists', lists_answer: 'lists',
  data_then: 'textRule', own_then: 'textRule', topics_then: 'textRule', harm_then: 'textRule',
  amounts: 'amounts', layout: 'layout',
  hidden_as_date: 'hiddenDate', hidden_as_link: 'hiddenLink', only_topics_sure: 'sureness', only_topics_several: 'severalTopics', only_topics_then: 'fitThen', only_topics_away: 'fitAway', sense_then: 'fitThen',
  then_low: 'follow', then_medium: 'follow', then_high: 'follow', then_critical: 'follow', judged_away: 'judgedAway',
}

/** What a package asks of texts (SAF-1): the words of the page about the content rules. */
function contentWord(t: TFunction, path: StepPath, value: string | number): string | null {
  // what a judge looks for, by a program (EVA-1): the same kinds
  if (path.at(-2) === 'only' && path.includes('check')) return wordOf(t, `studio.unit.contentKind.${value}`)
  if (path[0] !== 'content_rules') return null
  const isHarm = path[1] === 'harm'
  if (path.at(-1) === 'severity' || path[2] === 'of') return wordOf(t, `studio.judges.severity.${value}`)
  if (path[2] === 'sets') return questionName(String(value))
  if (path.at(-1) === 'level') return wordOf(t, `studio.contentRules.harm.level.${value}`)
  return wordOf(t, path.includes('places') ? `studio.contentRules.at.${value}` : isHarm ? `studio.contentRules.harm.${value}` : `studio.unit.contentKind.${value}`)
}

/** One of the words that a field can have, for people. What has no words, such as "POST", stays as it is. */
export function choiceWord(t: TFunction, part: PartName, path: StepPath, value: unknown): string {
  const name = String(path.at(-1))
  const [parent = part] = around(part, path)
  const group = SAID_ALREADY[`${parent}_${name}`] ?? SAID_ALREADY[name]
  if (typeof value === 'boolean') return wordOf(t, `studio.form.choice.${name}_${String(value)}`) ?? t(value ? 'studio.form.yes' : 'studio.form.no')
  if (typeof value !== 'string' && typeof value !== 'number') return String(value)
  if (parent === 'languages' || path.at(-2) === 'only' && path.at(-3) === 'languages') return formatLanguageName(String(value))
  // an entry of a list of words: the list has the name
  if (typeof path.at(-1) === 'number') return wordOf(t, `studio.form.choice.${parent}_${value}`) ?? contentWord(t, path, value) ?? (parent === 'hide' ? wordOf(t, `studio.unit.contentKind.${value}`) : null) ?? String(value)
  if (name === 'level' || (path[0] === 'content_rules' && (name === 'severity' || path[2] === 'of'))) return contentWord(t, path, value) ?? String(value)
  if (name === 'language' && !isScriptLanguage(value)) return formatLanguageName(String(value))
  if (name === 'class' && isInformationClass(value)) return nameOfClass(value)
  if (name === 'ready') return READY.find(({ id }) => id === value)?.title ?? String(value)
  if (part === 'matches' && name === 'as') return wordOf(t, `studio.map.match.field.${value}`) ?? String(value)
  return (group && wordOf(t, `studio.changes.word.${group}.${value}`))
    ?? wordOf(t, `studio.form.choice.${parent}_${name}_${value}`) ?? wordOf(t, `studio.form.choice.${name}_${value}`) ?? String(value)
}


/** The word for one of several forms: "In money" or "How often" for a limit. */
export function wayWord(t: TFunction, ids: readonly string[], id: string, path: StepPath): string {
  const [first = ''] = ids
  if (first === 'string') return wordOf(t, `studio.changes.word.type.${id}`) ?? id
  if (first === 'choice') return wordOf(t, `studio.changes.word.form.${id}`) ?? id
  if (first === 'agent') return wordOf(t, `studio.canvas.kind.${id}`) ?? id
  return wordOf(t, `studio.form.way.${waysGroup(ids, path)}.${id}`) ?? id
}
