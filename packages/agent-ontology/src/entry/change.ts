/**
 * What can be done with one entry. Each function gives a new entry or a refusal with a code and a sentence; none changes what it got.
 *
 * The rule under all of them: only a person approves, and an approval holds for exactly the content that this person saw. Whatever changes
 * the content afterwards makes a draft of it, and the approved version stays in use beside the draft.
 */
import { holdsOn, type EntryState } from '@nexgile/agent-spec/schema'
import type { EntryKind } from '../kinds.ts'
import { contentText, entryDigest } from './canonical.ts'
import type { Actor, Approved, ApprovedVersion, CheckResult, EntryContent, MapEntry } from './entry.ts'
import { stillOpen } from './open.ts'
import { stateChange } from './states.ts'

export type RefusalCode =
  | 'not_a_person'
  | 'not_a_program'
  | 'not_the_owner'
  | 'no_owner'
  | 'no_source'
  | 'content_changed'
  | 'last_day_is_over'
  | 'not_allowed'
  | 'checks_not_passed'
  | 'other_id'
  | 'nothing_to_go_back_to'

export interface Refusal {
  ok: false
  code: RefusalCode
  /** A whole sentence for a developer or a log. The page has its own texts for the codes. */
  message: string
}
export type Changed = { ok: true; entry: MapEntry } | Refusal

const refuse = (code: RefusalCode, message: string): Refusal => ({ ok: false, code, message })

function wrongWay(from: EntryState, to: EntryState): Refusal | null {
  const change = stateChange(from, to)
  return change.allowed ? null : refuse('not_allowed', `An entry cannot go from "${from}" to "${to}". ${change.why}`)
}

export function newEntry(kind: EntryKind, content: EntryContent, by: Actor, at: string): MapEntry {
  return { kind, content, state: 'draft', writtenBy: by, writtenAt: at }
}

export const hasSource = (content: EntryContent): boolean => (Array.isArray(content.source) ? content.source.length > 0 : content.source !== undefined)
/** Whether somebody still has to say where this comes from. A variant of a table can say so, and stands beside the source of its rule. */
export const lacksSource = ({ kind, content }: Pick<MapEntry, 'kind' | 'content'>): boolean => kind !== 'variant' && !hasSource(content)

/** Whether this person may decide about the entry: it is the owner, or has the owner's role. */
export function isOwner(content: EntryContent, by: Actor): boolean {
  return by.kind === 'person' && content.owner !== undefined && (content.owner === by.id || by.roles.includes(content.owner))
}

/**
 * Writes another content. The entry is a draft afterwards, and an approved content stays in use. The same content again changes nothing,
 * also not the state. The id stays: another id is another entry. What was open about a field is answered when a person writes that field.
 */
export function changeContent(entry: MapEntry, content: EntryContent, by: Actor, at: string): Changed {
  if (content.id !== entry.content.id) return refuse('other_id', `The id of an entry stays "${entry.content.id}". Change the title instead.`)
  if (contentText(content) === contentText(entry.content)) return { ok: true, entry }
  const { approved: _approved, checks: _checks, outdated: _outdated, open, inUse, ...rest } = entry
  const keep = entry.state === 'approved' && entry.approved ? { content: entry.content, approved: entry.approved } : inUse
  const left = by.kind === 'person' ? stillOpen(open ?? [], entry.content, content) : (open ?? [])
  return { ok: true, entry: { ...rest, content, state: 'draft', writtenBy: by, writtenAt: at, ...(left.length > 0 ? { open: left } : {}), ...(keep ? { inUse: keep } : {}) } }
}

/** Throws the draft away and goes back to the version in use. */
export function dropDraft(entry: MapEntry, by: Actor, at: string): Changed {
  if (!entry.inUse) return refuse('nothing_to_go_back_to', 'There is no approved version to go back to.')
  if (by.kind !== 'person') return refuse('not_a_person', 'Only a person throws a draft away.')
  const { checks: _checks, open: _open, inUse, ...rest } = entry
  return { ok: true, entry: { ...rest, ...inUse, state: 'approved', writtenBy: by, writtenAt: at } }
}

/**
 * Writes down what the automatic checks said. The entry is `tested` only when every check passed: one that could not run is not a pass, and
 * no check at all is none either. `digest` is the content that was checked; when the entry changed meanwhile, the result is refused.
 *
 * An approved or outdated entry keeps its state, whatever the checks say: a person decides about it.
 */
export async function recordChecks(entry: MapEntry, checked: { digest: string; by: Actor; at: string; results: CheckResult[] }): Promise<Changed> {
  if (checked.by.kind !== 'program') return refuse('not_a_program', 'Only the automatic checks say that an entry is tested. A person approves it instead.')
  if (checked.digest !== (await entryDigest(entry))) return refuse('content_changed', 'The entry was changed while it was checked. Check it again.')
  const checks = { at: checked.at, by: checked.by, digest: checked.digest, results: checked.results }
  if (entry.state === 'approved' || entry.state === 'outdated') return { ok: true, entry: { ...entry, checks } }
  const passed = checked.results.length > 0 && checked.results.every((result) => result.outcome === 'passed')
  if (passed && lacksSource(entry)) return refuse('no_source', 'An entry without a source cannot be tested: nobody could say what it was compared with.')
  return { ok: true, entry: { ...entry, checks, state: passed ? 'tested' : 'draft' } }
}

