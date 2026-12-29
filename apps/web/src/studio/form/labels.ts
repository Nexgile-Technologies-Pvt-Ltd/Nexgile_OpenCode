/**
 * What people call the fields of the format (STU-5). The name in the file says little to somebody who sees a form for the first time, and
 * one name can mean several things: "when" is a condition of a step, of a branch or of an approval. The more exact word wins, and a field
 * without any word keeps its name.
 */
import type { TFunction } from 'i18next'
import { isScriptLanguage, type PartName, type StepPath } from '@nexgile/agent-spec/schema'
import { READY } from '@nexgile/agent-spec/judges'
import { i18n } from '@nexgile/shared/i18n'
import { formatLanguageName } from '../../format'

/** The words of a key, or nothing. To ask `t` for a key that is not there would be reported as a mistake (`app-strings.ts`). */
const said = (t: TFunction, key: string): string => (i18n.exists(key) ? t(key) : '')

/** Names that a person chose stand between two fields: `connections › ledger › kind`. */
const FREE_BELOW = new Set(['properties', 'fields', 'connections', 'models', 'things', 'results', 'kept', 'columns'])

/** The names around a field, from the inside to the outside, without places in lists and names that a person chose. */
function around(part: PartName, path: StepPath): string[] {
  const names = path.slice(0, -1).filter((name, index) => typeof name === 'string' && !(index > 0 && FREE_BELOW.has(String(path[index - 1])))) as string[]
  return [part, ...names].reverse()
}

