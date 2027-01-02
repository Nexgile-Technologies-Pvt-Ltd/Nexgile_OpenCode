/**
 * `areas/<area>/cost/bill`: what the calls of models cost by the account that pays for them, for whoever has the bill of its maker in the other hand. Each
 * account has the days and the kinds of tokens of its bill, and the page says what the two can count differently (docs/agents/usage.md).
 */
import type { ReactNode } from 'react'
import { dollarsIn } from '../../agents/words.ts'
import { addressOf, type Answer } from '../../api/client.ts'
import { Section } from '../../inbox/pages/parts.tsx'
import { whereOf } from '../../models/where.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { ButtonLink } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { separatorFor } from '../../ui/spreadsheet.ts'
import { dayIn } from '../../ui/time.ts'
import { monthIn } from '../report.ts'

/** A bill is written down later than here, so nobody waits for the last call. */
const EVERY_MS = 60_000
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/

type Bill = Answer<'costs.by_account'>
type Account = Bill['accounts'][number]
type Sums = Account['total']
/** In the order of most bills. The first one always stands there, and the others when there are any. */
const KINDS = ['calls', 'tokensIn', 'tokensFromCache', 'tokensIntoCache', 'tokensOut', 'searches', 'pictures'] as const

export function BillPage({ area }: { area: AreaOfMe }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  usePlace()
  const asked = address.query().get('month') ?? ''
  const month = MONTH.test(asked) ? asked : undefined
  const known = useAnswer('costs.by_account', { params: { area: area.id }, query: { month } }, { every: EVERY_MS })
  const { data } = known
  const months = data && (data.months.includes(data.month) ? data.months : [data.month, ...data.months])
  return (
    <Page
      title={t('agents.cost.bill')}
      known={known}
      above={
        <p className="mb-3">
          <Link to={areaPath(area.id, 'cost')} className="text-label text-link underline underline-offset-2 hover:no-underline">
            {t('agents.cost')}
          </Link>
        </p>
      }
    >
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('agents.cost.bill.what')}</p>
      <KnownPart known={known}>
        {data && months && (
          <div className="max-w-5xl space-y-6">
            <div className="flex flex-wrap items-end gap-3">
              <label>
                <span className="mb-1 block text-label font-medium">{t('agents.cost.bill.month')}</span>
                <select className={FIELD} value={data.month} onChange={(event) => address.go(`${areaPath(area.id, 'cost', 'bill')}?month=${event.target.value}`)}>
                  {months.map((one) => (
                    <option key={one} value={one}>
                      {monthIn(language, one)}
                    </option>
                  ))}
                </select>
              </label>
              {data.accounts.length > 0 && (
                <ButtonLink href={address.base + addressOf('costs.by_account', { area: area.id }, { month: data.month, format: 'csv', language, separator: separatorFor(language) })} download>
                  {t('usage.save.csv')}
                </ButtonLink>
              )}
            </div>
            {data.accounts.length === 0 && <Notice>{t('agents.cost.bill.none')}</Notice>}
            {data.accounts.map((account) => (
              <AccountCard key={`${account.connection} ${account.kind}`} account={account} />
            ))}
            <Why bill={data} />
          </div>
        )}
      </KnownPart>
    </Page>
  )
}

