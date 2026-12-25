/**
 * A person makes the ticket of a work item in the tracker (JSY-2.2, docs/specs/jira.md): the project there where there are several,
 * the type of the ticket, and one button. It stands among the item's links and only where a ticket can be made: the item
 * has none, and its project sends changes to its tickets. The server decides, and says why when it does not (`ticketMakeProblem`).
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, trackerName, type WorkItem, type WorkItemTicketTargets } from '@nexgile/platform-client'
import { RequestError } from '../../notifications/RequestError'
import { SecondaryButton } from '../../pages/page-parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { SpecsProblem } from '../specs-errors'
import { ticketMakeProblem } from './ticket'

export function MakeTicket({ orgId, itemKey, client, onMade }: { orgId: string; itemKey: string; client: SpecsClient; onMade(item: WorkItem): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [targets, setTargets] = useState<WorkItemTicketTargets['targets']>([])
  const [trackerId, setTrackerId] = useState<string | null>(null)
  const [typeId, setTypeId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const running = useRef(false)

  const read = useCallback(async () => {
    try {
      setTargets((await client.call('specs.workItems.ticketTargets', { params: { orgId, key: itemKey } })).targets)
    } catch {
      // the rest of the page needs no ticket: nothing is offered then
      setTargets([])
    }
  }, [client, itemKey, orgId])
  useEffect(() => void read(), [read])

  const target = targets.find((x) => x.trackerId === trackerId) ?? targets[0]
  if (!target || target.types.length === 0) return null
  const type = target.types.find((x) => x.id === typeId) ?? target.types.find((x) => x.suggested) ?? target.types[0]!

  async function make() {
    if (running.current || !target) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      onMade(await client.call('specs.workItems.makeTicket', { params: { orgId, key: itemKey }, body: { trackerId: target.trackerId, typeId: type.id } }, { idempotencyKey: createIdempotencyKey() }))
    } catch (error) {
      setProblem(ticketMakeProblem(error, i18n.language || 'en', target.kind))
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
  return (
    <form
      className="flex min-w-0 flex-col gap-2"
      aria-label={t('specs.workItems.ticket.make.label', { tracker: trackerName(target.kind) })}
      data-item-make-ticket=""
      onSubmit={(event) => {
        event.preventDefault()
        void make()
      }}
    >
      <div className="flex min-w-0 flex-wrap items-end gap-2">
        {targets.length > 1 && select('project', t('specs.workItems.ticket.make.project'), target.trackerId, targets.map((x) => ({ id: x.trackerId, name: t('specs.workItems.ticket.make.projectName', { name: x.name, key: x.key }) })), (picked) => {
          setTrackerId(picked)
          setTypeId(null)
        })}
        {select('type', t('specs.workItems.ticket.make.type', { project: target.key }), type.id, target.types, setTypeId)}
        <SecondaryButton type="submit" disabled={busy} data-make-ticket="go">{busy ? t('specs.workItems.ticket.make.making', { tracker: trackerName(target.kind) }) : t('specs.workItems.ticket.make.go')}</SecondaryButton>
      </div>
      <p className="text-label-sm text-foreground/70">{t('specs.workItems.ticket.make.hint')}</p>
      {target.loses !== null && <p className="break-words text-label-sm" data-make-ticket="loses">{t('specs.workItems.ticket.make.loses', { name: target.loses || t('specs.workItems.formerMember'), tracker: trackerName(target.kind) })}</p>}
      {problem && <RequestError problem={problem} />}
    </form>
  )
}
