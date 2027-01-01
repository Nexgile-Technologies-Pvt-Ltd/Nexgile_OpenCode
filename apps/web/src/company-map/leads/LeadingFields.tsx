/**
 * Which system leads for a field of a thing (ONE-5): the CRM says Berlin, the ERP says Hamburg, and somebody decides whose value counts. Below the key rules of the thing stands each field with
 * the system that leads, in how many records they differ, and what an answer does then. Deciding is a change of the entry, which somebody else approves.
 */
import { useId, useState } from 'react'
import type { MapThingField, MapThingFields } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatDateTime, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { LoadingRows } from '../../shell/LoadingState'
import { CARD } from '../../studio/layout'
import type { MapEntry } from '../../studio/ontology/map-entry'
import { useMapText } from '../../studio/ontology/map-text'
import { LINK_ALONE, Problem } from '../../studio/ontology/parts'
import { DecideLeads } from './DecideLeads'
import { Differences } from './Differences'
import { nameIn, numberWords, shownFields, whenWords } from './leads-words'
import { type LeadingState, type LeadsClient, useLeading } from './use-leading'

export interface LeadingFieldsProps {
  entry: Pick<MapEntry, 'id' | 'revision' | 'content' | 'state'>
  client: LeadsClient
  orgId: string
  /** A decision about the entry is on its way. */
  busy: boolean
  /** The organisation lets whoever writes also approve. */
  mayApprove: boolean
  /** Saves the entry with this text, and approves it when the person wants that. False: it was not saved. */
  onDecide(content: Record<string, unknown>, approve: boolean): Promise<boolean>
}
export function LeadingFields({ entry, client, orgId, ...props }: LeadingFieldsProps) {
  return <LeadingCard entry={entry} orgId={orgId} state={useLeading(client, orgId, entry.id, entry.revision)} {...props} />
}

const HEAD = 'hidden @[44rem]:table-cell px-2.5 py-2 text-start font-medium text-secondary'
const CELL = 'block min-w-0 wrap-anywhere @[44rem]:table-cell @[44rem]:px-2.5 @[44rem]:py-2.5 @[44rem]:align-top'
const COLUMNS = ['field', 'leads', 'differs', 'when'] as const

/** Under what it is about: when it was counted, who is responsible, and why there are no new numbers. */
function About({ fields: { counts, counted, isCounting, why, responsible } }: { fields: MapThingFields }) {
  const t = useMapText()
  const isPart = counted !== null && counted.part !== null
  return (
    <div className="flex min-w-0 flex-col gap-1 text-label-sm text-secondary">
      <p role="status" className="wrap-anywhere" data-leading-state={isCounting ? 'counting' : counted ? 'counted' : 'none'}>
        {!counts ? t('companyMap.leading.draft') : [
          counted && (isPart ? t('companyMap.leading.countedPart', { time: formatDateTime(counted.at), number: formatNumber(counted.part!) }) : t('companyMap.leading.counted', { time: formatDateTime(counted.at), count: counted.things, number: formatNumber(counted.things) })),
          isCounting ? t(counted ? 'companyMap.leading.isCounting' : 'companyMap.leading.isCountingFirst') : why !== null ? t(`companyMap.leading.why.${why}`) : counted === null && t('companyMap.leading.notCounted'),
        ].filter(Boolean).join(' ')}
      </p>
      {responsible !== null && <p dir="auto" className="wrap-anywhere">{t('companyMap.leading.responsible', { name: written(responsible) })}</p>}
    </div>
  )
}

