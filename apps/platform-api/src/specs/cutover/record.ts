/**
 * RPL-5: a switch-over plan and the record of a run as a document: for the Word file and the PDF that are at hand when
 * Nexgile is not (`doc-files/cutover.ts`), and for the project, where the record of a real run is a document that nobody
 * can change. It is made of the document's own nodes, so that nothing a step or an entry says is read as Markdown.
 *
 * Times are the ones of the clock in the plan's time zone. When that clock is changed during the plan or the run, each
 * time also says how far it is from UTC, because one hour of such a night comes twice.
 */
import type { JSONContent } from '@tiptap/core'
import type { OrgTx } from '@nexgile/db'
import type { CutoverEntry, CutoverEntryKind, CutoverPerson, CutoverRun, CutoverStep } from '@nexgile/platform-client'
import { N, serializeSpecDoc } from '@nexgile/spec-editor'
import { clockChanges, forecastOf, partsOf, runOf, scheduleOf, toUndo, type CutoverPlanLike } from '@nexgile/spec-model/cutover'
import { onPaper } from '../../languages/in-place.ts'
import { ApiError } from '../../http/errors.ts'
import { translator, type Translate } from '../doc-files/words.ts'
import { designPlace, createProjectDoc } from '../project-docs.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'

const text = (value: string, bold = false): JSONContent => ({ type: N.text, text: value, ...(bold ? { marks: [{ type: N.bold }] } : {}) })
type Line = readonly JSONContent[]
const inline = (nodes: Line): JSONContent[] => nodes.filter((n) => n.type !== N.text || n.text !== '')
const heading = (level: number, words: string): JSONContent => ({ type: N.heading, attrs: { level }, content: inline([text(words)]) })
const lines = (all: readonly Line[]): JSONContent[] => all.filter((l) => l.length > 0).flatMap((l, n) => (n === 0 ? inline(l) : [{ type: N.hardBreak }, ...inline(l)]))
const paragraph = (...all: Line[]): JSONContent => ({ type: N.paragraph, content: lines(all) })
/** What somebody typed on several lines. */
const typed = (value: string): Line[] => value.split(/\r?\n/).map((l) => [text(l)])
const table = (head: readonly string[], rows: ReadonlyArray<ReadonlyArray<readonly Line[]>>): JSONContent => ({
  type: N.specTable,
  content: [
    { type: N.specTableRow, content: head.map((h) => ({ type: N.specTableHeader, content: inline([text(h)]) })) },
    ...rows.map((cells) => ({ type: N.specTableRow, content: cells.map((cell) => ({ type: N.specTableCell, content: lines(cell) })) })),
  ],
})

export type PlanWords = Pick<CutoverRun['plan'], 'timeZone' | 'startsAt' | 'endsAt' | 'contacts'> & { steps: readonly CutoverStep[] }

export const modelOf = (plan: PlanWords): CutoverPlanLike => ({
  ...plan,
  steps: plan.steps.map((s) => ({ id: s.id, kind: s.kind, startsAt: s.startsAt, minutes: s.minutes, waitsFor: s.waitsFor, owned: s.owner !== null, undo: s.undo !== null, conditions: s.conditions.length })),
})

export const KIND_KEYS = {
  work: 'specs.cutover.kind.work',
  check: 'specs.cutover.kind.check',
  decision: 'specs.cutover.kind.decision',
  no_return: 'specs.cutover.kind.noReturn',
} as const satisfies Record<CutoverStep['kind'], string>

const ENTRY_KEYS = {
  started: 'specs.cutover.entry.started',
  done: 'specs.cutover.entry.done',
  problem: 'specs.cutover.entry.problem',
  solved: 'specs.cutover.entry.solved',
  reopened: 'specs.cutover.entry.reopened',
  ticked: 'specs.cutover.entry.ticked',
  unticked: 'specs.cutover.entry.unticked',
  go: 'specs.cutover.entry.go',
  no_go: 'specs.cutover.entry.noGo',
  note: 'specs.cutover.entry.note',
  going_back: 'specs.cutover.entry.goingBack',
  undone: 'specs.cutover.entry.undone',
  finished: 'specs.cutover.entry.finished',
  stopped: 'specs.cutover.entry.stopped',
} as const satisfies Record<CutoverEntryKind, string>

