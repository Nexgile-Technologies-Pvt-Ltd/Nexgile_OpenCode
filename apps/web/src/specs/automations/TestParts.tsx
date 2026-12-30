/**
 * AUTO-3: **Test** on the automation's page, for the project's Editors, Admins and Owners. The person picks one of the
 * automation's triggers (when it has several) and a real record of that trigger's type, read from the server: the
 * project's documents, work items, feedback items or knowledge files the trigger fires for, pushes of its
 * repository, or its test cases, ended test runs and bugs; words of the record's name narrow the list, and choosing
 * another trigger clears them (it may take another kind of record). **Run test** starts one run on that record as the
 * automation's run-as person, also while the automation is off; a schedule or once trigger needs no record.
 *
 * The run is marked Test, does not count toward the runs per day, and what it writes says "Test run". Once started, a
 * status says so with a link to the run, and the page's run history shows it. A record deleted meanwhile, or one the
 * trigger no longer fires for, is named and the list is read again.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, type Automation, type AutomationRun, type AutomationTestRecords } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { PrimaryButton } from '../../pages/page-parts'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_SECTION } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { automationRunPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { TEST_RECORD_TYPE_KEYS, TEST_RECORDS_EMPTY_KEYS, testProblem, testRecordDetail, triggersOf, triggerWords } from './model'

/** How long the search waits after the last key before it reads the records again. */
export const TEST_SEARCH_DEBOUNCE_MS = 250

type Records = { status: 'loading' } | { status: 'error'; problem: SpecsProblem } | ({ status: 'ready' } & AutomationTestRecords)

export interface AutomationTestProps {
  orgId: string
  orgSlug: string
  projectKey: string
  automation: Automation
  client: SpecsClient
  /** The project's repositories, to name a push trigger's. */
  repositoryName(id: string): string | null
  /** A Test run began (the page reads its history again). */
  onStarted(run: AutomationRun): void
  now: number
}

