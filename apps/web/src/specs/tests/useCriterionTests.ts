/**
 * `useCriterionTests`: the test counts of the open requirements or bugfix document's criteria (TST-1.3), read from
 * `GET …/spec-projects/:projectId/test-criteria?specId=` when the document opens, again 250 ms after a test case of the
 * project is created, changed, deleted or changed in bulk (the page's shared project event stream, never one of its
 * own), and when the window gets the focus back. They are handed to the editor's `criterionTestsPlugin`; the checks'
 * run places the criteria.
 *
 * Nothing is shown while the counts are not read, and none once the server refuses them (the kill switch `specs.tests`
 * off: 403 `feature_disabled`; no right to read tests, or the spec gone: 403 or 404). A failed or slow read keeps the
 * counts shown (the next event or focus reads them again); an answer older than one that came back first is dropped.
 * While the first read is on its way, the room for "No test" is kept behind each criterion.
 */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import { formatNumber } from '../../format'
import { codeOf, statusOf } from '../../shell/errors'
import { useFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { testsPath } from '../paths'
import { onProjectEvent } from '../versions/store'
import { COUNTED_KINDS, criterionTestsKey, holdCriterionRoom, setCriterionCounts, type CriterionCounts } from './criterion-tests'
import { filtersSearch, NO_FILTERS } from './model'

type Translate = (key: string, values?: Record<string, unknown>) => string

/** The project event verbs after which the counts may have changed. */
export const COUNT_CHANGING_VERBS: ReadonlySet<string> = new Set(['specs.test_case.created', 'specs.test_case.updated', 'specs.test_case.deleted', 'specs.test_cases.bulk_updated'])

/** The wait after a test case event before the counts are read (several events, one read). */
export const COUNTS_SETTLE_MS = 250

export interface CriterionTestsTarget {
  orgId: string
  projectId: string
  specId: string
  orgSlug: string
  projectKey: string
}

export type CriterionTestsEditor = Pick<Editor, 'state' | 'view' | 'isDestroyed'>

export interface CriterionTestsDeps {
  api: SpecsClient
  t: Translate
  /** The project's event stream (the page's shared one); injectable for tests. */
  onEvent?: (orgId: string, projectId: string, listener: (event: { verb: string }) => void) => () => void
  settleMs?: number
  /** The window, for its focus; null in tests that do not need it. */
  win?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null
}

/** The address of the project's test cases checking one criterion (`cart:2.3`): the Tests list with its criterion filter (TST-1.2). */
export function criterionTestsPath(orgSlug: string, projectKey: string, specSlug: string, criterionId: string): string {
  return testsPath(orgSlug, projectKey, filtersSearch({ ...NO_FILTERS, criterion: `${specSlug}:${criterionId}` }))
}

/** What the plugin is given for one answer. */
export function criterionCountsOf(answer: { specSlug: string; counts: ReadonlyArray<{ criterionId: string; active: number; changed: number }> }, target: Pick<CriterionTestsTarget, 'orgSlug' | 'projectKey'>, t: Translate): CriterionCounts {
  return {
    counts: new Map(answer.counts.map((c) => [c.criterionId, c.active] as const)),
    changed: new Map(answer.counts.flatMap((c) => (c.changed > 0 ? [[c.criterionId, c.changed] as const] : []))),
    text: (count, changed) => {
      if (count === 0) return t('specs.tests.criterion.none')
      const tests = t('specs.tests.criterion.count', { count })
      return changed > 0 ? t('specs.tests.criterion.toCheck', { tests, n: formatNumber(changed) }) : tests
    },
    label: (id, count, changed) => {
      if (count === 0) return t('specs.tests.criterion.noneLabel', { id })
      const tests = t('specs.tests.criterion.countLabel', { count, id })
      return changed > 0 ? t('specs.tests.criterion.toCheckLabel', { tests, count: changed }) : tests
    },
    href: (id) => criterionTestsPath(target.orgSlug, target.projectKey, answer.specSlug, id),
  }
}

/** Whether a refusal means the counts are not for this person (or not now): show none. */
export function refusesCounts(error: unknown): boolean {
  const status = statusOf(error)
  return codeOf(error) === 'feature_disabled' || status === 403 || status === 404
}

/** Null: none stand beside the criteria. */
function showCounts(editor: CriterionTestsEditor, counts: CriterionCounts | null): void {
  if (editor.isDestroyed || !criterionTestsKey.getState(editor.state)) return
  editor.view.dispatch(setCriterionCounts(editor.state.tr, counts))
}

/** Starts reading the counts of `target` into `editor`; the function returned stops it. */
export function startCriterionTests(editor: CriterionTestsEditor, target: CriterionTestsTarget, deps: CriterionTestsDeps): () => void {
  const settleMs = deps.settleMs ?? COUNTS_SETTLE_MS
  const subscribe = deps.onEvent ?? onProjectEvent
  const win = deps.win === undefined ? (typeof window === 'undefined' ? null : window) : deps.win
  let stopped = false
  let asked = 0
  let shown = 0
  let timer: ReturnType<typeof setTimeout> | null = null

  const show = (counts: CriterionCounts | null) => {
    if (!stopped) showCounts(editor, counts)
  }

  const load = async () => {
    timer = null
    if (stopped) return
    const mine = ++asked
    try {
      const answer = await deps.api.call('specs.testCases.criteria', { params: { orgId: target.orgId, projectId: target.projectId }, query: { specId: target.specId } })
      if (stopped || mine < shown) return
      shown = mine
      show(criterionCountsOf(answer, target, deps.t))
    } catch (error) {
      if (stopped || mine < shown) return
      if (refusesCounts(error)) {
        shown = mine
        show(null)
      }
      // else (offline, slow, 5xx, 429): what is shown stays until the next read
    }
  }

  const soon = () => {
    if (stopped || timer !== null) return
    timer = setTimeout(() => void load(), settleMs)
  }

  const stopEvents = subscribe(target.orgId, target.projectId, (event) => {
    if (COUNT_CHANGING_VERBS.has(event.verb)) soon()
  })
  const onFocus = () => soon()
  win?.addEventListener('focus', onFocus)
  if (!editor.isDestroyed && criterionTestsKey.getState(editor.state)) editor.view.dispatch(holdCriterionRoom(editor.state.tr, deps.t('specs.tests.criterion.none')))
  void load()

  return () => {
    stopped = true
    if (timer !== null) clearTimeout(timer)
    stopEvents()
    win?.removeEventListener('focus', onFocus)
  }
}

/** The counts of the open document's criteria, for a requirements or bugfix document of a spec; else nothing. */
export function useCriterionTests(editor: Editor | null, target: Partial<CriterionTestsTarget> & { kind: string }, api: SpecsClient = platform): void {
  const { t } = useTranslation()
  const translate = useRef(t)
  translate.current = t
  const { orgId, projectId, specId, orgSlug, projectKey, kind } = target
  // no editor: nothing is shown here, and a guest may not ask what the organisation has switched off
  const isOn = useFlag('specs.tests', (editor && orgId) || null)
  useEffect(() => {
    if (!editor || editor.isDestroyed || !COUNTED_KINDS.has(kind) || !orgId || !projectId || !specId || !orgSlug || !projectKey) return
    if (!isOn) return showCounts(editor, null)
    return startCriterionTests(editor, { orgId, projectId, specId, orgSlug, projectKey }, { api, t: (key, values) => translate.current(key, values) })
  }, [api, editor, isOn, kind, orgId, orgSlug, projectId, projectKey, specId])
}