const OUTCOME_KEYS = { done: 'specs.cutover.outcome.done', went_back: 'specs.cutover.outcome.wentBack', stopped: 'specs.cutover.outcome.stopped' } as const

/** From here on the name of a weekday no longer says which day it is: a run a week after its plan would look like it was on time. */
const NAMED_DAYS_MS = 6 * 24 * 60 * 60_000

/**
 * Writes moments as the clock in `zone` shows them, with the distance to UTC when it is changed between the first and the last of
 * `moments`; `short` has the date only where the weekday is not enough.
 */
export function clockOf(zone: string, moments: readonly number[]) {
  const [first, last] = [Math.min(...moments), Math.max(...moments)]
  const changes = clockChanges(first, last, zone)
  const offset = changes ? ({ timeZoneName: 'shortOffset' } as const) : {}
  const full = new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...offset })
  const short = new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'short', ...(last - first >= NAMED_DAYS_MS ? ({ day: 'numeric', month: 'short' } as const) : {}), hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...offset })
  return { full: (at: number) => full.format(at), short: (at: number) => short.format(at) }
}

/** "2 days 3 h 20 min", without the parts that are none. */
function length(minutes: number, t: Translate): string {
  const { days, hours, minutes: rest } = partsOf(minutes)
  const parts = [
    ...(days > 0 ? [t('specs.cutover.length.days', { count: days, formatted: String(days) })] : []),
    ...(hours > 0 ? [t('specs.cutover.length.hours', { hours })] : []),
    ...(rest > 0 || days + hours === 0 ? [t('specs.cutover.length.minutes', { minutes: rest })] : []),
  ]
  return parts.join(' ')
}

const personName = (p: CutoverPerson | null, t: Translate): string => (p === null ? t('specs.cutover.file.nobody') : (p.name ?? t(p.userId ? 'specs.members.unnamed' : 'specs.workItems.formerMember')))

/** What a step is, who does it, and how to check and undo it. */
function stepLines(s: CutoverStep, t: Translate, ticked?: readonly number[]): Line[] {
  return [
    [text(s.name, true)],
    ...(s.kind === 'work' ? [] : [[text(t(KIND_KEYS[s.kind]))]]),
    ...s.conditions.map((c, n): Line => [text(`${ticked === undefined || !ticked.includes(n) ? '\u2610' : '\u2611'} ${c}`)]),
    ...(s.check ? [[text(`${t('specs.cutover.step.check')}: `, true), text(oneLine(s.check))]] : []),
    ...(s.undo ? [[text(`${t('specs.cutover.step.undo')}: `, true), text(oneLine(s.undo))]] : []),
  ]
}
const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim()
const whoLines = (s: CutoverStep, t: Translate): Line[] => [[text(personName(s.owner, t))], ...(s.deputy ? [[text(t('specs.cutover.file.deputy', { name: personName(s.deputy, t) }))]] : [])]

const contactsPart = (plan: PlanWords, t: Translate, level: number): JSONContent[] => (plan.contacts ? [heading(level, t('specs.cutover.contacts')), paragraph(...typed(plan.contacts))] : [])

/** The plan, as it is printed or downloaded. */
export const planDocument = (plan: PlanWords, t: Translate = translator()): JSONContent => onPaper(plan, (held) => documentOf(held, t))