/** `kind`: the word that says which form the group around it has, such as "wait" for a step that waits. */
export function fieldWord(t: TFunction, part: PartName, path: StepPath, kind?: string): string {
  const name = String(path.at(-1))
  const [parent = part] = around(part, path)
  for (const key of [...(kind === undefined ? [] : [`${kind}_${name}`]), `${parent}_${name}`, name]) {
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
  access: 'access', answer: 'answer', asks_back: 'asksBack', call_by: 'searchBy', change: 'change', connections_kind: 'connection', database: 'database', direction: 'direction', effect: 'effect', errors: 'errors', fault: 'fault', fits: 'fits', format: 'format', from_person: 'ofPerson', history_older: 'older', is: 'is',
  approvals: 'wishApprovals', browser_sign_in: 'signIn', many: 'many', mode: 'mode', person: 'person', proof: 'proof', sent_as: 'sentAs', state: 'state', steps_state: 'end', expect_state: 'end', then: 'failure', as: 'written', when_missed: 'missed', call_as: 'sentFile',
  data_then: 'textRule', own_then: 'textRule', topics_then: 'textRule', harm_then: 'textRule',
}

/** What a package asks of texts (SAF-1): the words of the page about the content rules. */
function contentWord(t: TFunction, path: StepPath, value: string | number): string | null {
  if (path[0] !== 'content_rules') return null
  const isHarm = path[1] === 'harm'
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
  // an entry of a list of words: the list has the name
  if (typeof path.at(-1) === 'number') return wordOf(t, `studio.form.choice.${parent}_${value}`) ?? contentWord(t, path, value) ?? String(value)
  if (name === 'level') return contentWord(t, path, value) ?? String(value)
  if (name === 'language' && !isScriptLanguage(value)) return formatLanguageName(String(value))
  if (name === 'ready') return READY.find(({ id }) => id === value)?.title ?? String(value)
  return (group && wordOf(t, `studio.changes.word.${group}.${value}`))
    ?? wordOf(t, `studio.form.choice.${parent}_${name}_${value}`) ?? wordOf(t, `studio.form.choice.${name}_${value}`) ?? String(value)
}

/** By the first of the forms that a place can have, and where that is not enough by the name of the field. */
const WAYS: Readonly<Record<string, string>> = { judges: 'score', step: 'note', manual: 'start', stop: 'failure', kind: 'source', method: 'call', row_rules: 'person', none: 'key', sum_of: 'limit', never: 'approval', contains: 'check', yes_no: 'scale', json: 'answer', map: 'columns', origin: 'groups', all: 'cases' }

/** The word for one of several forms: "In money" or "How often" for a limit. */
export function wayWord(t: TFunction, ids: readonly string[], id: string, path: StepPath): string {
  const [first = ''] = ids
  if (first === 'string') return wordOf(t, `studio.changes.word.type.${id}`) ?? id
  if (first === 'choice') return wordOf(t, `studio.changes.word.form.${id}`) ?? id
  if (first === 'agent') return wordOf(t, `studio.canvas.kind.${id}`) ?? id
  return wordOf(t, `studio.form.way.${groupOf(ids, path)}.${id}`) ?? id
}
const groupOf = (ids: readonly string[], path: StepPath): string => (path.at(-1) === 'agents_may' ? 'agents_may' : WAYS[ids[0] ?? '']) ?? (ids.includes('one') && ids.includes('table') ? 'place' : ids.includes('one') && ids.includes('test') ? 'case' : ids.includes('says') ? 'talk' : ids.includes('expr') ? 'cell' : ids.includes('one') && ids.includes('list') ? 'values' : ids.includes('each') ? 'result' : path.at(-1) === 'undo' ? 'undo' : 'until')

/** What a form offers only where a new part is switched on: what comes with the ready connections (CNX-3) and with the web (CNX-10), the rows of a file (FIL-3), files in other systems (FIL-5), and questions about tables (DAT-5). */
export interface NewParts {
  hasConnections?: boolean
  hasFiles?: boolean
  hasQuestions?: boolean
}
const NEW_WAYS: Readonly<Record<string, keyof NewParts>> = {
  'call.action': 'hasConnections', 'call.browse': 'hasConnections', 'call.page': 'hasConnections', 'call.question': 'hasQuestions', 'key.connection': 'hasConnections', 'start.app': 'hasConnections', 'result.rows_of': 'hasFiles', 'answer.file': 'hasFiles',
  'call.files_in': 'hasFiles', 'call.fetch': 'hasFiles', 'call.put': 'hasFiles', 'call.make_folder': 'hasFiles', 'call.remove_file': 'hasFiles',
}
export function isOfferedWay(ids: readonly string[], id: string, path: StepPath, parts: NewParts): boolean {
  const needs = NEW_WAYS[`${groupOf(ids, path)}.${id}`]
  return needs === undefined || parts[needs] === true
}
/** The kinds of a connection that came with a new part, by the switch that a form asks for them, and their own fields. */
type NewKindNeeds = 'hasConnections' | 'hasBases' | 'hasFiles' | 'hasQuestions'
const NEW_KINDS: Readonly<Record<string, { needs: NewKindNeeds; fields: readonly string[] }>> = {
  app: { needs: 'hasConnections', fields: ['app'] },
  knowledge: { needs: 'hasBases', fields: ['base', 'test_documents'] },
  web: { needs: 'hasConnections', fields: ['sites'] },
  sftp: { needs: 'hasFiles', fields: [] },
  // the tables of a project that came as files (DAT-6)
  tables: { needs: 'hasQuestions', fields: [] },
}
/** What came with the knowledge bases (KBS-4) beside their kind of connection: which documents are searched, and what is known about one. */
export function isOfBases(part: PartName, path: StepPath, call: unknown): boolean {
  if (part === 'documents') return path.length === 1 && path[0] === 'fields'
  return part === 'reads' && path.join('.') === 'call.where' && typeof call === 'object' && call !== null && 'search' in call
}
/** What came with the content rules (SAF-1): the rules of a package for texts. An older Runtime refuses a package that has them. */
export const isOfContentRules = (part: PartName, path: StepPath): boolean => part === 'manifest' && path.length === 1 && path[0] === 'content_rules'
/** What came with texts that an agent always reads (LIB-3). An older Runtime refuses a package that has them. */
export const isOfAlways = (part: PartName, path: StepPath): boolean => part === 'agents' && path[0] === 'always_read'
/** What came with files: how a call sends one (FIL-5), and for how long the files of a case are kept (FIL-7). */
export const isOfFiles = (part: PartName, path: StepPath): boolean => ((part === 'reads' || part === 'actions') && path.join('.') === 'call.as') || (part === 'manifest' && path.join('.') === 'keep_files')
/** What has to be switched on before a form offers this kind of a connection. */
export const kindNeeds = (part: PartName, path: StepPath, kind: unknown): NewKindNeeds | undefined => (part === 'connections' && path.at(-1) === 'kind' ? NEW_KINDS[String(kind)]?.needs : undefined)
/** The field without which a connection of this kind says nothing, such as which knowledge base it is. A form shows it at once. */
export const fieldOfKind = (kind: unknown): readonly string[] => NEW_KINDS[String(kind)]?.fields.slice(0, 1) ?? []
/** Whether a field of a connection belongs only to another kind than its own. */
export const isOfOtherKind = (field: unknown, kind: unknown): boolean => Object.entries(NEW_KINDS).some(([one, { fields }]) => one !== kind && fields.includes(String(field)))
