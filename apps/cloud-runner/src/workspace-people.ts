/**
 * What the people of this workspace may do here (CTL-3, docs/cloud/roles.md#what-the-agent-may-do-for-somebody).
 *
 * The gateway and the channel guard check what a person calls. The agent does things for a person after that call, sometimes for hours, so the
 * runner has to know what they may do now: the heartbeat's answer names everybody who may work in the workspace, with the rights of those who do not
 * have all of them. A role that changes therefore holds for work that is going on within one period of the heartbeat (30 seconds). A merge cannot be taken
 * back, so the platform is asked once more right before it, and while it does not answer nothing is merged.
 *
 * - Somebody who is not on the list has left the workspace or the organisation: nothing more is done for them. Or they came after it was written: the platform
 *   is asked again as soon as they open the workspace (`cameIn`), and before a source is used for them (`isNew`).
 * - Without a list everybody who works here has every right: the organisation has no roles of its own. Who of those for whom something is done left all the same
 *   is asked by their ids (`doneFor`, `left`), with each heartbeat and right before a merge. Until the platform says it, as also while it is away or
 *   older than this question, the work goes on.
 * - Work that nobody known asked for (a schedule, an event) has the rights of whoever the workspace belongs to.
 * - When the platform has not answered for `STALE_MS`, or not yet, nobody knows what holds, and nothing that needs a right is done.
 */
import { RUNNER_DONE_FOR_MAX, RunnerDoneFor, RunnerPeopleResponse, type RunnerHeartbeat, type RunnerHeartbeatResponse } from '@nexgile/platform-client/internal'
import type { PersonAct } from '@nexgile/shared/agent/person-rights'
import type { CloudRight } from '@nexgile/shared/protocol/cloud-rights'
import { logEvent } from './log.ts'
import { PlatformApiError, type PlatformApi } from './platform-api.ts'

/** Four beats: a platform that is away for a minute stops nobody, but for a merge. */
export const STALE_MS = 120_000

const RIGHT: Readonly<Record<PersonAct, CloudRight>> = { merge: 'cowork.merge', sources: 'cowork.sources.use', sign_ins: 'cowork.browser.sign_ins', threads: 'cowork.threads.start', commands: 'cowork.terminal' }

const NOT_KNOWN = 'What the person may do here could not be read from the platform, so this was not done. Try again in a minute.'
const GONE = 'The person who asked for this does not work in this workspace any more, so this was not done for them.'
const NO_RIGHT: Readonly<Record<PersonAct, string>> = {
  merge: 'The person you work for may not merge here: their roles in the organisation do not have the right "Merge". Nothing was merged. Do not try another way: say that the change is ready, and that somebody with this right merges it.',
  sources: 'The person you work for may not use connected sources here: their roles in the organisation do not have the right "Use sources". Do not try another way: go on without them, or say what is missing.',
  sign_ins: 'The person you work for may not use the browser\'s saved sign-ins and test accounts here: their roles in the organisation do not have the right "Use saved sign-ins of the browser".',
  threads: 'The person you work for may not start work here: their roles in the organisation do not have the right "Start threads".',
  commands: 'The person you work for may not run commands here: their roles in the organisation do not have the right "Use the terminal".',
}

type People = NonNullable<RunnerHeartbeatResponse['people']>
type Answer = Pick<RunnerHeartbeatResponse, 'people' | 'left'>

export interface WorkspacePeople {
  /** `sent`: the heartbeat that this answers. */
  onHeartbeat(answer: Answer, sent?: Pick<RunnerHeartbeat, 'doneFor'>): void
  /** What the next heartbeat asks: whom something was done for. Undefined: this platform does not know the question, or says who may do what. */
  doneFor(): string[] | undefined
  /** Asks the platform now, right before a merge for these people; without an answer `refusal` says so. Several that ask at once share one question that began after them. */
  askNow(people?: readonly string[]): Promise<void>
  /** Whether the list does not name one of these. They can have come after it was written, so the platform is asked before anything is refused to them. */
  isNew(people: readonly string[]): boolean
  /** Somebody opened the workspace: the platform let them in, so a list that does not name them is from before they came. */
  cameIn(person: string): void
  /** Why this is not done for these people (none: for whoever the workspace belongs to), or undefined. */
  refusal(people: readonly string[], act: PersonAct): string | undefined
  /** False before the first answer of the platform, and when the last one is too old. */
  known(): boolean
  /** Everybody who may work here, where it is not known which of them asked. */
  everybody(): readonly string[]
  /** Whoever the workspace belongs to; undefined while nobody knows. */
  owner(): string | undefined
}