function documentOf(plan: PlanWords, t: Translate): JSONContent {
  const own = modelOf(plan)
  const schedule = scheduleOf(own)
  const clock = clockOf(plan.timeZone, [schedule.start, schedule.end, schedule.windowEnd])
  const over = Math.round((schedule.end - schedule.windowEnd) / 60_000)
  const chain = new Set(schedule.chain)
  const number = new Map(plan.steps.map((s, n) => [s.id, n + 1]))
  return {
    type: N.doc,
    content: [
      heading(1, t('specs.cutover.file.window')),
      paragraph(
        [text(t('specs.cutover.file.windowOf', { start: clock.full(schedule.start), end: clock.full(schedule.windowEnd), zone: plan.timeZone }))],
        [text(t('specs.cutover.file.ends', { end: clock.full(schedule.end) }), true)],
        [text(over > 0 ? t('specs.cutover.file.tooLong', { length: length(over, t) }) : t('specs.cutover.file.fits', { length: length(-over, t) }))],
      ),
      ...contactsPart(plan, t, 1),
      heading(1, t('specs.cutover.steps')),
      plan.steps.length === 0
        ? paragraph([text(t('specs.cutover.noSteps'))])
        : table(
            [t('specs.cutover.file.number'), t('specs.cutover.file.step'), t('specs.cutover.file.when'), t('specs.cutover.file.who'), t('specs.cutover.file.waitsFor')],
            plan.steps.map((s, n) => {
              const at = schedule.steps.get(s.id)!
              return [
                [[text(String(n + 1))]],
                stepLines(s, t),
                [[text(clock.short(at.start), true)], [text(t('specs.cutover.file.until', { end: clock.short(at.end) }))], [text(length(s.minutes, t))], ...(chain.has(s.id) ? [[text(t('specs.cutover.onChain'))]] : [])],
                whoLines(s, t),
                [[text(s.waitsFor.map((id) => String(number.get(id)!)).join(', '))]],
              ]
            }),
          ),
    ],
  }
}

const ms = (iso: string) => Date.parse(iso)
const forModel = (entries: readonly CutoverEntry[]) => entries.map((e) => ({ kind: e.kind, step: e.stepId, at: ms(e.at), condition: e.condition }))

/** What `runContent` says, as it is printed or downloaded. */
export const runDocument = (run: CutoverRun, t: Translate = translator()): JSONContent => onPaper(run, (held) => ({ type: N.doc, content: runContent(held, t) }))

