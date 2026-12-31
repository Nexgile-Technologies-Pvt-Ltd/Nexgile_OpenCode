/**
 * What a person does who agrees with everything: presses **Create** on the agent's cards and accepts its suggestions
 * (MSR-2). It uses the requests of these buttons, so nothing is approved, deleted or given to somebody: only pages, their
 * places and their words are taken over.
 */
import type { AgentChatMessage, AgentChatProposal, ValueChange } from '@nexgile/platform-client'
import { refusalOf, type World } from './world.ts'

/** The cards that a person presses who wants the pages. Work items, test cases and feedback are no pages, and nothing is deleted. */
const TAKEN = ['document', 'structure', 'suggestion', 'rename', 'move', 'contract'] as const satisfies ReadonlyArray<AgentChatProposal['kind']>
const isTaken = (p: AgentChatProposal): boolean => p.applied === null && (TAKEN as readonly string[]).includes(p.kind)

const nameOf = (p: AgentChatProposal): string => ('title' in p ? p.title : p.summary)

/** Keeps what went wrong beside the requests, once. */
export function note(w: World, at: string, error: { code: string; what: string }): void {
  if (w.part.errors.some((e) => e.at === at && e.code === error.code)) return
  w.part.errors.push({ at, ...error })
  w.say(`! ${at}: ${error.what} (${error.code})`)
  w.save()
}

/** Presses the button of every card of an answer, in the order in which the agent made them. Answers how many it created or changed. */
export async function takeProposals(w: World, chatId: string, answer: Pick<AgentChatMessage, 'id' | 'proposals'>): Promise<number> {
  let taken = 0
  for (const p of answer.proposals.filter(isTaken)) {
    try {
      const { proposal } = await w.api.call('specs.agentChats.apply', { params: { orgId: w.orgId, chatId, messageId: answer.id }, body: { proposalId: p.id } })
      taken++
      if (proposal.applied?.skipped) note(w, nameOf(p), { code: 'text_missing', what: `${proposal.applied.skipped} of its sections did not arrive in the page` })
    } catch (error) {
      const refusal = refusalOf(error)
      // pressed already, by the run that was killed after it
      if (refusal.code !== 'proposal_applied') note(w, nameOf(p), refusal)
    }
  }
  return taken
}

/** Accepts every suggestion that waits in the project. Answers how many. */
export async function acceptAll(w: World, projectId: string): Promise<number> {
  let accepted = 0
  const left = new Set<string>()
  for (;;) {
    const { documents } = await w.api.call('specs.suggestions.pendingDocuments', { params: { orgId: w.orgId, projectId }, query: {} })
    const open = documents.filter((d) => !left.has(d.documentId))
    if (open.length === 0) return accepted
    for (const d of open) {
      const at = d.specName ?? d.title
      const params = { orgId: w.orgId, documentId: d.documentId }
      try {
        const { decided, skipped } = await w.api.call('specs.suggestions.decide', { params, body: { decision: 'accept' } })
        accepted += decided.length
        if (decided.length > 0) continue
        left.add(d.documentId)
        // of two for the same words a person takes one, and one that was typed in meanwhile is accepted by itself
        for (const { id, reason } of skipped) {
          if (reason === 'already_decided') continue
          try {
            await w.api.call('specs.suggestions.accept', { params: { orgId: w.orgId, suggestionId: id }, body: {} })
            accepted++
          } catch (error) {
            note(w, at, refusalOf(error))
          }
        }
      } catch (error) {
        left.add(d.documentId)
        note(w, at, refusalOf(error))
      }
    }
    w.save()
  }
}

const LOOK_MS = 5_000
/** So often nothing new may be found before the pages are said to agree: a change is looked for in the moment after it was accepted. */
const QUIET_LOOKS = 5
/** An agent says within half a minute what a place means. */
const MEANING_LOOKS = 60
/** So often a place is asked to change: one beside a suggestion that waits takes no other, and is open again when that one was accepted. */
const PRESSES = 3

