/** `areas/<area>/programs/guard/calls`: each question of a program with what came of it, and the sums of the days before. There is no text in it, because none is kept. */
import { type ReactNode, useId } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { ListField, ListForm } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { dayIn, momentIn } from '../../ui/time.ts'
import { type AskedCalls, type Call, CALL_KINDS, callsOf, callsQuery, countIn, DAYS, findWords, guardPath, msIn, programName, RESULTS, searchFor, TONES, type Use } from '../words.ts'
import { Back } from './Guard.tsx'
import { SumTable } from './Used.tsx'

export function GuardCalls({ area }: { area: AreaOfMe }) {
  const texts = useTexts()
  const { t } = texts
  const { address } = useConsole()
  const asked = callsOf(address.query())
  const params = { area: area.id }
  const known = useAnswer('guard.calls', { params, query: callsQuery(asked) })
  const { data: use } = useAnswer('guard.use', { params, query: { days: Number(asked.days) } })
  // whoever asked in the last month can be chosen, also on a day on which they did not
  const { data: month } = useAnswer('guard.use', { params, query: { days: 30 } })
  const { data: named } = useAnswer('guard.policies', { params })
  const { data } = known
  const go = (to: Partial<AskedCalls>, isSame = false): void => address.go(guardPath(area.id, 'calls') + searchFor(to), { replace: isSame })
  const isAsked = asked.by + asked.result + asked.kind + asked.policy + asked.only + asked.before !== ''
  const nothing = nothingOn(t, asked.before, t(isAsked ? 'guard.calls.nothing' : 'guard.calls.none'))
  const policies = [...new Set([...(named?.policies.map(({ name }) => name) ?? []), ...(asked.policy ? [asked.policy] : [])])]
  return (
    <Page title={t('guard.calls')} known={known} above={<Back to={guardPath(area.id)}>{t('guard.title')}</Back>}>
      <p className="-mt-2 mb-6 max-w-3xl text-secondary sm:-mt-5">{t('guard.calls.what', { count: use?.callDays ?? 30 })}</p>
      <div className="max-w-5xl space-y-8">
        <Sums asked={asked} use={use} go={(days) => go({ ...asked, days, before: '' }, true)} />
        <section aria-labelledby="guard-calls">
          <h2 id="guard-calls" className="mb-3 text-label-lg font-semibold">
            {t('guard.calls.each')}
          </h2>
          <ListForm
            values={{ by: asked.by, result: asked.result, kind: asked.kind, policy: asked.policy, only: asked.only }} from={asked.before} found={data ? { count: data.calls.length, hasMore: data.next !== null, nothing } : null} send={t('runs.list.find')}
            onSend={(to) => go({ ...to, days: asked.days })}
          >
            <Choice name="by" label={t('guard.column.program')} every={t('guard.calls.everyProgram')}>
              {asked.by && !month?.programs.some(({ by }) => by.id === asked.by) && <option value={asked.by}>{t('guard.program.unnamed', { id: visible(asked.by.slice(0, 8)) })}</option>}
              {month?.programs.filter(({ by }) => by.id !== '').map(({ by }) => (
                <option key={by.id} value={by.id}>
                  {programName(texts, by)}
                </option>
              ))}
            </Choice>
            <Choice name="result" label={t('guard.column.result')} every={t('guard.calls.everyResult')}>
              {RESULTS.map((one) => (
                <option key={one} value={one}>
                  {t(`guard.result.${one}`)}
                </option>
              ))}
            </Choice>
            <Choice name="kind" label={t('guard.column.kind')} every={t('guard.calls.everyKind')}>
              {CALL_KINDS.map((one) => (
                <option key={one} value={one}>
                  {t(`guard.kind.${one}`)}
                </option>
              ))}
            </Choice>
            <Choice name="policy" label={t('guard.column.policy')} every={t('guard.calls.everyPolicy')}>
              {policies.map((one) => (
                <option key={one} value={one}>
                  {visible(one)}
                </option>
              ))}
            </Choice>
            <label className="flex min-h-9 items-center gap-2 text-label pointer-coarse:min-h-11">
              <input type="checkbox" name="only" value="found" defaultChecked={asked.only !== ''} className="size-4 shrink-0" />
              {t('guard.calls.onlyFound')}
            </label>
          </ListForm>
          {data && (data.calls.length === 0 ? <Notice>{nothing}</Notice> : <Calls calls={data.calls} timeZone={use?.timeZone} />)}
          <ListPages
            label={t('guard.calls.pages')}
            back={asked.before ? { text: t('agents.releases.newest'), go: () => go({ ...asked, before: '' }) } : null}
            on={data?.next ? { text: t('agents.releases.older'), go: () => go({ ...asked, before: data.next! }) } : null}
          />
          {data && data.calls.length > 0 && <AreaClock timeZone={use?.timeZone} />}
        </section>
      </div>
    </Page>
  )
}

const Choice = ({ name, label, every, children }: { name: string; label: string; every: string; children: ReactNode }) => (
  <ListField label={label} className="min-w-0 basis-40">
    <select name={name} className={FIELD}>
      <option value="">{every}</option>
      {children}
    </select>
  </ListField>
)