/** Whether the last checks passed for this very content, and are younger than the reason why it is outdated. */
function checksPassed(entry: MapEntry, digest: string): boolean {
  const { checks, outdated } = entry
  if (!checks || checks.digest !== digest || checks.results.length === 0 || checks.results.some((result) => result.outcome !== 'passed')) return false
  return outdated === undefined || Date.parse(checks.at) > Date.parse(outdated.at)
}

export interface Approval {
  by: Actor
  at: string
  /** The day in the time zone of the area, as year-month-day. */
  today: string
  /** The digest of the content that the person saw. */
  seen: string
  note?: string
}

/**
 * Approves exactly the content that the person saw. For an outdated entry this is the confirmation that it is still right. The person saw
 * what was guessed too, so nothing is open afterwards.
 */
export async function approve(entry: MapEntry, approval: Approval): Promise<Changed> {
  const { by, seen, today, at, note } = approval
  if (by.kind !== 'person') return refuse('not_a_person', `Only a person can approve an entry. "${by.name}" is a program.`)
  const wrong = wrongWay(entry.state, 'approved')
  if (wrong) return wrong
  if (entry.content.owner === undefined) return refuse('no_owner', 'This entry has no owner. Say first who is responsible for it.')
  if (!isOwner(entry.content, by)) return refuse('not_the_owner', `Only the owner (${entry.content.owner}) can approve this entry.`)
  if (lacksSource(entry)) return refuse('no_source', 'This entry has no source. Say first where it comes from, or that a person said it.')
  const digest = await entryDigest(entry)
  if (digest !== seen) return refuse('content_changed', 'The entry was changed after you opened it. Look at the change first.')
  const until = entry.content.valid?.until
  if (until && until < today) return refuse('last_day_is_over', `The last day of this entry was ${until}. Give it another last day first.`)
  const tested = checksPassed(entry, digest)
  const approved: Approved = { by: by.id, at, digest, tested, ...(note === undefined ? {} : { note }) }
  const { inUse: _inUse, outdated: _outdated, open: _open, ...rest } = entry
  return { ok: true, entry: { ...rest, state: 'approved', approved } }
}

/**
 * Stops an entry: its source changed, its last day is over, or the owner takes the approval back. No agent uses it until the owner confirms.
 * A draft beside an approved version loses that version too, so that a change of the entry is no way around the stop.
 */
export function markOutdated(entry: MapEntry, outdated: { by: Actor; at: string; reason: string }): Changed {
  const inUse = entry.state === 'draft' || entry.state === 'tested' ? entry.inUse : undefined
  if (outdated.by.kind === 'person' && !isOwner(entry.content, outdated.by) && !(inUse && isOwner(inUse.content, outdated.by))) {
    return refuse('not_the_owner', `Only the owner (${entry.content.owner ?? 'nobody yet'}) can take the approval back.`)
  }
  if (inUse) {
    const { inUse: _inUse, ...rest } = entry
    return { ok: true, entry: { ...rest, state: entry.state, outdated } }
  }
  const wrong = wrongWay(entry.state, 'outdated')
  if (wrong) return wrong
  if (entry.state === 'tested' && outdated.by.kind === 'person') return refuse('not_allowed', 'Nobody approved this entry yet. Change it or take it out.')
  return { ok: true, entry: entry.state === 'outdated' ? entry : { ...entry, state: 'outdated', outdated } }
}

/** What an agent wants to do with an entry. `explain`: search and answer with it. `act`: decide and act with it. */
export type Use = 'explain' | 'act'

/**
 * The content that may be used for this today, or null. `approved: false` means that an answer has to say that nobody approved it.
 * To act, an entry needs an approval and has to hold today, in the time zone of the area.
 */
export function usable(entry: MapEntry, use: Use, today: string): { content: EntryContent; approved: false } | { content: EntryContent; approved: Approved } | null {
  const version: ApprovedVersion | undefined = entry.state === 'approved' && entry.approved ? { content: entry.content, approved: entry.approved } : entry.state === 'outdated' ? undefined : entry.inUse
  if (version) return version.content.valid === undefined || holdsOn({ valid: version.content.valid }, today) ? version : null
  if (use === 'explain' && entry.state === 'tested') return { content: entry.content, approved: false }
  return null
}

/** True when the last day of an approved entry is over, so that the watch marks it as outdated. */
export function lastDayIsOver(entry: MapEntry, today: string): boolean {
  const content = entry.state === 'approved' ? entry.content : entry.inUse?.content
  const until = content?.valid?.until
  return until !== undefined && until !== null && until < today
}
