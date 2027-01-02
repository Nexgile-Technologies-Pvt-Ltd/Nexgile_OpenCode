/**
 * How the debt of an urgent fix is paid (IMP-5): every suggestion of the draft decided, and a test. The test is a test
 * case of the project, a test file the pull request brought, or the reason why there is none. Where the agent wrote no
 * draft, a note says where the spec was written.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { URGENT_FIX_LIMITS, type CloseUrgentFixBody, type TestCaseSummary, type UrgentFix } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { FoundMore } from '../components/FoundMore'
import { ShellLink } from '../components/parts'
import { SPECS_SECTION } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { featurePath } from '../paths'
import { needsNote, suggestedFeatures, waitsFor } from './model'
import { FIELD, Labelled, TEXT_AREA } from './parts'

const SEARCH_SETTLE_MS = 300
const SHOWN = 20

export type TestChoice = 'case' | 'file' | 'none'

export interface FinishValues {
  test: TestChoice | null
  testCaseId: string | null
  testPath: string
  noTestReason: string
  note: string
}

export const EMPTY_FINISH: FinishValues = { test: null, testCaseId: null, testPath: '', noTestReason: '', note: '' }

/** The body of `Mark as done`, or null while something is missing. */
export function finishBody(fix: UrgentFix, v: FinishValues): Extract<CloseUrgentFixBody, { as: 'done' }> | null {
  if (waitsFor(fix)) return null
  const note = v.note.trim()
  if (needsNote(fix) && !note) return null
  const test =
    v.test === 'case' && v.testCaseId ? { testCaseId: v.testCaseId } : v.test === 'file' && v.testPath ? { testPath: v.testPath } : v.test === 'none' && v.noTestReason.trim() ? { noTestReason: v.noTestReason.trim() } : null
  return test && { as: 'done', version: fix.version, ...test, ...(note ? { note } : {}) }
}

export interface FinishViewProps {
  orgSlug: string
  projectKey: string
  fix: UrgentFix
  values: FinishValues
  /** The project's test cases that match; null: Tests are off here. */
  cases: { q: string; items: readonly TestCaseSummary[]; isMore?: boolean; status: 'loading' | 'ready' | 'error' } | null
  busy: boolean
  onChange(change: Partial<FinishValues>): void
  onSearch(q: string): void
  onFinish(): void
  onWithdraw(): void
}

