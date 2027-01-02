/**
 * What a unit may decide itself (ORG-3, docs/agents/units.md#rules-from-above): a row for each rule, with what comes from above and what holds
 * here. Whoever writes rules of this place changes them on their row. For the whole organisation there is one column, because nothing is above it.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioUnitRules } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import type { StudioClient } from '../home-store'
import { CARD, SECTION_TITLE } from '../layout'
import { SaidHere } from '../changes/parts'
import { placeName, useSeenRules } from './Frame'
import { RuleDialog } from './RuleDialogs'
import { FIELDS, rowOf, type RuleRow, type Said } from './rules-words'

const HEAD = 'px-3 py-2 text-start text-label-sm font-medium text-secondary'
const CELL = 'min-w-0 py-2.5 align-top wrap-anywhere max-md:py-0 md:px-3'

function Words({ said: { text, names, lines } }: { said: Said }) {
  return (
    <>
      <span>{text}</span>
      {names && <span dir="auto" className="block text-label-sm text-secondary">{names}</span>}
      {lines && lines.length > 0 && <ul role="list" className="mt-0.5 flex flex-col gap-0.5 text-label-sm text-secondary">{lines.map((line) => <li key={line}>{line}</li>)}</ul>}
    </>
  )
}

export interface RulesCardProps {
  client: StudioClient
  orgId: string
  orgName: string
  rules: StudioUnitRules
  /** Whether the unit stands at the top, so that nothing but the whole organisation is above it. */
  isAtTop: boolean
  onChanged(next: StudioUnitRules): void
  onRefused(): void
}

export function RulesCard({ client, orgId, orgName, rules, isAtTop, onChanged, onRefused }: RulesCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const [open, setOpen] = useState<RuleRow | null>(null)
  const [said, setSaid] = useState<RuleRow | null>(null)
  const seen = useSeenRules(rules, open !== null)
  const { unit, writes, sets, runtimes } = rules
  const name = placeName(rules, orgName)
  // what the content checks do in the whole organisation is not written here
  const fields = unit ? FIELDS : FIELDS.filter((field) => field !== 'content' && field !== 'approverOfUnit')
  const mayWrite = (field: RuleRow): boolean => writes !== null && (!writes.budgetOnly || field === 'monthUsd')
  const isWriting = fields.some(mayWrite)
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-unit-rules={unit?.id ?? 'company'} data-writes={writes?.layer}>
      <h2 id={`${id}-title`} className={SECTION_TITLE}>{t(unit ? 'studio.unit.rules.title' : 'studio.unit.rules.companyTitle', { name })}</h2>
      {!unit && <p className="text-label-sm text-secondary">{t('studio.unit.rules.companyText')}</p>}
      <table role="table" aria-labelledby={`${id}-title`} className="w-full min-w-0 table-fixed text-label max-md:block">
        <thead role="rowgroup" className="max-md:sr-only">
          <tr role="row">
            <th role="columnheader" scope="col" className={`${HEAD} w-[26%]`}><span className="sr-only">{t('studio.unit.rules.what')}</span></th>
            {unit && <th role="columnheader" scope="col" className={HEAD}>{t(isAtTop && writes?.layer !== 'own' ? 'studio.unit.rules.company' : 'studio.unit.rules.above')}</th>}
            <th role="columnheader" scope="col" className={HEAD}>{unit ? t('studio.unit.rules.here', { name }) : t('studio.unit.rules.company')}</th>
            {isWriting && <th role="columnheader" scope="col" className={`${HEAD} w-28`}><span className="sr-only">{t('studio.unit.rules.change')}</span></th>}
          </tr>
        </thead>
        <tbody role="rowgroup" className="max-md:block">
          {fields.map((field) => {
            const row = rowOf(t, field, rules, orgName)
            const what = t(`studio.unit.rule.name.${field}`)
            return (
              <tr key={field} role="row" className="border-t border-border max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-3 max-md:gap-y-1.5 max-md:py-3" data-unit-rule={field} data-same={row.isSame || undefined}>
                <th role="rowheader" scope="row" className={`${CELL} text-start font-medium`}>{what}</th>
                {unit && (
                  <td role="cell" className={`${CELL} max-md:col-span-2 max-md:row-start-2`} data-rule-above="">
                    <span aria-hidden="true" className="text-label-sm text-secondary md:hidden">{t(isAtTop && writes?.layer !== 'own' ? 'studio.unit.rules.company' : 'studio.unit.rules.above')}: </span><Words said={row.above} />
                  </td>
                )}
                <td role="cell" className={`${CELL} max-md:col-span-2`} data-rule-here="">
                  {unit && <span aria-hidden="true" className="text-label-sm text-secondary md:hidden">{t('studio.unit.rules.here', { name })}: </span>}
                  {unit && row.isSame ? <span className="text-secondary">{t('studio.unit.rules.same')}</span> : <Words said={row.here} />}
                </td>
                {isWriting && (
                  <td role="cell" className={`${CELL} text-end max-md:col-start-2 max-md:row-start-1`}>
                    {mayWrite(field) && <SecondaryButton onClick={() => { setSaid(null); setOpen(field) }} aria-label={t('studio.unit.rules.changeOf', { what })} className="h-8 px-3 text-label-sm whitespace-nowrap max-md:h-11" data-rule-change={field}>{t('studio.unit.rules.change')}</SecondaryButton>}
                  </td>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
      <SaidHere isResult>{said && <p className="text-label-sm" data-rule-said={said}>{t('studio.unit.rules.saved', { what: t(`studio.unit.rule.name.${said}`) })}</p>}</SaidHere>
      <div className="flex min-w-0 flex-col gap-1 text-label-sm text-secondary wrap-anywhere">
        {unit && <p>{t('studio.unit.never')}</p>}
        {sets.filter(({ at }) => at !== null).map(({ layer, by, at, reason }) => (
          <p key={layer} data-rule-by={layer}>{t(unit ? `studio.unit.rules.by.${layer}` : 'studio.unit.rules.by.company', { name, who: by?.name || t('studio.changes.maker.nobody'), date: formatDate(at!) })}{reason && ` ${t('studio.unit.rules.why', { why: written(reason) })}`}</p>
        ))}
        {runtimes.take < runtimes.all && <p data-rule-runtimes={`${runtimes.take} of ${runtimes.all}`}>{t('studio.unit.rules.runtimes', { count: runtimes.all, number: formatNumber(runtimes.all), take: formatNumber(runtimes.take) })}</p>}
      </div>
      {open && (
        <RuleDialog
          field={open} client={client} orgId={orgId} orgName={orgName} {...seen} onClose={() => setOpen(null)} onRefused={onRefused}
          onDone={(next) => { setOpen(null); setSaid(open); onChanged(next) }}
        />
      )}
    </section>
  )
}