function AccountCard({ account }: { account: Account }) {
  const texts = useTexts()
  const { t, language } = texts
  const { connection, kind, at, total, models, days } = account
  return (
    <Section title={visible(connection)}>
      <div className="rounded-lg border bg-paper" data-account={connection}>
        <div className="border-b border-subtle px-4 py-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <p className="min-w-0 text-secondary wrap-anywhere">{at === null ? t('agents.cost.bill.gone') : whereOf(texts, { kind, at })}</p>
            <p className="font-medium tabular-nums">{dollarsIn(language, total.costUsd)}</p>
          </div>
          <Kinds of={total} />
          <Notes account={account} />
        </div>
        {models.length > 1 && (
          <ul className="divide-y divide-subtle">
            {models.map(({ model, ...sums }) => (
              <li key={model} className="px-4 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <p className="min-w-0 wrap-anywhere">{visible(model)}</p>
                  <p className="tabular-nums">{dollarsIn(language, sums.costUsd)}</p>
                </div>
                <Kinds of={sums} />
                {sums.callsWithoutPrice > 0 && <p className="mt-1 text-label font-medium text-destructive">{t('agents.cost.noPrice.row', { count: sums.callsWithoutPrice })}</p>}
              </li>
            ))}
          </ul>
        )}
        {models.length === 1 && <p className="border-b border-subtle px-4 py-3 wrap-anywhere">{visible(models[0]!.model)}</p>}
        <details className="px-4 py-3">
          <summary className="cursor-pointer text-label font-medium">{t('agents.cost.byDay')}</summary>
          <ul className="mt-2 divide-y divide-subtle">
            {days.map(({ day, ...sums }) => (
              <li key={day} className="py-2">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <p>{dayIn(language, day)}</p>
                  <p className="tabular-nums">{dollarsIn(language, sums.costUsd)}</p>
                </div>
                <Kinds of={sums} />
              </li>
            ))}
          </ul>
        </details>
      </div>
    </Section>
  )
}

/** Each kind has a line of its own on a bill, because each has its own price. */
function Kinds({ of }: { of: Sums }) {
  const { t, language } = useTexts()
  const number = new Intl.NumberFormat(language === 'en' ? 'en-GB' : 'de-DE')
  return (
    <dl className="mt-1 flex flex-wrap gap-x-6 gap-y-1 text-label">
      {KINDS.filter((kind, index) => index === 0 || of[kind] > 0).map((kind) => (
        <div key={kind} className="flex gap-1.5">
          <dt className="text-secondary">{t(`agents.cost.bill.${kind}`)}</dt>
          <dd className="tabular-nums">{number.format(of[kind])}</dd>
        </div>
      ))}
    </dl>
  )
}

function Notes({ account: { total, at, timeZone, isOver, isShared } }: { account: Account }) {
  const { t } = useTexts()
  const { callsWithoutPrice, callsEstimated, callsWithoutAnswer } = total
  const notes: Array<[string, ReactNode]> = [
    ['zone', t(timeZone === 'UTC' ? 'agents.cost.bill.zone.utc' : 'agents.cost.bill.zone.california')],
    ['runs', !isOver && t('agents.cost.bill.runs')],
    ['shared', at !== null && isShared && t('agents.cost.bill.shared')],
    ['estimated', callsEstimated > 0 && t('agents.cost.bill.estimated', { count: callsEstimated })],
    ['unsure', callsWithoutAnswer > 0 && t('agents.cost.bill.unsure', { count: callsWithoutAnswer })],
  ]
  return (
    <div className="mt-2 max-w-4xl space-y-1 text-label text-secondary">
      {callsWithoutPrice > 0 && <p className="font-medium text-destructive">{t('agents.cost.bill.noPrice', { count: callsWithoutPrice })}</p>}
      {notes.map(([name, text]) => text !== false && <p key={name}>{text}</p>)}
    </div>
  )
}

/** What nobody can see here, and what is on the bill all the same. */
function Why({ bill: { countedFrom, month } }: { bill: Bill }) {
  const { t, language } = useTexts()
  const isPart = countedFrom !== null && countedFrom > `${month}-01`
  return (
    <Section title={t('agents.cost.bill.why')}>
      <ul className="max-w-4xl list-disc space-y-1 ps-5 text-label text-secondary">
        {isPart && <li>{t('agents.cost.bill.why.since', { day: dayIn(language, countedFrom) })}</li>}
        {(['prices', 'others', 'late', 'here'] as const).map((why) => (
          <li key={why}>{t(`agents.cost.bill.why.${why}`)}</li>
        ))}
      </ul>
    </Section>
  )
}
