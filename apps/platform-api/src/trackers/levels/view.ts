/**
 * What the Plan page of a spec shows of its tickets: those that are there, and for each project of a tracker what each level
 * would become, how many tickets are missing, how the first one would look, and how far the job is that makes them.
 */
import type { OrgTx } from '@nexgile/db'
import { PLAN_TICKET_LIMITS, ticketKindOf, type PlanTickets, type PlanTicketTarget } from '@nexgile/platform-client'
import { seesWhole } from '../../specs/areas/reach.ts'
import { ticketAddress } from '../client.ts'
import { cut } from '../jira/fields.ts'
import { productOf } from '../products.ts'
import { titleThere } from '../send/rules.ts'
import { trackersOf, type TrackerRow } from '../store.ts'
import { levelTypesOf, planAddress, takesTickets } from './make.ts'
import { aboveOf, chosenTypes, countsOf, EPIC, suggestedTypes, taskType, thereOf, toMake, type LevelOptions, type Next } from './rules.ts'
import { lastTypes, levelsOf, publicState, runOf, type RunRow, type SpecLevels } from './store.ts'

export interface ViewOptions {
  /** Whether requirements can be "not now". */
  scope: boolean
  now: Date
  publicUrl: string
  /** The kill switches of the sending; off: what is there is shown, and nothing can be made. */
  enabled: boolean
}

const runView = (run: RunRow): NonNullable<PlanTicketTarget['run']> => {
  const state = publicState(run)
  return {
    state,
    askedBy: run.askedByName,
    askedAt: run.askedAt.toISOString(),
    made: run.made,
    waitsUntil: state === 'waiting' ? (run.nextAt?.toISOString() ?? null) : null,
    problem: run.problem,
    refused: run.refused.slice(0, PLAN_TICKET_LIMITS.refused).map(({ level, title, words }) => ({ level, title: title.slice(0, 255), words })),
  }
}

/** The ticket that a person would see first, as it would be made. */
async function sampleOf(tx: OrgTx, next: Next | undefined, here: SpecLevels, options: LevelOptions, task: string | null, nests: boolean): Promise<PlanTicketTarget['sample']> {
  if (!next) return null
  const type = next.level === 'task' && task !== null ? taskType(options, task, next.task.type, Boolean(next.story?.ticket)) : null
  const above = aboveOf(next, here, type ?? { level: 'item' }, nests)
  const said = async () => {
    if (next.level === 'epic') return here.epicText
    if (next.level === 'story') return here.storyTexts.get(next.story.id) ?? ''
    const [item] = await tx.named('trackers.levels.sample')<{ purpose: string }>`select purpose from work_items where org_id = ${tx.orgId} and id = ${next.task.itemId}`
    return item?.purpose ?? ''
  }
  const title = next.level === EPIC ? here.spec.title : next.level === 'story' ? next.story.title || `Requirement ${next.story.id}` : next.task.title
  return { level: next.level, title: titleThere(title), text: cut(await said(), PLAN_TICKET_LIMITS.sampleChars), partOf: above?.key ?? null }
}

async function targetOf(tx: OrgTx, tracker: TrackerRow, here: SpecLevels): Promise<PlanTicketTarget> {
  const options = await levelTypesOf(tx, tracker)
  const words = productOf(tracker.kind).levels
  const suggested = suggestedTypes(options, words)
  const run = await runOf(tx, tracker.id, here.spec.id)
  const chosen = chosenTypes(options, run?.types ?? (await lastTypes(tx, tracker.id)), suggested)
  const { next } = toMake(here, suggested)
  const named = (types: LevelOptions[keyof LevelOptions]) => types.map(({ id, name }) => ({ id, name }))
  return {
    trackerId: tracker.id,
    kind: ticketKindOf(tracker.kind),
    key: tracker.key,
    name: tracker.name,
    sending: await takesTickets(tx, tracker),
    types: { epic: named(options.epic), story: named(options.story), task: named(options.task) },
    parts: options.task.filter((t) => t.level === 'part').map((t) => t.id),
    chosen,
    there: thereOf(here),
    missing: countsOf(next),
    sample: await sampleOf(tx, toMake(here, chosen).next[0], here, options, chosen.task, words.nests),
    run: run && runView(run),
  }
}

/** Null when the spec is gone. */
export async function planTicketsView(tx: OrgTx, spec: { id: string; projectId: string }, o: ViewOptions): Promise<PlanTickets> {
  const trackers = await trackersOf(tx, spec.projectId)
  // who sees a part of the project only sees none of its trackers, and is not told that there is none
  const [sees] = await tx.named('trackers.levels.sees')<{ all: boolean }>`select ${seesWhole(tx, spec.projectId)} as "all"`
  const out: PlanTickets = { targets: [], connect: o.enabled && trackers.length === 0 && sees?.all === true, tickets: [] }
  const seen = new Set<string>()
  const ticket = (level: PlanTickets['tickets'][number]['level'], of: string, key: string, url: string) => {
    if (seen.has(`${of} ${url}`) || out.tickets.length >= PLAN_TICKET_LIMITS.tickets) return
    seen.add(`${of} ${url}`)
    out.tickets.push({ level, of, key, url })
  }
  const planUrl = await planAddress(tx, o.publicUrl, spec.projectId)
  for (const tracker of trackers) {
    if (tracker.state === 'disconnected' || tracker.state === 'removing') continue
    const here = await levelsOf(tx, tracker, spec.id, { scope: o.scope, now: o.now, planUrl })
    if (!here) break
    if (here.epic) ticket('epic', '', here.epic.key, ticketAddress(tracker.address, here.epic.key))
    for (const story of here.stories) if (story.ticket) ticket('story', story.id, story.ticket.key, ticketAddress(tracker.address, story.ticket.key))
    for (const task of [...here.stories.flatMap((s) => s.tasks), ...here.others]) if (task.ticket) ticket('task', task.key, task.ticket.key, task.ticket.url)
    if (o.enabled && tracker.state === 'active') out.targets.push(await targetOf(tx, tracker, here))
  }
  return out
}
