/**
 * "Make them in Jira, too" beside the plan of a spec (docs/specs/work-items.md, "The plan in your tracker"): what the epic, a
 * story and a task become in the tracker, how the first ticket would look, how many would be made, and how far that is. The
 * server decides, and makes the tickets one after the other while the person does something else.
 */
import { useId, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { TICKET_LEVELS, type PlanTickets, type PlanTicketTarget, type PlanTicketTypes, type TicketFieldValues, type TicketLevel } from '@nexgile/platform-client'
import { PrimaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { nameProps } from '../../shell/display'
import { CommentMarkdown } from '../comments/markdown'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { whenWords } from '../knowledge/sources-model'
import { projectSettingsPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { syncPath } from '../trackers/sync-model'
import { TicketFieldsForm } from '../trackers/TicketFieldsForm'
import { useTicketFields, type TicketFieldsForm as FieldsForm } from '../trackers/use-ticket-fields'
import { useTrackerWords } from '../trackers/words'
import { askProblem, firstTarget, isRunning, missingWith, runProblem, thereNow, typesFor, withType } from './tickets-model'

const BECOMES: Readonly<Record<TicketLevel, string>> = { epic: 'specs.plan.tickets.becomes.epic', story: 'specs.plan.tickets.becomes.story', task: 'specs.plan.tickets.becomes.task' }
const LEVEL: Readonly<Record<TicketLevel, string>> = { epic: 'specs.plan.epic', story: 'specs.plan.story', task: 'specs.plan.task' }

export interface TicketsPlace {
  orgSlug: string
  projectKey: string
}

/** The first ticket as it would stand there. */
export function TicketSample({ target, types }: { target: PlanTicketTarget; types: PlanTicketTypes }) {
  const { t } = useTrackerWords(target.kind)
  const { sample } = target
  if (!sample) return null
  const type = target.types[sample.level].find(one => one.id === types[sample.level])
  return (
    <div className="tickets-sample" data-plan-ticket-sample={sample.level}>
      <small>{type?.name ?? t(LEVEL[sample.level])}</small>
      <b {...nameProps(sample.title, 255)} />
      <CommentMarkdown body={sample.text} mentionLabel={name => name} />
      {sample.partOf && <p>{t('specs.plan.tickets.partOf', { key: sample.partOf })}</p>}
    </div>
  )
}

/** What the last request came to: how far it is, why it waits or stopped, and what the tracker did not make. */
function TicketRun({ target }: { target: PlanTicketTarget }) {
  const { t, i18n } = useTrackerWords(target.kind)
  const { run } = target
  if (!run) return null
  const problem = runProblem(run)
  const when = run.waitsUntil ? whenWords(run.waitsUntil, serverNow(), i18n.language || 'en') : ''
  return (
    <>
      <div role="status" data-plan-tickets-run={run.state}>
        {run.state === 'making' && <p className="tickets-making">{t('specs.plan.tickets.making', { count: run.made })}</p>}
        {problem && <p className={problem.waits ? '' : 'tickets-stopped'}>{t(problem.key, { when })}</p>}
      </div>
      {run.refused.length > 0 && (
        <div className="tickets-refused">
          <b>{t('specs.plan.tickets.refused', { count: run.refused.length })}</b>
          <ul data-plan-tickets-refused={run.refused.length}>
            {run.refused.map(({ level, title, words }) => <li key={`${level} ${title}`}><span>{title}</span> <small>{words || t('specs.plan.tickets.noWords')}</small></li>)}
          </ul>
        </div>
      )}
    </>
  )
}

/** What each level becomes, each with "No ticket" among its choices. */
function TypeFields({ target, types, disabled, onTypes }: { target: PlanTicketTarget; types: PlanTicketTypes; disabled: boolean; onTypes(types: PlanTicketTypes): void }) {
  const { t } = useTrackerWords(target.kind)
  const id = useId()
  return (
    <dl className="tickets-types">
      {TICKET_LEVELS.map(level => (
        <div key={level}>
          <dt><label htmlFor={`${id}-${level}`}>{t(BECOMES[level])}</label></dt>
          <dd>
            <select id={`${id}-${level}`} value={types[level] ?? ''} disabled={disabled} onChange={event => onTypes(withType(target, types, level, event.target.value || null))} data-plan-tickets-field={level}>
              {target.types[level].map(type => <option key={type.id} value={type.id}>{type.name}</option>)}
              <option value="">{t('specs.plan.tickets.none')}</option>
            </select>
          </dd>
        </div>
      ))}
    </dl>
  )
}

function TargetField({ targets, target, disabled, onTarget }: { targets: readonly PlanTicketTarget[]; target: PlanTicketTarget; disabled: boolean; onTarget(trackerId: string): void }) {
  const { t } = useTrackerWords(target.kind)
  const id = useId()
  if (targets.length < 2) return null
  return (
    <div className="build-field">
      <label htmlFor={id}>{t('specs.plan.tickets.where')}</label>
      <select id={id} value={target.trackerId} disabled={disabled} onChange={event => onTarget(event.target.value)} data-plan-tickets-field="target">
        {targets.map(one => <option key={one.trackerId} value={one.trackerId}>{nameOf(one, t)}</option>)}
      </select>
    </div>
  )
}

/** "Shop (SHOP)", or the key alone where the project has no other name. */
const nameOf = (target: Pick<PlanTicketTarget, 'name' | 'key'>, t: (key: string, values?: Record<string, unknown>) => string): string =>
  target.name === target.key ? target.key : t('specs.plan.tickets.projectName', { name: target.name, key: target.key })

interface TicketsProps {
  targets: readonly PlanTicketTarget[]
  target: PlanTicketTarget
  types: PlanTicketTypes
  /** What the project there wants of these tickets. */
  fields: FieldsForm
  onTarget(trackerId: string): void
  onTypes(types: PlanTicketTypes): void
}

const Fields = ({ target, types, fields, disabled }: Pick<TicketsProps, 'target' | 'types' | 'fields'> & { disabled: boolean }) =>
  <TicketFieldsForm kind={target.kind} form={fields} types={typesFor(target, types, fields.fields)} disabled={disabled} />

/** Beside the button that makes the work items: their tickets are made with them. `tasks`: how many work items that makes. */
export function TicketsOption({ targets, target, types, fields, onTarget, onTypes, chosen, tasks, disabled, onChoose }: TicketsProps & { chosen: boolean; tasks: number; disabled: boolean; onChoose(on: boolean): void }) {
  const { t } = useTrackerWords(target.kind)
  const id = useId()
  return (
    <div className="tickets-option" data-plan-tickets-option={target.key}>
      <label>
        <input type="checkbox" checked={chosen} disabled={disabled} onChange={event => onChoose(event.target.checked)} aria-describedby={id} data-plan-tickets-also="" />
        <span>
          <b>{t('specs.plan.tickets.title')}</b>
          <small id={id}>{t('specs.plan.tickets.project', { name: nameOf(target, t) })}</small>
        </span>
        <Check aria-hidden="true" size={18} strokeWidth={2.4} />
      </label>
      {chosen && (
        <>
          <TargetField targets={targets} target={target} disabled={disabled} onTarget={onTarget} />
          <TypeFields target={target} types={types} disabled={disabled} onTypes={onTypes} />
          <Fields target={target} types={types} fields={fields} disabled={disabled} />
          <p data-plan-tickets-count="">{t('specs.plan.tickets.count', { count: missingWith(target, types) + (types.task === null ? 0 : tasks) })}</p>
        </>
      )}
    </div>
  )
}

export interface TicketsViewProps extends TicketsProps {
  place: TicketsPlace
  /** The person makes work items here, and those of the plan are made. */
  mayMake: boolean
  busy: boolean
  problem: SpecsProblem | null
  onMake(): void
}

/** The card without a request of its own (unit tests render it with `react-dom/server`). */
export function TicketsView({ place, targets, target, types, fields, mayMake, busy, problem, onTarget, onTypes, onMake }: TicketsViewProps) {
  const { t } = useTrackerWords(target.kind)
  const id = useId()
  const missing = missingWith(target, types)
  const there = thereNow(target)
  // every level can be turned off: what is chosen then makes nothing, and the choice has to stay there
  const left = thereNow({ there: target.missing })
  const asks = mayMake && !isRunning(target) && left > 0
  return (
    <section className="plan-card plan-side tickets" aria-labelledby={id} data-plan-tickets={target.key}>
      {asks && !target.sending && <p className="tickets-test">{t('specs.plan.tickets.test')}</p>}
      <div>
        <h2 id={id}>{t(there === 0 ? 'specs.plan.tickets.title' : 'specs.plan.tickets.titleThere')}</h2>
        <p>{t('specs.plan.tickets.project', { name: nameOf(target, t) })}</p>
      </div>
      <TargetField targets={targets} target={target} disabled={busy} onTarget={onTarget} />
      <TicketRun target={target} />
      {there > 0 && <p data-plan-tickets-there={there}>{t(left > 0 ? 'specs.plan.tickets.kept' : 'specs.plan.tickets.allThere', { count: there })}</p>}
      {asks && target.sending && <TypeFields target={target} types={types} disabled={busy} onTypes={onTypes} />}
      {asks && target.sending && <Fields target={target} types={types} fields={fields} disabled={busy} />}
      {asks && target.sample && (
        <details open={!target.sending || undefined}>
          <summary>{t('specs.plan.tickets.sample')}</summary>
          <TicketSample target={target} types={types} />
        </details>
      )}
      {asks && <p className="plan-total" data-plan-tickets-count={missing}>{t('specs.plan.tickets.count', { count: missing })}</p>}
      {asks && !target.sending && <p>{t('specs.plan.tickets.startFirst')} <ShellLink href={syncPath(place.orgSlug, place.projectKey, target.trackerId)}>{t('specs.plan.tickets.start')}</ShellLink></p>}
      <SpecsProblemNotice problem={problem} />
      {asks && target.sending && <PrimaryButton onClick={onMake} disabled={busy || missing === 0 || fields.state === 'reading'} aria-busy={busy} data-plan-tickets-go="">{t(busy ? 'specs.plan.tickets.asking' : 'specs.plan.tickets.go', { count: missing })}</PrimaryButton>}
    </section>
  )
}

/** No project of a tracker is copied here: where it is connected. */
export function NoTickets({ place }: { place: TicketsPlace }) {
  const { t } = useTrackerWords('')
  return (
    <aside className="plan-card plan-side" data-plan-tickets-none="">
      <p>{t('specs.plan.tickets.connect')} <ShellLink href={projectSettingsPath(place.orgSlug, place.projectKey, 'tickets')}>{t('specs.plan.tickets.connectLink')}</ShellLink></p>
    </aside>
  )
}

export interface TicketsChoice {
  target: PlanTicketTarget | null
  types: PlanTicketTypes | null
  pick(trackerId: string): void
  change(types: PlanTicketTypes): void
}

/** Which project and which types the person chose; what they did not choose follows what the server says. */
export function useTicketsChoice(tickets: PlanTickets | null): TicketsChoice {
  const [trackerId, setTrackerId] = useState<string | null>(null)
  const [mine, setMine] = useState<{ trackerId: string; types: PlanTicketTypes } | null>(null)
  const targets = tickets?.targets ?? []
  const target = targets.find(one => one.trackerId === trackerId) ?? firstTarget(targets)
  return {
    target,
    types: target && (mine?.trackerId === target.trackerId ? mine.types : target.chosen),
    pick: setTrackerId,
    change: (types) => {
      if (target) setMine({ trackerId: target.trackerId, types })
    },
  }
}

/** What the project there wants of the tickets that these types make; `asks`: the person can make them now. */
export function usePlanTicketFields(client: SpecsClient, orgId: string, specId: string, { target, types }: Pick<TicketsChoice, 'target' | 'types'>, asks: boolean): FieldsForm {
  const chosen = asks && target && types ? TICKET_LEVELS.flatMap(level => (types[level] === null ? [] : [[level, types[level]] as const])) : []
  const at = target && chosen.length > 0 ? [target.trackerId, ...chosen.flat()].join(' ') : null
  return useTicketFields(at, target?.trackerId ?? '', () =>
    client.call('specs.workItems.planTicketFields', { params: { orgId, specId }, query: { trackerId: target!.trackerId, ...Object.fromEntries(chosen) } }))
}

/** Asks for the tickets of a spec; one request at a time. */
export function useMakeTickets(client: SpecsClient, orgId: string, specId: string, locale: string, onAnswer: (tickets: PlanTickets) => void) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const running = useRef(false)
  async function make(target: PlanTicketTarget, types: PlanTicketTypes, fields?: TicketFieldValues): Promise<void> {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      onAnswer(await client.call('specs.workItems.makePlanTickets', { params: { orgId, specId }, body: { trackerId: target.trackerId, types, ...(fields && { fields }) } }))
    } catch (error) {
      setProblem(askProblem(error, locale, target.kind))
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return { busy, problem, make, clear: () => setProblem(null) }
}