export function AutomationTest(p: AutomationTestProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const triggers = triggersOf(p.automation)
  const [triggerIndex, setTriggerIndex] = useState(0)
  const [q, setQ] = useState('')
  const [query, setQuery] = useState('')
  const [records, setRecords] = useState<Records>({ status: 'loading' })
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [started, setStarted] = useState<AutomationRun | null>(null)
  const startedRef = useRef<HTMLParagraphElement>(null)
  const index = triggerIndex < triggers.length ? triggerIndex : 0

  // the search reads again once the person stops typing
  useEffect(() => {
    const timer = setTimeout(() => setQuery(q.trim()), TEST_SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [q])

  const automationId = p.automation.id
  /** The newest search: what is found for the words before comes too late. */
  const round = useRef(0)
  const read = useCallback(async () => {
    const mine = ++round.current
    setRecords({ status: 'loading' })
    try {
      const answer = await p.client.call('specs.automations.testRecords', { params: { orgId: p.orgId, automationId }, query: { triggerIndex: index, ...(query ? { q: query } : {}) } })
      if (mine !== round.current) return
      setRecords({ status: 'ready', ...answer })
      // a pick that is no longer listed is dropped
      setPicked((current) => (current && answer.items.some((r) => r.id === current) ? current : null))
    } catch (error) {
      if (mine === round.current) setRecords({ status: 'error', problem: testProblem(error) })
    }
  }, [p.client, p.orgId, automationId, index, query])
  useEffect(() => {
    void read()
  }, [read])

  useEffect(() => {
    if (started) startedRef.current?.focus()
  }, [started])

  const type = records.status === 'ready' ? records.type : null
  const needsRecord = records.status !== 'ready' || records.type !== null
  const run = async () => {
    if (busyRef.current) return
    if (needsRecord && !picked) return
    busyRef.current = true
    setBusy(true)
    setProblem(null)
    setStarted(null)
    try {
      const answer = await p.client.call(
        'specs.automations.test',
        { params: { orgId: p.orgId, automationId }, body: { triggerIndex: index, recordId: needsRecord ? picked : null } },
        { idempotencyKey: createIdempotencyKey() },
      )
      setStarted(answer.run)
      p.onStarted(answer.run)
    } catch (error) {
      const found = testProblem(error)
      setProblem(found)
      if (found.recordGone) {
        setPicked(null)
        await read()
      }
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const recordWords = type ? t(TEST_RECORD_TYPE_KEYS[type]) : ''
  return (
    <section aria-labelledby={`${id}-title`} className={`${SPECS_SECTION} scroll-my-20`} data-automation-test="">
      <h2 id={`${id}-title`} tabIndex={-1} className="text-label-lg font-semibold outline-none">{t('specs.automations.test.title')}</h2>
      <p className="text-label-sm text-foreground/70">{t('specs.automations.test.hint', { person: p.automation.runAs?.name ?? t('specs.automations.person.deleted') })}</p>
      {triggers.length > 1 && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-trigger`} className="text-label-sm font-medium">{t('specs.automations.test.trigger')}</label>
          <select
            id={`${id}-trigger`}
            value={index}
            disabled={busy}
            onChange={(e) => {
              setTriggerIndex(Number(e.target.value))
              // another trigger may take another kind of record: its list starts unfiltered
              setQ('')
              setQuery('')
              setPicked(null)
              setProblem(null)
              setStarted(null)
            }}
            className="h-9 max-w-full rounded-md border border-border bg-background px-3 text-label-sm"
            data-automation-test-trigger=""
          >
            {triggers.map((trigger, i) => {
              const w = triggerWords(trigger, locale, (k, v) => t(k, v), p.repositoryName)
              return (
                <option key={i} value={i}>
                  {t('specs.automations.test.triggerOption', { n: i + 1, trigger: t(w.key, w.values) })}
                </option>
              )
            })}
          </select>
        </div>
      )}
      {records.status === 'error' && <SpecsProblemNotice problem={records.problem} onRetry={() => void read()} />}
      {records.status !== 'error' && needsRecord && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-q`} className="text-label-sm font-medium">{type ? t('specs.automations.test.search', { record: recordWords }) : t('specs.automations.test.searchAny')}</label>
            <input
              id={`${id}-q`}
              type="search"
              value={q}
              maxLength={200}
              onChange={(e) => setQ(e.target.value)}
              className="h-9 max-w-md rounded-md border border-border bg-background px-3 text-label-sm"
              data-automation-test-search=""
            />
          </div>
          {records.status === 'loading' && <SkeletonRows rows={3} label={t('specs.automations.test.loading')} />}
          {records.status === 'ready' && records.type && records.items.length === 0 && (
            <p className="text-label-sm text-foreground/70" data-automation-test-empty={records.type}>
              {query ? t('specs.automations.test.noMatch', { words: query }) : t(TEST_RECORDS_EMPTY_KEYS[records.type])}
            </p>
          )}
          {records.status === 'ready' && records.type && records.items.length > 0 && (
            <fieldset className="flex min-w-0 flex-col gap-1.5">
              <legend className="text-label-sm font-medium">{t('specs.automations.test.pick', { record: recordWords })}</legend>
              <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-md border border-border" data-automation-test-records="">
                {records.items.map((r) => {
                  const detail = testRecordDetail(r, records.type!, (k) => t(k))
                  return (
                    <li key={r.id}>
                      <label className={`flex cursor-pointer items-start gap-2 px-3 py-2 text-label-sm ${picked === r.id ? 'bg-accent/10' : ''}`} data-automation-test-record={r.id}>
                        <input type="radio" name={`${id}-record`} value={r.id} checked={picked === r.id} disabled={busy} onChange={() => setPicked(r.id)} className="mt-1" />
                        <span className="flex min-w-0 flex-col">
                          <span className="break-words">{r.label || t('specs.automations.test.untitled')}</span>
                          {(detail || r.at) && (
                            <span className="break-words text-label-sm text-foreground/65">
                              {[detail, r.at ? (relativeTime(r.at, p.now, locale) ?? r.at) : null].filter(Boolean).join(' · ')}
                            </span>
                          )}
                        </span>
                      </label>
                    </li>
                  )
                })}
              </ul>
            </fieldset>
          )}
        </div>
      )}
      {records.status === 'ready' && !records.type && <p className="text-label-sm text-foreground/70" data-automation-test-no-record="">{t('specs.automations.test.noRecord')}</p>}
      <PrimaryButton className="self-start" disabled={busy || records.status !== 'ready' || (needsRecord && !picked)} onClick={() => void run()} data-automation-test-run="">
        {busy ? t('specs.automations.test.running') : t('specs.automations.test.run')}
      </PrimaryButton>
      <SpecsProblemNotice problem={problem} />
      {started && (
        <p ref={startedRef} role="status" tabIndex={-1} className="flex flex-wrap items-center gap-x-2 text-label-sm outline-none" data-automation-test-started={started.id}>
          <span>{started.status === 'skipped' ? t('specs.automations.test.skipped') : t('specs.automations.test.started')}</span>
          <ShellLink href={automationRunPath(p.orgSlug, p.projectKey, started.id)} className="underline underline-offset-2" data-automation-test-run-link="">
            {t('specs.automations.test.openRun')}
          </ShellLink>
        </p>
      )}
    </section>
  )
}
