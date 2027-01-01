/** `problems/rules`: what the rules for texts have found in this area, one line for each rule, with how bad it is, how often, and the way to its runs (GRD-4, docs/agents/checks-by-a-model.md). No word of a text. */
import { useId } from 'react'
import { inWords } from '../../i18n/in-words.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { useTimes } from '../../runs/pages/useTimes.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { SeverityMark } from '../../ui/SeverityMark.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { keyOfRule, nameOfRule } from '../names.ts'
import { type FoundByRule, FOLLOWED, fromSeverity, KINDS, LEAST, leastOf } from '../words.ts'
import { SetMarks } from './parts.tsx'

const DAYS = ['1', '7', '30', '90', '365'] as const
const ORDERS = ['worst', 'newest', 'most'] as const

export function FoundByRules({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const query = address.query()
  const least = leastOf(query.get('from'))
  const days = DAYS.find((one) => one === query.get('days')) ?? '30'
  const order = ORDERS.find((one) => one === query.get('order')) ?? 'worst'
  const known = useAnswer('rule_finds.list', { params: { area: area.id }, query: { days: Number(days), order, ...(least && { severity: fromSeverity(least) }) } }, { every: 30_000 })
  const go = (next: { from?: string; days?: string; order?: string }): void => {
    const all = { from: least ?? '', days: days === '30' ? '' : days, order: order === 'worst' ? '' : order, ...next }
    const words = new URLSearchParams(Object.entries(all).filter(([, value]) => value !== '')).toString()
    address.go(areaPath(area.id, 'problems', 'rules') + (words && `?${words}`))
  }
  const finds = known.data?.finds ?? []
  return (
    <Page
      title={t('rules.found')}
      above={
        <p className="mb-2 text-label">
          <Link to={areaPath(area.id, 'problems')} className="underline underline-offset-2">
            {t('problems.title')}
          </Link>
        </p>
      }
    >
      <p className="mb-4 max-w-3xl text-secondary">{t('rules.found.about')}</p>
      <div className="mb-4 flex flex-wrap items-end gap-x-4 gap-y-2 text-label">
        <Choice name="from" label={t('rules.severity')} value={least ?? ''} options={[['', t('rules.severity.any')], ...LEAST.map((one) => [one, t(`rules.severity.${one}`)] as const)]} set={(from) => go({ from })} />
        <Choice name="days" label={t('rules.time')} value={days} options={DAYS.map((one) => [one, t(`rules.time.${one}`)] as const)} set={(next) => go({ days: next === '30' ? '' : next })} />
        <Choice name="order" label={t('rules.order')} value={order} options={ORDERS.map((one) => [one, t(`rules.order.${one}`)] as const)} set={(next) => go({ order: next === 'worst' ? '' : next })} />
      </div>
      <KnownPart known={known}>
        {finds.length === 0 ? (
          <Notice kind="good">{t(least ? 'rules.found.noneSoBad' : 'rules.found.none')}</Notice>
        ) : (
          <Table
            label={t('rules.found')}
            look="many"
            columns={[
              { id: 'rule', name: t('rules.column.rule') }, { id: 'severity', name: t('rules.severity') }, { id: 'follows', name: t('rules.column.follows') }, { id: 'times', name: t('rules.column.times'), className: 'text-end' }, { id: 'runs', name: t('rules.column.runs') },
              { id: 'last', name: t('rules.column.last') },
            ]}
          >
            {finds.map((one) => (
              <OneRule key={keyOfRule(one)} area={area.id} found={one} days={days} />
            ))}
          </Table>
        )}
        {known.data?.more && <p className="mt-2 text-label text-secondary">{t('access.more')}</p>}
      </KnownPart>
    </Page>
  )
}

function Choice({ name, label, value, options, set }: { name: string; label: string; value: string; options: ReadonlyArray<readonly [value: string, words: string]>; set(value: string): void }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1 block font-medium">
        {label}
      </label>
      <select id={id} name={name} value={value} onChange={(event) => set(event.target.value)} className={FIELD}>
        {options.map(([one, words]) => (
          <option key={one} value={one}>
            {words}
          </option>
        ))}
      </select>
    </div>
  )
}

/** The runs of these days, or of all days where the list of the runs cannot be asked for so many. */
const LAST: Partial<Record<(typeof DAYS)[number], string>> = { 1: '24h', 7: '7d', 30: '30d', 90: '90d' }

function OneRule({ area, found, days }: { area: string; found: FoundByRule; days: (typeof DAYS)[number] }) {
  const texts = useTexts()
  const { t, language } = texts
  const { what, question, severity, follows, times: count, runs, notLetIn, firstAt, lastAt, lastRun } = found
  const times = useTimes(firstAt, lastAt)
  const last = LAST[days]
  const query = new URLSearchParams({ ...(last !== undefined && { last }), rule: keyOfRule(found) }).toString()
  const inNumbers = (value: number): string => value.toLocaleString(language === 'en' ? 'en-GB' : 'de-DE')
  return (
    <Row data-found={keyOfRule(found)}>
      <RowName>
        <span className="font-medium break-words">{nameOfRule(texts, found)}</span>
        <span className="block text-secondary">{inWords(t, KINDS, what)}</span>
        <SetMarks sets={question?.sets ?? []} />
      </RowName>
      <Cell of="severity">
        <SeverityMark severity={severity} />
      </Cell>
      <Cell of="follows">{inWords(t, FOLLOWED, follows)}</Cell>
      <Cell of="times" className="text-end @max-4xl:text-start">
        {inNumbers(count)}
      </Cell>
      <Cell of="runs">
        {runs > 0 && (
          <Link to={`${areaPath(area, 'runs')}?${query}`} className="font-medium underline underline-offset-2">
            {t('rules.inRuns', { count: runs, number: inNumbers(runs) })}
          </Link>
        )}
        {notLetIn > 0 && <span className="block text-secondary">{t('rules.notLetIn', { count: notLetIn, number: inNumbers(notLetIn) })}</span>}
      </Cell>
      <Cell of="last">{lastRun === null ? times.moment(lastAt) : <Link to={areaPath(area, 'runs', lastRun)} className="underline underline-offset-2">{times.moment(lastAt)}</Link>}</Cell>
    </Row>
  )
}
