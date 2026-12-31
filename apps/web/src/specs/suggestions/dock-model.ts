/**
 * LIV-5: the review bar without React: which change comes after a decision, how a document is called in
 * "Next: Checkout service (design)", what is said of changes that went without the person, and its key.
 */
import type { PendingSuggestionsDocument, Suggestion, UndoDecisionReason } from '@nexgile/platform-client'
import type { Translate } from '../editor/nodes/SpecTaskItemView'
import { shownText } from '../editor/shown-text'
import { reviewAuthor, SPOKEN_CHARS } from './review-model'
import { shortChange, shortText } from './panel-model'

/** The parts of a spec that are not its requirements, in words that stand behind its name. */
const PART_KEYS: Readonly<Record<string, string>> = {
  design: 'specs.suggestions.dock.part.design',
  tasks: 'specs.suggestions.dock.part.tasks',
  contract: 'specs.suggestions.dock.part.contract',
}

/** "Basket merge", "Checkout service (design)", or a project document's title. */
export function changedDocumentName(doc: Pick<PendingSuggestionsDocument, 'specName' | 'title' | 'kind'>, t: Translate): string {
  if (!doc.specName) return doc.title
  const part = PART_KEYS[doc.kind]
  return part ? t('specs.suggestions.dock.partOf', { name: doc.specName, part: t(part) }) : doc.specName
}

/**
 * The change to show once `gone` were decided: the first one still there after them in the text, else the last one before them. `order`
 * is the list as it was when the person decided; a decision may take other changes with it.
 */
export function changeAfter(order: readonly string[], gone: ReadonlySet<string>, left: ReadonlySet<string>): string | null {
  const at = order.findIndex((id) => gone.has(id))
  if (at < 0) return order.find((id) => left.has(id)) ?? null
  return order.slice(at).find((id) => left.has(id)) ?? order.slice(0, at).findLast((id) => left.has(id)) ?? null
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** The words of a change, short: what it brings, or what it takes away. */
export function wordsOfChange(record: Pick<Suggestion, 'beforeText' | 'afterText'>, t: Translate): string {
  return shortText(shownText(oneLine(record.afterText || record.beforeText), t), 60)
}

/** "Agent, for Olivia Owner", the name of a person, "Automation Nightly check". */
export function changeAuthor(record: Pick<Suggestion, 'source' | 'sourceRef' | 'authorName'>, t: Translate): string {
  return record.source === 'agent' && record.authorName ? t('specs.suggestions.dock.agentFor', { name: record.authorName }) : reviewAuthor(record, t)
}

/** "Change 2 of 4. Agent, for Olivia Owner: “the numbers are added” becomes “the higher number is kept”." */
export function describeChange(record: Pick<Suggestion, 'kind' | 'beforeText' | 'afterText' | 'source' | 'sourceRef' | 'authorName'>, index: number, total: number, t: Translate): string {
  const values = { index: index + 1, total, name: changeAuthor(record, t), ...shortChange(shownText(oneLine(record.beforeText), t, record.afterText), shownText(oneLine(record.afterText), t, record.beforeText), SPOKEN_CHARS) }
  if (record.kind === 'insert' || (record.beforeText === '' && record.afterText !== '')) return t('specs.suggestions.dock.describeInsert', values)
  if (record.kind === 'delete' || record.afterText === '') return t('specs.suggestions.dock.describeDelete', values)
  return t('specs.suggestions.dock.describeReplace', values)
}

/** So many changes that went are asked about one by one. */
export const ASKED_ONE_BY_ONE = 20

type Went = 'agentTookBack' | 'tookBack' | 'accepted' | 'rejected' | 'outdated'
const WENT_KEYS: Readonly<Record<Went, { one: string; many: string }>> = {
  agentTookBack: { one: 'specs.suggestions.dock.went.agentTookBack', many: 'specs.suggestions.dock.wentMany.agentTookBack' },
  tookBack: { one: 'specs.suggestions.dock.went.tookBack', many: 'specs.suggestions.dock.wentMany.tookBack' },
  accepted: { one: 'specs.suggestions.dock.went.accepted', many: 'specs.suggestions.dock.wentMany.accepted' },
  rejected: { one: 'specs.suggestions.dock.went.rejected', many: 'specs.suggestions.dock.wentMany.rejected' },
  outdated: { one: 'specs.suggestions.dock.went.outdated', many: 'specs.suggestions.dock.wentMany.outdated' },
}
type WentRecord = Pick<Suggestion, 'status' | 'source' | 'sourceRef' | 'authorName' | 'beforeText' | 'afterText' | 'decidedBy' | 'decidedByName'>

function whatWent(record: WentRecord, me: string | null): Went | null {
  if (record.status === 'pending') return null
  if (record.status === 'withdrawn') return record.source === 'agent' ? 'agentTookBack' : 'tookBack'
  return record.status !== 'outdated' && me !== null && record.decidedBy === me ? null : record.status
}

/**
 * What is said of changes that went without the person: the agent took one back, somebody else decided, or the text that one changed is
 * gone. One line for each who did what; nothing of what the person did themselves (in another window, in the panel).
 */
export function wentWords(went: readonly WentRecord[], me: string | null, t: Translate): string[] {
  const groups = new Map<string, { what: Went; who: string; records: WentRecord[] }>()
  for (const record of went) {
    const what = whatWent(record, me)
    if (what === null) continue
    const who = what === 'tookBack' ? reviewAuthor(record, t) : what === 'accepted' || what === 'rejected' ? (record.decidedByName ?? t('specs.suggestions.dock.somebody')) : ''
    const group = groups.get(`${what}|${who}`) ?? { what, who, records: [] }
    group.records.push(record)
    groups.set(`${what}|${who}`, group)
  }
  return [...groups.values()].map(({ what, who, records }) => (records.length === 1 ? t(WENT_KEYS[what].one, { name: who, text: wordsOfChange(records[0]!, t) }) : t(WENT_KEYS[what].many, { name: who, count: records.length })))
}

/** Why a decision was not brought back. */
export const UNDO_REFUSED_KEYS: Readonly<Record<UndoDecisionReason, string>> = {
  waiting: 'specs.suggestions.dock.undoRefused.waiting',
  not_yours: 'specs.suggestions.dock.undoRefused.notYours',
  not_kept: 'specs.suggestions.dock.undoRefused.notKept',
  changed: 'specs.suggestions.dock.undoRefused.changed',
  gone: 'specs.suggestions.dock.undoRefused.gone',
}

type Key = Pick<KeyboardEvent, 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'isComposing'>

/** Alt+\ (⌥\ on a Mac, by the key's place): to the bar and back. It lies beside the brackets that go from change to change. */
export const isBarKey = (event: Key): boolean => event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.isComposing && (event.code === 'Backslash' || event.code === 'IntlBackslash')
export const barKeyLabel = (mac: boolean): string => (mac ? '⌥\\' : 'Alt+\\')
export const BAR_ARIA_KEY = 'Alt+\\'

