/**
 * TST-1.3: the test counts of a spec's requirements (or bugfix) document, on the document's page (`criterion-counts.ts`
 * draws them in the editor), and above the editor how many of the document's criteria an Active case checks.
 *
 * - The counts are read on opening (`specs.testCases.criteria`) and again after a change of the project's test cases
 *   (SPC-02's project event stream, the page's shared one: `onProjectEvent`), at most every 250 ms.
 * - The criteria are read from the document as it is now, again at most once a second while it changes; between two
 *   readings the counts are mapped through the edits.
 * - Nothing shows while `specs.tests` is off for the organisation, or when the counts cannot be read (403 for the kill
 *   switch, 404, a failed request): the document itself is unaffected, and the next change of the project tries again.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import { useFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { testsPath } from '../paths'
import { onProjectEvent } from '../versions/store'
import { countsById, coverage, criterionCountsKey, criterionCountsPlugin, criterionPlaces, setCriterionCounts, type CriteriaDocumentKind, type CriterionCountWidget } from './criterion-counts'
import { filtersSearch, NO_FILTERS } from './model'

/** Changes of the project closer together than this make one read of the counts. */
const EVENTS_SETTLE_MS = 250
/** The criteria are read from the document again at most this often while it changes. */
export const PLACES_EVERY_MS = 1_000

/** An event of the project's stream about its test cases (one case, or a bulk change). */
export function isTestCaseEvent(event: { verb: string; objectType: string }): boolean {
  return event.objectType === 'test_case' || event.verb.startsWith('specs.test_case.') || event.verb.startsWith('specs.test_cases.')
}

/** The Tests list of one criterion's Active cases. */
export function criterionTestsPath(orgSlug: string, projectKey: string, specSlug: string, criterionId: string): string {
  return testsPath(orgSlug, projectKey, filtersSearch({ ...NO_FILTERS, status: 'active', criterion: `${specSlug}:${criterionId}` }))
}

export interface TestCountsInDocumentProps {
  orgId: string
  projectId: string
  specId: string
  kind: CriteriaDocumentKind
  editor: Editor | null
  orgSlug: string
  projectKey: string
  client?: SpecsClient
}

type Counts = { specSlug: string; byId: Map<string, number> }

export function TestCountsInDocument({ orgId, projectId, specId, kind, editor, orgSlug, projectKey, client = platform }: TestCountsInDocumentProps) {
  const { t } = useTranslation()
  const on = useFlag('specs.tests', orgId)
  const [counts, setCounts] = useState<Counts | null>(null)
  const [summary, setSummary] = useState<{ covered: number; total: number } | null>(null)
  const latest = useRef({ orgId, projectId, specId })
  latest.current = { orgId, projectId, specId }
  const round = useRef(0)

  const load = useCallback(async () => {
    const ask = latest.current
    const mine = ++round.current
    try {
      const answer = await client.call('specs.testCases.criteria', { params: { orgId: ask.orgId, projectId: ask.projectId }, query: { specId: ask.specId } })
      if (mine === round.current) setCounts({ specSlug: answer.specSlug, byId: countsById(answer.counts) })
    } catch {
      // the kill switch (403), a spec gone (404) or a failed request: no counts until the next change
      if (mine === round.current) setCounts(null)
    }
  }, [client])

  useEffect(() => {
    if (!on) {
      round.current++
      setCounts(null)
      return
    }
    void load()
  }, [on, load, orgId, projectId, specId])

  // the counts again after a change of the project's test cases, on the page's shared stream
  useEffect(() => {
    if (!on) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const stop = onProjectEvent(orgId, projectId, (event) => {
      if (!isTestCaseEvent(event) || timer) return
      timer = setTimeout(() => {
        timer = null
        void load()
      }, EVENTS_SETTLE_MS)
    })
    return () => {
      if (timer) clearTimeout(timer)
      stop()
    }
  }, [on, orgId, projectId, load])

  // the editor's widgets: the plugin for as long as this shows
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    if (!criterionCountsKey.getState(editor.state)) editor.registerPlugin(criterionCountsPlugin(navigateShell))
    return () => {
      if (!editor.isDestroyed) editor.unregisterPlugin(criterionCountsKey)
    }
  }, [editor])

  // the criteria of the document now, with their counts; again at most once a second while the document changes
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const draw = () => {
      timer = null
      if (editor.isDestroyed || !criterionCountsKey.getState(editor.state)) return
      if (!counts) {
        setCriterionCounts(editor.view, [])
        setSummary(null)
        return
      }
      let places: ReturnType<typeof criterionPlaces>
      try {
        places = criterionPlaces(editor.state.doc, kind)
      } catch {
        // a document the serializer cannot write yet (SPC-15 says so on the page): no counts until the next change
        places = []
      }
      const widgets: CriterionCountWidget[] = places.map(({ id, pos }) => {
        const count = counts.byId.get(id) ?? 0
        return count > 0
          ? { pos, criterionId: id, count, text: t('specs.tests.counts.tests', { count }), label: t('specs.tests.counts.label', { count, id }), href: criterionTestsPath(orgSlug, projectKey, counts.specSlug, id) }
          : { pos, criterionId: id, count: 0, text: t('specs.tests.counts.none'), label: t('specs.tests.counts.noneLabel', { id }), href: null }
      })
      setCriterionCounts(editor.view, widgets)
      setSummary(places.length > 0 ? coverage(places, counts.byId) : null)
    }
    const soon = () => {
      if (timer === null) timer = setTimeout(draw, PLACES_EVERY_MS)
    }
    draw()
    editor.on('update', soon)
    return () => {
      editor.off('update', soon)
      if (timer !== null) clearTimeout(timer)
    }
  }, [editor, counts, kind, orgSlug, projectKey, t])

  if (!on || !counts || !summary) return null
  return (
    <p className="text-label-sm text-foreground/70" data-criteria-tests-summary={`${summary.covered}/${summary.total}`}>
      {t('specs.tests.counts.summary', { count: summary.total, covered: summary.covered })}
    </p>
  )
}