export function LeadingCard({ entry, orgId, state, busy, mayApprove, onDecide }: Omit<LeadingFieldsProps, 'client'> & { state: LeadingState }) {
  const t = useMapText()
  const id = useId()
  const [isAll, setIsAll] = useState(false)
  const [open, setOpen] = useState<{ what: 'decide' | 'list'; field: string } | null>(null)
  const { fields: view, error } = state
  // somebody who sees a thing with one system alone has nothing to decide
  if (view && (view.fields.length === 0 || view.systems.length < 2)) return null
  const shown = view ? shownFields(view.fields, isAll) : []
  const hidden = view ? view.fields.length - shown.length : 0
  const about = open && view?.fields.find((one) => one.field === open.field)
  /** On a narrow page each row is a card, and its cells say themselves what they are. */
  const label = (name: (typeof COLUMNS)[number]) => <span className="me-1.5 text-secondary @[44rem]:hidden">{t(`companyMap.leading.${name}`)}</span>
  const press = (what: 'decide' | 'list', field: MapThingField, words: string, isLoud = false) => {
    const said = { 'aria-label': t('companyMap.leading.about', { do: words, field: field.title }), onClick: () => setOpen({ what, field: field.field }), 'aria-haspopup': 'dialog' as const, [`data-leading-${what}`]: field.field }
    return isLoud ? <SecondaryButton {...said} disabled={busy}>{words}</SecondaryButton> : <button type="button" {...said} className={`${LINK_ALONE} -my-0.5 inline-flex min-h-6 items-center rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}>{words}</button>
  }
  return (
    <section className={CARD} aria-labelledby={`${id}-title`} aria-busy={view === null && error === null} data-leading-fields="">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h3 id={`${id}-title`} className="text-label font-semibold">{t('companyMap.leading.title')}</h3>
        {view?.may.count && <SecondaryButton onClick={() => void state.count()} disabled={state.isAsking || view.isCounting} data-leading-count="">{t(view.isCounting ? 'companyMap.leading.counting' : 'companyMap.leading.again')}</SecondaryButton>}
      </div>
      {view === null && error === null && <LoadingRows label={t('companyMap.leading.loading')} />}
      {view === null && error !== null && <Problem error={error} onRetry={() => void state.read()} reading={state.isReading} />}
      {view && (
        <>
          <div className="@container text-label-sm">
            <table role="table" className="block w-full @[44rem]:table">
              <thead role="rowgroup" className="hidden @[44rem]:table-header-group"><tr role="row">{COLUMNS.map((name) => <th key={name} role="columnheader" scope="col" className={HEAD}>{t(`companyMap.leading.${name}`)}</th>)}</tr></thead>
              <tbody role="rowgroup" className="flex flex-col divide-y divide-border @[44rem]:table-row-group">
                {shown.map((field) => {
                  const numbers = numberWords(t, field, view.systems)
                  const when = whenWords(t, field, view.systems)
                  const first = nameIn(view.systems, field.parts[0]!)
                  const isApart = (field.numbers?.differ ?? 0) + (field.numbers?.apart ?? 0) + (field.numbers?.spelling ?? 0) > 0
                  const mayDecide = view.may.decide && (field.state === 'open' || field.state === 'decided')
                  return (
                    <tr key={field.field} role="row" className="flex min-w-0 flex-col gap-1.5 py-3 @[44rem]:table-row @[44rem]:border-t @[44rem]:border-border" data-leading-field={field.field} data-leading-is={field.state}>
                      <th role="rowheader" scope="row" dir="auto" className={`${CELL} text-start font-semibold`}>{written(field.title)}</th>
                      <td role="cell" dir="auto" className={CELL} data-leading-leads="">
                        {label('leads')}
                        {field.state === 'open' ? <span className="text-destructive">{t('companyMap.leading.nobody')}</span> : field.state === 'decided' ? written(first) : t(field.state === 'only' ? 'companyMap.leading.only' : 'companyMap.leading.forYou', { system: written(first) })}
                        {field.waits !== undefined && <span className="mt-0.5 block text-secondary" data-leading-waits={field.waits ?? ''}>{field.waits === null ? t('companyMap.leading.waitsNobody') : t('companyMap.leading.waits', { system: written(nameIn(view.systems, field.waits)) })}</span>}
                      </td>
                      <td role="cell" className={`${CELL} tabular-nums ${numbers ? '' : 'hidden @[44rem]:table-cell'}`} data-leading-differs={field.numbers?.differ ?? ''}>
                        {numbers && <>{label('differs')}{numbers.first}{numbers.more.map((one) => <span key={one} dir="auto" className="block text-secondary">{written(one)}</span>)}</>}
                      </td>
                      <td role="cell" className={`${CELL} ${when === null ? 'hidden @[44rem]:table-cell' : ''}`}>
                        {when !== null && (
                          <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                            <span dir="auto" className="min-w-0">{label('when')}{written(when)}</span>
                            {mayDecide && press('decide', field, t(field.state === 'open' ? 'companyMap.leading.decide' : 'companyMap.leading.change'), field.state === 'open')}
                            {view.may.list && (isApart || field.numbers === null) && press('list', field, t('companyMap.leading.see'))}
                          </span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {hidden > 0 && <SecondaryButton className="self-start" onClick={() => setIsAll(true)} data-leading-more="">{t('companyMap.leading.more', { count: hidden, number: formatNumber(hidden) })}</SecondaryButton>}
          <About fields={view} />
          {state.refused !== null && <Problem error={state.refused} />}
          {error !== null && <Problem error={error} onRetry={() => void state.read()} reading={state.isReading} />}
        </>
      )}
      {about && view && open.what === 'decide' && (
        <DecideLeads
          key={about.field} place={`map.${orgId}.leads.${entry.id}.${about.field}`} field={about} systems={view.systems} content={entry.content} busy={busy} mayApprove={mayApprove} onClose={() => setOpen(null)}
          onDecide={(content, approve) => { setOpen(null); return onDecide(content, approve) }}
        />
      )}
      {about && view && open.what === 'list' && <Differences key={about.field} field={about} read={state.differences} onClose={() => setOpen(null)} />}
    </section>
  )
}