const isBeingWritten = (state: ValueChange['state']): boolean => state === 'changing' || state === 'going_back'

/**
 * SOU-3: presses "Change" for every value, name and rule that what was accepted changed: the places that mean the same get the new one, and the
 * sentences that still tell an old rule a suggestion, which is accepted too (SOU-4). What the agent is not sure of stays, as it does for a person who
 * reads no further. Answers how many places changed.
 */
export async function changeEverywhere(w: World, projectId: string): Promise<number> {
  const params = { orgId: w.orgId, projectId }
  /** What was seen to its end, with the places that were asked to change, and how often. */
  const pressed = new Map<string, Map<string, number>>()
  const refused = new Set<string>()
  const looks = new Map<string, number>()
  let changed = 0
  let reads = 0
  for (let quiet = 0; quiet < QUIET_LOOKS; quiet++) {
    if (w.isInterrupted()) return changed
    let changes
    try {
      changes = (await w.api.call('specs.valueChanges.list', { params, query: {} })).changes
    } catch (error) {
      // without the switch nobody looks for other places
      if (refusalOf(error).code === 'feature_disabled') return 0
      throw error
    }
    for (const { id, state } of changes) {
      if (isBeingWritten(state)) quiet = -1
      if (state !== 'open' || refused.has(id)) continue
      const asked = pressed.get(id) ?? new Map<string, number>()
      const change = await w.api.call('specs.valueChanges.get', { params: { ...params, changeId: id } })
      const seen = (looks.get(id) ?? 0) + 1
      looks.set(id, seen)
      if ((change.meaning === 'waiting' || change.meaning === 'asked') && seen < MEANING_LOOKS) {
        quiet = -1
        continue
      }
      const same = change.places.filter((p) => p.state === 'open' && p.means === 'same' && (p.way === 'change' || p.way === 'suggest') && (asked.get(p.id) ?? 0) < PRESSES)
      const what = change.now === null ? `"${change.was}" is gone` : `${change.was} is now ${change.now}`
      if (!pressed.has(id)) w.say(`${what}: ${same.length} other places change, ${change.places.filter((p) => p.means === 'other').length} mean something else, ${change.places.filter((p) => p.means === 'unsure' || p.means === 'waiting').length} are not sure`)
      else if (same.length > 0) w.say(`${what}: ${same.length} places are asked once more`)
      pressed.set(id, asked)
      if (same.length === 0) continue
      try {
        await w.api.call('specs.valueChanges.change', { params: { ...params, changeId: id }, body: { placeIds: same.map((p) => p.id) } })
        changed += same.filter((p) => !asked.has(p.id)).length
        for (const p of same) asked.set(p.id, (asked.get(p.id) ?? 0) + 1)
        quiet = -1
      } catch (error) {
        refused.add(id)
        note(w, what, refusalOf(error))
      }
    }
    // the sentences that tell an old rule are named only when an agent has read them: until then no list says that something comes
    const { jobs } = await w.api.call('specs.agentJobs.list', { params, query: { kind: 'same_value', status: 'active', limit: 1 } })
    if (jobs.length > 0 && reads++ < MEANING_LOOKS) quiet = -1
    if ([...pressed.values()].some((p) => p.size > 0) && !changes.some((c) => isBeingWritten(c.state)) && (await acceptAll(w, projectId)) > 0) quiet = -1
    await w.sleep(LOOK_MS)
  }
  // a place that somebody wrote in meanwhile, or that would not take it, is no changed one
  for (const [id, asked] of pressed) {
    if (asked.size === 0) continue
    const { was, places } = await w.api.call('specs.valueChanges.get', { params: { ...params, changeId: id } })
    for (const p of places) {
      if (!asked.has(p.id) || p.state === 'changed' || p.state === 'suggested') continue
      changed--
      note(w, `${p.name}: ${was}`, { code: p.reason ?? 'not_changed', what: 'The place kept the old value' })
    }
  }
  return changed
}
