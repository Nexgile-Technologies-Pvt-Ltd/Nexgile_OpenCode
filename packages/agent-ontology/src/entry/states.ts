/**
 * The four states of an entry, and all 16 ways from one to another: allowed or not, and who.
 *
 * | State | An agent may |
 * | --- | --- |
 * | `draft` | nothing |
 * | `tested` | search and explain with it, marked as not approved |
 * | `approved` | decide and act with it |
 * | `outdated` | nothing, until the owner confirms |
 */
import type { EntryState } from '@nexgile/agent-spec/schema'

/** `anyone`: a person or a program. `program`: the checks (ONT-5) or the watch (ONT-7). `owner`: a person who is the owner or has the owner's role. */
export type MayChange = 'anyone' | 'program' | 'owner' | 'owner_or_program'

export type StateChange = { allowed: true; who: MayChange; when: string } | { allowed: false; why: string }

export const STATE_CHANGES: Readonly<Record<EntryState, Readonly<Record<EntryState, StateChange>>>> = {
  draft: {
    draft: { allowed: true, who: 'anyone', when: 'a field is changed, or a machine that wrote it finds something new' },
    tested: { allowed: true, who: 'program', when: 'all automatic checks passed for exactly this content, and it has a source' },
    approved: { allowed: true, who: 'owner', when: 'the owner approves it without a check, and the approval says so' },
    outdated: { allowed: false, why: 'Nobody uses a draft, so nothing has to be stopped. What was found instead stands beside it.' },
  },
  tested: {
    draft: { allowed: true, who: 'anyone', when: 'a field is changed, or a new check does not pass' },
    tested: { allowed: true, who: 'program', when: 'the checks passed again' },
    approved: { allowed: true, who: 'owner', when: 'the owner approves exactly the content that was tested' },
    outdated: { allowed: true, who: 'program', when: 'its source changed: agents must not explain with it any more' },
  },
  approved: {
    draft: { allowed: true, who: 'anyone', when: 'a field is changed. The approved version stays in use until the new one is approved' },
    tested: { allowed: false, why: 'A check does not take an approval back. Change the entry, or mark it as outdated.' },
    approved: { allowed: true, who: 'owner', when: 'the owner approves the same content again, for example a new owner' },
    outdated: { allowed: true, who: 'owner_or_program', when: 'its source changed, its last day is over, or the owner takes the approval back' },
  },
  outdated: {
    draft: { allowed: true, who: 'anyone', when: 'a field is changed' },
    tested: { allowed: false, why: 'A person stopped trusting it, or its source changed. A check alone does not bring it back: the owner confirms it.' },
    approved: { allowed: true, who: 'owner', when: 'the owner confirms that it is still right' },
    outdated: { allowed: true, who: 'owner_or_program', when: 'there is one more reason. The first one stays' },
  },
}

export const stateChange = (from: EntryState, to: EntryState): StateChange => STATE_CHANGES[from][to]