/** What a run was: when each step was planned and when it happened, and its log. `level`: of its headings. */
export function runContent(run: CutoverRun, t: Translate = translator(), level = 1): JSONContent[] {
  const { plan } = run
  const own = modelOf(plan)
  const state = runOf(own.steps, forModel(run.entries))
  const until = ms(run.endedAt ?? run.now)
  const { planned, behind } = forecastOf(own, state, { startedAt: ms(run.startedAt), rehearsal: run.kind === 'rehearsal', now: until })
  const clock = clockOf(plan.timeZone, [planned.start, planned.end, planned.windowEnd, ms(run.startedAt), until])
  const number = new Map(plan.steps.map((s, n) => [s.id, n + 1]))
  const stepName = (id: string) => t('specs.cutover.stepOf', { number: number.get(id)!, name: plan.steps.find((s) => s.id === id)!.name })
  const undo = new Set(state.phase === 'going_back' || state.outcome === 'went_back' ? toUndo(own.steps, state).map((s) => s.id) : [])

  const said = (e: CutoverEntry): Line[] => {
    const words = t(ENTRY_KEYS[e.kind], { step: e.stepId ? stepName(e.stepId) : '', condition: e.condition === null || !e.stepId ? '' : (plan.steps.find((s) => s.id === e.stepId)?.conditions[e.condition] ?? '') })
    return [
      [text(words)],
      ...(e.open.length > 0 ? [[text(t('specs.cutover.entry.exception', { steps: e.open.map(stepName).join(', ') }))]] : []),
      ...(e.kind === 'note' && e.stepId ? [[text(stepName(e.stepId))]] : []),
      ...(e.text ? typed(e.text) : []),
    ]
  }
  return [
    heading(level, t('specs.cutover.file.summary')),
    paragraph(
      [text(t(run.kind === 'real' ? 'specs.cutover.run.real' : 'specs.cutover.run.rehearsal'), true)],
      [text(t('specs.cutover.file.windowOf', { start: clock.full(planned.start), end: clock.full(planned.windowEnd), zone: plan.timeZone }))],
      [text(t('specs.cutover.file.startedBy', { time: clock.full(ms(run.startedAt)), name: personName(run.startedBy, t) }))],
      [text(run.endedAt && run.outcome ? t('specs.cutover.file.ended', { time: clock.full(until), outcome: t(OUTCOME_KEYS[run.outcome]) }) : t('specs.cutover.file.goingOn', { time: clock.full(until) }))],
      ...(run.outcome === 'done' ? [[text(behind > 0 ? t('specs.cutover.file.behind', { length: length(behind, t) }) : behind < 0 ? t('specs.cutover.file.ahead', { length: length(-behind, t) }) : t('specs.cutover.file.onTime'))]] : []),
    ),
    ...contactsPart(plan, t, level),
    heading(level, t('specs.cutover.steps')),
    table(
      [t('specs.cutover.file.number'), t('specs.cutover.file.step'), t('specs.cutover.file.planned'), t('specs.cutover.file.real'), t('specs.cutover.file.who')],
      plan.steps.map((s, n) => {
        const was = state.steps.get(s.id)!
        const at = planned.steps.get(s.id)!
        return [
          [[text(String(n + 1))]],
          stepLines(s, t, was.ticked),
          [[text(clock.short(at.start))], [text(t('specs.cutover.file.until', { end: clock.short(at.end) }))]],
          [
            ...(was.startedAt === null ? [[text(t('specs.cutover.file.notBegun'))]] : [[text(clock.short(was.startedAt))]]),
            ...(was.endedAt === null ? [] : [[text(t('specs.cutover.file.until', { end: clock.short(was.endedAt) }))]]),
            ...(was.state === 'problem' ? [[text(t('specs.cutover.state.problem'), true)]] : was.state === 'no_go' ? [[text(t('specs.cutover.state.noGo'), true)]] : []),
            ...(undo.has(s.id) ? [[text(was.undoneAt === null ? t('specs.cutover.file.notUndone') : t('specs.cutover.file.undoneAt', { time: clock.short(was.undoneAt) }))]] : []),
          ],
          whoLines(s, t),
        ]
      }),
    ),
    heading(level, t('specs.cutover.file.log')),
    run.entries.length === 0
      ? paragraph([text(t('specs.cutover.file.noLog'))])
      : table(
          [t('specs.cutover.file.time'), t('specs.cutover.file.by'), t('specs.cutover.file.what')],
          run.entries.map((e) => [[[text(clock.short(ms(e.at)))]], [[text(personName(e.by, t))]], said(e)]),
        ),
  ]
}

const cut = (value: string, chars: number) => {
  const all = [...value]
  return all.length > chars ? `${all.slice(0, chars - 1).join('').trimEnd()}\u2026` : value
}

/**
 * The record of a run that ended, as a document of the project that nobody can change: it is locked as an approved
 * document is, and nothing takes that lock away. Null when the project has no room for another document; the run's own page keeps
 * the record all the same.
 */
export async function writeRecord(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, run: CutoverRun): Promise<string | null> {
  const t = translator()
  const day = run.plan.startsAt.slice(0, 10)
  const title = cut(t('specs.cutover.file.title', { day: new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`)), name: oneLine(run.plan.name) }), ctx.limits.maxTitleChars)
  const markdown = serializeSpecDoc({ type: N.doc, content: [heading(1, title), ...runContent(run, t, 2)] })
  const base = `switch-over-${day}`
  for (const name of [base, ...Array.from({ length: 20 }, (_, n) => `${base}-${n + 2}`)]) {
    try {
      await designPlace(tx, projectId, name, {}, null)
      const doc = await createProjectDoc(tx, ctx, actor, projectId, { kind: 'system_design', scope: 'overview', name, title, compose: () => markdown })
      await tx.named('specs.cutover.record_lock')`update spec_documents set lock = 'approved' where org_id = ${tx.orgId} and id = ${doc.id}`
      return doc.id
    } catch (err) {
      if (!(err instanceof ApiError)) throw err
      if (err.code === 'limit_reached') return null
      if (err.code !== 'export_path_taken' && err.code !== 'name_taken') throw err
    }
  }
  return null
}