export function FinishView({ orgSlug, projectKey, fix, values, cases, busy, onChange, onSearch, onFinish, onWithdraw }: FinishViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const waits = waitsFor(fix)
  const files = fix.report?.tests ?? []
  const body = finishBody(fix, values)
  const choice = (value: TestChoice, words: string) => (
    <label className="flex w-fit items-center gap-2">
      <input type="radio" name={`${id}-test`} value={value} checked={values.test === value} disabled={busy} onChange={() => onChange({ test: value })} data-urgent-test={value} />
      {words}
    </label>
  )
  return (
    <section aria-labelledby={`${id}-h`} className={SPECS_SECTION} data-urgent-finish={waits ?? 'ready'}>
      <div className="flex min-w-0 flex-col gap-1">
        <h2 id={`${id}-h`} className="text-label-lg font-semibold">{t('specs.urgentFixes.finish.title')}</h2>
        <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.urgentFixes.finish.description')}</p>
      </div>
      {waits === 'draft' && <p className="text-label-sm" data-urgent-waits="draft">{t('specs.urgentFixes.finish.waitsForDraft')}</p>}
      {waits === 'suggestions' && (
        <div className="flex min-w-0 flex-col gap-1 rounded-md border border-info/50 bg-info/10 px-3 py-2 text-label-sm" data-urgent-waits="suggestions">
          <p>{t('specs.urgentFixes.finish.waitsForSuggestions', { count: fix.draft!.pending })}</p>
          <ul className="flex flex-col gap-1.5">
            {suggestedFeatures(fix).map(f => (
              <li key={f.documentId}><ShellLink href={featurePath(orgSlug, projectKey, f.name)} className="underline underline-offset-2 wrap-anywhere" data-urgent-feature={f.name}><span {...nameProps(f.title, 200)} /></ShellLink></li>
            ))}
          </ul>
        </div>
      )}
      {!waits && (
        <>
          <fieldset className="flex min-w-0 flex-col gap-2.5 text-label-sm">
            <legend className="mb-1.5 font-medium">{t('specs.urgentFixes.finish.test')}</legend>
            {files.length > 0 && choice('file', t('specs.urgentFixes.finish.testFile'))}
            {values.test === 'file' && files.length > 0 && (
              <select aria-label={t('specs.urgentFixes.finish.testFile')} className={`${FIELD} ms-6 max-w-xl`} value={values.testPath} disabled={busy} onChange={event => onChange({ testPath: event.target.value })} data-urgent-test-path="">
                <option value="">{t('specs.urgentFixes.finish.choose')}</option>
                {files.map(path => <option key={path} value={path}>{path}</option>)}
              </select>
            )}
            {cases && choice('case', t('specs.urgentFixes.finish.testCase'))}
            {cases && values.test === 'case' && (
              <div className="ms-6 flex min-w-0 max-w-xl flex-col gap-2">
                <input type="search" aria-label={t('specs.tests.filters.search')} placeholder={t('specs.tests.filters.searchHint')} className={FIELD} value={cases.q} maxLength={200} disabled={busy} onChange={event => onSearch(event.target.value)} data-urgent-case-search="" />
                {cases.items.length > 0 ? (
                  <ul className="flex max-h-60 min-w-0 flex-col divide-y divide-border overflow-y-auto rounded-md border border-border" aria-label={t('specs.urgentFixes.finish.cases')}>
                    {cases.items.map(c => (
                      <li key={c.id} className="px-2 py-1.5">
                        <label className="flex min-w-0 items-baseline gap-2">
                          <input type="radio" name={`${id}-case`} checked={values.testCaseId === c.id} disabled={busy} onChange={() => onChange({ testCaseId: c.id })} data-urgent-case={c.key} />
                          <span className="font-mono">{c.key}</span>
                          <span className="min-w-0 wrap-anywhere" {...nameProps(c.title, 300)} />
                        </label>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-foreground/70" role="status">{t(cases.status === 'loading' ? 'specs.urgentFixes.finish.casesLoading' : cases.status === 'error' ? 'specs.urgentFixes.finish.casesFailed' : cases.q.trim() ? 'specs.urgentFixes.finish.casesNoMatch' : 'specs.urgentFixes.finish.casesNone')}</p>
                )}
                <FoundMore count={cases.isMore && cases.status === 'ready' ? cases.items.length : null} />
              </div>
            )}
            {choice('none', t('specs.urgentFixes.finish.noTest'))}
            {values.test === 'none' && (
              <textarea aria-label={t('specs.urgentFixes.finish.noTestReason')} placeholder={t('specs.urgentFixes.finish.noTestReason')} className={`${TEXT_AREA} ms-6 max-w-xl`} rows={2} maxLength={URGENT_FIX_LIMITS.reasonChars} value={values.noTestReason} disabled={busy} onChange={event => onChange({ noTestReason: event.target.value })} data-urgent-no-test="" />
            )}
          </fieldset>
          <Labelled id={`${id}-note`} label={t(needsNote(fix) ? 'specs.urgentFixes.finish.noteNeeded' : 'specs.urgentFixes.finish.note')} hint={needsNote(fix) ? t('specs.urgentFixes.finish.noteHint') : undefined}>
            <textarea id={`${id}-note`} className={`${TEXT_AREA} max-w-2xl`} rows={2} maxLength={URGENT_FIX_LIMITS.reasonChars} value={values.note} disabled={busy} aria-describedby={needsNote(fix) ? `${id}-note-hint` : undefined} onChange={event => onChange({ note: event.target.value })} data-urgent-note="" />
          </Labelled>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton onClick={onFinish} disabled={busy || !body} aria-disabled={busy || !body} data-urgent-done="">{busy ? t('specs.urgentFixes.edit.saving') : t('specs.urgentFixes.finish.done')}</PrimaryButton>
        <SecondaryButton onClick={onWithdraw} disabled={busy} data-urgent-withdraw-open="">{t('specs.urgentFixes.withdraw.open')}</SecondaryButton>
      </div>
    </section>
  )
}

/** The form with its search of the project's test cases, which starts when that choice is taken. */
export function FinishForm({ client, orgId, projectId, testsOn, onFinish, ...props }: Omit<FinishViewProps, 'values' | 'cases' | 'onChange' | 'onSearch' | 'onFinish'> & { client: SpecsClient; orgId: string; projectId: string; testsOn: boolean; onFinish(body: CloseUrgentFixBody): void }) {
  const [values, setValues] = useState<FinishValues>(EMPTY_FINISH)
  const [q, setQ] = useState('')
  const [cases, setCases] = useState<{ items: readonly TestCaseSummary[]; isMore: boolean; status: 'loading' | 'ready' | 'error' }>({ items: [], isMore: false, status: 'loading' })
  const searching = testsOn && values.test === 'case'
  useEffect(() => {
    if (!searching) return
    let live = true
    const words = q.trim()
    const timer = setTimeout(() => {
      client.call('specs.testCases.list', { params: { orgId, projectId }, query: { limit: SHOWN, groupBy: 'none', ...(words ? { q: words } : {}) } }).then(
        page => live && setCases({ items: page.items, isMore: page.nextCursor !== null, status: 'ready' }),
        () => live && setCases({ items: [], isMore: false, status: 'error' }),
      )
    }, words ? SEARCH_SETTLE_MS : 0)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [client, orgId, projectId, q, searching])
  // a case that is out of the list is no longer chosen: what is sent is what is shown
  const shown = { ...values, testCaseId: cases.items.some(c => c.id === values.testCaseId) ? values.testCaseId : null }
  return (
    <FinishView
      {...props}
      values={shown}
      cases={testsOn ? { q, ...cases } : null}
      onChange={change => setValues(v => ({ ...v, ...change }))}
      onSearch={setQ}
      onFinish={() => {
        const body = finishBody(props.fix, shown)
        if (body) onFinish(body)
      }}
    />
  )
}
