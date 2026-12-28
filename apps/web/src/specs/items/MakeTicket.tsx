/**
 * A person makes the ticket of a work item in the tracker (JSY-2.2, docs/specs/jira.md): the project there where there are several,
 * the type of the ticket, and one button. It stands among the item's links and only where a ticket can be made: the item
 * has none, and its project sends changes to its tickets. The server decides, and says why when it does not (`ticketMakeProblem`).
 *
 * Whoever presses the button is asked first for the fields that the project there wants (`TicketFieldsForm`); where it wants
 * none, the ticket is made at once. The tracker is read then and not before: most people who read an item make no ticket.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, trackerName, type WorkItem, type WorkItemTicketTargets } from '@nexgile/platform-client'
import { RequestError } from '../../notifications/RequestError'
import { SecondaryButton } from '../../pages/page-parts'
import { detailString } from '../../shell/errors'
import { SPECS_FIELD } from '../components/SpecsScreen'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { SpecsProblem } from '../specs-errors'
import { TicketFieldsForm } from '../trackers/TicketFieldsForm'
import { useTicketFields } from '../trackers/use-ticket-fields'
import { ticketMakeProblem } from './ticket'

/** Where a ticket of the item can be made; none while that is read, and where it cannot. `on`: whether to ask at all. */
export function useTicketTargets({ orgId, itemKey, client, on = true }: { orgId: string; itemKey: string; client: SpecsClient; on?: boolean }): WorkItemTicketTargets['targets'] {
  const [targets, setTargets] = useState<WorkItemTicketTargets['targets']>([])
  const read = useCallback(async () => {
    try {
      setTargets(on ? (await client.call('specs.workItems.ticketTargets', { params: { orgId, key: itemKey } })).targets : [])
    } catch {
      // the rest of the page needs no ticket: nothing is offered then
      setTargets([])
    }
  }, [client, itemKey, on, orgId])
  useEffect(() => void read(), [read])
  return targets
}

interface MakeTicketProps {
  orgId: string
  itemKey: string
  client: SpecsClient
  onMade(item: WorkItem): void
}

export function MakeTicket(props: MakeTicketProps) {
  return <TicketForm {...props} targets={useTicketTargets(props)} />
}

export function TicketForm({ orgId, itemKey, client, onMade, targets }: MakeTicketProps & { targets: WorkItemTicketTargets['targets'] }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [trackerId, setTrackerId] = useState<string | null>(null)
  const [typeId, setTypeId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const running = useRef(false)
  /** For which project and type the person pressed the button; the fields are read from then on. */
  const [pressed, setPressed] = useState<string | null>(null)

  const target = targets.find((x) => x.trackerId === trackerId) ?? targets[0]
  const type = target?.types.find((x) => x.id === typeId) ?? target?.types.find((x) => x.suggested) ?? target?.types[0]
  const at = target && type ? `${target.trackerId} ${type.id}` : null
  const fields = useTicketFields(pressed === null ? null : at, target?.trackerId ?? '', () =>
    client.call('specs.workItems.ticketFields', { params: { orgId, key: itemKey }, query: { trackerId: target!.trackerId, typeId: type!.id } }))
  const asks = fields.fields.length > 0
  const box = useRef<HTMLFormElement>(null)
  // the project there wants something: whoever pressed the button is taken to it. Else the ticket is made as asked
  useEffect(() => {
    if (fields.state !== 'there' || pressed !== at) return
    if (asks) box.current?.querySelector<HTMLElement>('[data-ticket-fields] :is(input, select, summary)')?.focus()
    else void make()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each answer
  }, [fields.state, at])
  if (!target || !type) return null

  async function make() {
    if (running.current || !target || !type) return
    const said = fields.check()
    if (!said) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      onMade(await client.call('specs.workItems.makeTicket', { params: { orgId, key: itemKey }, body: { trackerId: target.trackerId, typeId: type.id, ...said } }, { idempotencyKey: createIdempotencyKey() }))
    } catch (error) {
      setProblem(ticketMakeProblem(error, i18n.language || 'en', target.kind))
      if (detailString(error, 'reason') !== 'refused') return
      // a rule there can want a field that only the refusal names: it is among the fields from now on
      setPressed('refused')
      fields.again()
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  const select = (name: string, label: string, value: string, options: ReadonlyArray<{ id: string; name: string }>, pick: (id: string) => void) => (
    <span className="flex min-w-0 max-w-full flex-col gap-1">
      <label htmlFor={`${id}-${name}`} className="text-label-sm font-medium text-foreground/70">{label}</label>
      <select id={`${id}-${name}`} value={value} disabled={busy} onChange={(event) => pick(event.target.value)} className={`${SPECS_FIELD} h-8 !w-56 max-w-full`} data-make-ticket={name}>
        {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
    </span>
  )
  const go = <SecondaryButton type="submit" disabled={busy || fields.state === 'reading'} data-make-ticket="go">{busy ? t('specs.workItems.ticket.make.making', { tracker: trackerName(target.kind) }) : t('specs.workItems.ticket.make.go')}</SecondaryButton>
  return (
    <form
      ref={box}
      className="flex min-w-0 flex-col gap-2"
      aria-label={t('specs.workItems.ticket.make.label', { tracker: trackerName(target.kind) })}
      data-item-make-ticket=""
      onSubmit={(event) => {
        event.preventDefault()
        if (fields.state === 'none') setPressed(at)
        else void make()
      }}
    >
      <div className="flex min-w-0 flex-wrap items-end gap-2">
        {targets.length > 1 && select('project', t('specs.workItems.ticket.make.project'), target.trackerId, targets.map((x) => ({ id: x.trackerId, name: t('specs.workItems.ticket.make.projectName', { name: x.name, key: x.key }) })), (picked) => {
          setTrackerId(picked)
          setTypeId(null)
        })}
        {select('type', t('specs.workItems.ticket.make.type', { project: target.key }), type.id, target.types, setTypeId)}
        {!asks && go}
      </div>
      {fields.state !== 'none' && <TicketFieldsForm kind={target.kind} form={fields} types={[type]} disabled={busy} />}
      {asks && <div>{go}</div>}
      <p className="text-label-sm text-foreground/70">{t('specs.workItems.ticket.make.hint')}</p>
      {target.loses !== null && <p className="break-words text-label-sm" data-make-ticket="loses">{t('specs.workItems.ticket.make.loses', { name: target.loses || t('specs.workItems.formerMember'), tracker: trackerName(target.kind) })}</p>}
      {problem && <RequestError problem={problem} />}
    </form>
  )
}