function Sums({ asked, use, go }: { asked: AskedCalls; use: Use | undefined; go(days: AskedCalls['days']): void }) {
  const texts = useTexts()
  const { t, language } = texts
  const id = useId()
  const total = use?.total
  return (
    <section aria-labelledby={id} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={id} className="text-label-lg font-semibold">
          {t('guard.sums')}
        </h2>
        <Segments label={t('guard.sums.days')} field="days" chosen={asked.days} options={DAYS.map((days) => ({ id: days, name: t(days === '1' ? 'guard.sums.today' : 'guard.sums.last', { count: Number(days) }) }))} onChoose={go} />
      </div>
      {total && (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {(
              [
                ['calls', countIn(language, total.calls)], ['found', countIn(language, total.found)], ['time', total.middleMs === null ? t('guard.time.none') : msIn(language, total.middleMs)],
                ['cost', new Intl.NumberFormat(language, { style: 'currency', currency: 'USD', maximumFractionDigits: 4 }).format(Number(total.costUsd))],
              ] as const
            ).map(([one, value]) => (
              <div key={one} data-sum={one} className="rounded-lg border bg-paper px-4 py-3">
                <dt className="text-label text-secondary">{t(`guard.column.${one}`)}</dt>
                <dd className="text-title">{value}</dd>
              </div>
            ))}
          </dl>
          {total.calls > 0 && (
            <p className="flex flex-wrap items-baseline gap-x-4 gap-y-2 text-label">
              {RESULTS.map((one) => (
                <span key={one} className="inline-flex items-baseline gap-2">
                  <Pill tone={TONES[one]}>{t(`guard.result.${one}`)}</Pill> {countIn(language, total.results[one])}
                </span>
              ))}
            </p>
          )}
          {use.programs.length > 0 && <SumTable label={t('guard.sums.programs')} rows={use.programs.map((one) => ({ ...one, id: one.by.id, name: programName(texts, one.by) }))} />}
          {use.found.length > 0 && (
            <Table label={t('guard.sums.found')} look="few" columns={(['what', 'then', 'severity', 'calls', 'times'] as const).map((one) => ({ id: one, name: t(`guard.column.${one}`) }))}>
              {use.found.map((one, index) => (
                <Row key={index}>
                  <RowName>{findWords(texts, one)}</RowName>
                  <Cell of="then">{ruleWords(t, one.rule)}</Cell>
                  <Cell of="severity">{severityWords(t, one.severity)}</Cell>
                  <Cell of="calls">{countIn(language, one.calls)}</Cell>
                  <Cell of="times">{countIn(language, one.times)}</Cell>
                </Row>
              ))}
            </Table>
          )}
          {use.byDay.length > 1 && (
            <details className="rounded-lg border bg-paper">
              <summary className="min-h-9 cursor-pointer px-4 py-2 text-label font-medium pointer-coarse:min-h-11">{t('guard.sums.byDay')}</summary>
              <SumTable isInCard label={t('guard.sums.byDay')} first={t('guard.column.day')} rows={use.byDay.map((one) => ({ ...one, id: one.day, name: dayIn(language, one.day) }))} />
            </details>
          )}
        </>
      )}
    </section>
  )
}

type T = ReturnType<typeof useTexts>['t']
const RULE_WORDS = { note: 'content.rule.note', hide: 'content.rule.hide', ask: 'content.rule.ask', refuse: 'content.rule.refuse' } as const
const ruleWords = (t: T, rule: string): string => (Object.hasOwn(RULE_WORDS, rule) ? t(RULE_WORDS[rule as keyof typeof RULE_WORDS]) : visible(rule))
const SEVERITIES = { low: 'severity.low', medium: 'severity.medium', high: 'severity.high', critical: 'severity.critical' } as const
const severityWords = (t: T, severity: string): string => (Object.hasOwn(SEVERITIES, severity) ? t(SEVERITIES[severity as keyof typeof SEVERITIES]) : visible(severity))

function Calls({ calls, timeZone }: { calls: readonly Call[]; timeZone: string | undefined }) {
  const texts = useTexts()
  const { t, language } = texts
  return (
    <Table label={t('guard.calls.each')} look="many" columns={(['when', 'program', 'kind', 'result', 'what', 'policies', 'took'] as const).map((one) => ({ id: one, name: t(`guard.column.${one}`) }))}>
      {calls.map((one) => (
        <Row key={one.id} data-call={one.id}>
          <RowName>{momentIn(language, Date.parse(one.at), timeZone)}</RowName>
          <Cell of="program">{programName(texts, one.by)}</Cell>
          <Cell of="kind" className="wrap-normal">
            {t(`guard.kind.${one.kind}`)}
            <span className="block text-secondary">{t('guard.calls.chars', { count: one.chars })}</span>
          </Cell>
          <Cell of="result">
            <Pill tone={TONES[one.result]}>{t(`guard.result.${one.result}`)}</Pill>
            {one.yesBy !== null && <span className="mt-1 block text-secondary">{t('guard.calls.yesBy', { by: visible(one.yesBy) })}</span>}
          </Cell>
          <Cell of="what">
            {one.found.length > 0 && (
              <ul className="min-w-32 space-y-0.5">
                {one.found.map((find, index) => (
                  <li key={index}>{t('guard.calls.find', { what: findWords(texts, find), times: countIn(language, find.count) })}</li>
                ))}
              </ul>
            )}
            {one.gaps.length > 0 && <p className="text-secondary">{t('guard.calls.gaps', { gaps: one.gaps.map(visible).join(', ') })}</p>}
          </Cell>
          <Cell of="policies">{one.policies.map(visible).join(', ')}</Cell>
          <Cell of="took" className="whitespace-nowrap">{msIn(language, one.tookMs)}</Cell>
        </Row>
      ))}
    </Table>
  )
}