/** Asks the platform for the list of this moment, or who of these people left. One from before that answer has no such address: what the heartbeat said holds then. */
export const peopleAsker = (api: PlatformApi, token: () => string) => (doneFor?: readonly string[]): Promise<RunnerPeopleResponse | null> =>
  api.call({ ...(doneFor ? { method: 'POST' as const, body: { doneFor } } : { method: 'GET' as const }), route: 'people', token: token(), schema: RunnerPeopleResponse }).catch((error: unknown) => {
    if (error instanceof PlatformApiError && error.status === 404) return null
    throw error
  })

export interface WorkspacePeopleOptions {
  /** False in `dev` mode, where no heartbeat ever answers and one person works. */
  hasPlatform: boolean
  /** The same list at this moment, or who of these left; null: this platform has no such answer. Left out: nobody is asked. */
  ask?: (doneFor?: readonly string[]) => Promise<Answer | null>
  now?: () => number
  staleMs?: number
}

export function createWorkspacePeople({ hasPlatform, ask, now = Date.now, staleMs = STALE_MS }: WorkspacePeopleOptions): WorkspacePeople {
  let known: ReadonlyMap<string, People[number]> | null = null
  let heardAt: number | null = null
  let shape = ''
  /** The last question before a merge was not answered, and no heartbeat was since. */
  let isInDoubt = false
  let asking: Promise<void> | null = null
  let next: Promise<void> | null = null
  /** For whom something was done, as many as the platform is asked about; those of last are at the end. */
  const askers = new Set<string>()
  const left = new Set<string>()
  /** The platform knows the question: a heartbeat with a field that it does not know is refused. */
  let canAskWhoLeft = false
  const remember = (people: readonly string[]) => {
    for (const id of people) {
      if (!RunnerDoneFor.element.safeParse(id).success) continue
      askers.delete(id)
      askers.add(id)
      if (askers.size > RUNNER_DONE_FOR_MAX) askers.delete(askers.values().next().value!)
    }
  }
  const doneFor = () => (canAskWhoLeft && !known ? [...askers] : undefined)
  const isKnown = () => !hasPlatform || (heardAt !== null && (known === null || now() - heardAt <= staleMs))
  const hear = ({ people, left: gone }: Answer, asked: readonly string[] = []) => {
    heardAt = now()
    canAskWhoLeft = gone !== undefined
    // somebody about whom it was not asked is as before
    for (const id of asked) left.delete(id)
    for (const id of gone ?? []) left.add(id)
    isInDoubt = false
    known = people ? new Map(people.map((person) => [person.id, person])) : null
    const next = JSON.stringify(people ?? null)
    if (next === shape) return
    if (people || shape) logEvent('runner.people', { count: people?.length ?? null, limited: people?.filter((person) => person.rights).length ?? 0 })
    shape = next
  }
  const askOnce = async (): Promise<void> => {
    try {
      const about = doneFor()
      const answer = await ask!(about)
      if (answer) hear(answer, about)
    } catch {
      isInDoubt = true
    }
  }
  const isNew = (people: readonly string[]) => known !== null && people.some((id) => !known!.has(id))
  const askNow = (people: readonly string[] = []): Promise<void> => {
    if (!hasPlatform || !ask) return Promise.resolve()
    remember(people)
    return next ??= (async () => {
      await asking
      next = null
      asking = askOnce().finally(() => { asking = null })
      await asking
    })()
  }
  return {
    known: () => isKnown() && !isInDoubt,
    onHeartbeat: (answer, sent) => hear(answer, sent?.doneFor),
    doneFor,
    askNow,
    isNew,
    cameIn(person) {
      if (isNew([person])) void askNow([person])
    },
    refusal(people, act) {
      remember(people)
      if (!isKnown()) return NOT_KNOWN
      if (!known) return people.some((id) => left.has(id)) ? GONE : undefined
      if (isInDoubt && act === 'merge') return NOT_KNOWN
      const asked = people.length > 0 ? people : [...known.values()].filter((person) => person.isOwner).map((person) => person.id)
      if (asked.length === 0) return GONE
      for (const id of asked) {
        const person = known.get(id)
        if (!person) return isInDoubt ? NOT_KNOWN : GONE
        if (person.rights && !person.rights.includes(RIGHT[act])) return NO_RIGHT[act]
      }
      return undefined
    },
    everybody: () => [...(known?.keys() ?? [])],
    owner: () => [...(known?.values() ?? [])].find((person) => person.isOwner)?.id,
  }
}
