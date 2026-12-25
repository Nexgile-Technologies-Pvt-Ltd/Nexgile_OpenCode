/**
 * **Draft from requirements** on the Test cases list (TST-2.2): the person picks a spec of the project that has a
 * requirements (or bugfix) document, and the agent drawer opens on a new chat with the request filled in, the skill
 * **Draft test cases** chosen and that document as the question's chip (`draft-with-agent.ts`). Nothing is sent from
 * here.
 *
 * The specs are read when the dialog opens (`specs.specs.list`, every page up to 1,000 specs), sorted by title; a spec
 * without criteria documents is not offered. A failed read says so with Retry. **Open the agent** reads the chosen spec
 * again first: one deleted since the list was read is said so (`data-draft-spec-gone`) and the list is read again, so no
 * chat starts on a document that is not there.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Spec, SpecDocumentSummary } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { statusOf } from '../../shell/errors'
import { criteriaDocumentOf } from './draft-with-agent'
import { testsProblem, type TestsProblem } from './errors'
import { FIELD, LABEL, TestsProblemNotice } from './parts'

/** A spec the dialog offers, with the document its cases are drafted from. */
export interface DraftableSpec {
  id: string
  slug: string
  title: string
  document: Pick<SpecDocumentSummary, 'id' | 'kind' | 'title'>
}

/** Pages of 100 specs read at most. */
export const DRAFT_SPEC_PAGES = 10

/** The specs that have a requirements or bugfix document, by title (then slug). */
export function draftableSpecs(specs: readonly { id: string; slug: string; title: string; documents: readonly Pick<SpecDocumentSummary, 'id' | 'kind' | 'title'>[] }[]): DraftableSpec[] {
  return specs
    .flatMap((s) => {
      const document = criteriaDocumentOf(s.documents)
      return document ? [{ id: s.id, slug: s.slug, title: s.title, document: { id: document.id, kind: document.kind, title: document.title } }] : []
    })
    .sort((a, b) => a.title.localeCompare(b.title) || a.slug.localeCompare(b.slug))
}

interface Load {
  status: 'loading' | 'ready' | 'error'
  specs: DraftableSpec[]
  problem: TestsProblem | null
}

export function DraftFromRequirementsDialog({ orgId, projectId, client, onClose, onPick }: { orgId: string; projectId: string; client: SpecsClient; onClose(): void; onPick(spec: DraftableSpec): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [load, setLoad] = useState<Load>({ status: 'loading', specs: [], problem: null })
  const [picked, setPicked] = useState('')
  // Open the agent: the chosen spec is read again first
  const [checking, setChecking] = useState(false)
  const [gone, setGone] = useState<string | null>(null)
  const [openProblem, setOpenProblem] = useState<TestsProblem | null>(null)
  const read = useRef(0)

  const fetchSpecs = useCallback(async () => {
    const n = ++read.current
    setLoad((current) => ({ ...current, status: 'loading', problem: null }))
    try {
      const all: Parameters<typeof draftableSpecs>[0][number][] = []
      let cursor: string | null = null
      for (let page = 0; page < DRAFT_SPEC_PAGES; page++) {
        const answer: { items: Spec[]; nextCursor: string | null } = await client.call('specs.specs.list', { params: { orgId, projectId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
        all.push(...answer.items)
        cursor = answer.nextCursor
        if (!cursor) break
      }
      if (n !== read.current) return
      const specs = draftableSpecs(all)
      setLoad({ status: 'ready', specs, problem: null })
      // one spec: nothing to choose
      setPicked((current) => (specs.some((s) => s.id === current) ? current : specs.length === 1 ? specs[0]!.id : ''))
    } catch (error) {
      if (n !== read.current) return
      setLoad({ status: 'error', specs: [], problem: { ...testsProblem(error), retryable: true } })
    }
  }, [client, orgId, projectId])

  useEffect(() => {
    void fetchSpecs()
  }, [fetchSpecs])

  const spec = load.specs.find((s) => s.id === picked) ?? null

  async function open(chosen: DraftableSpec) {
    if (checking) return
    setChecking(true)
    setGone(null)
    setOpenProblem(null)
    try {
      await client.call('specs.specs.get', { params: { orgId, specId: chosen.id } })
    } catch (error) {
      setChecking(false)
      if (statusOf(error) === 404) {
        setGone(chosen.title)
        void fetchSpecs()
      } else {
        setOpenProblem(testsProblem(error))
      }
      return
    }
    setChecking(false)
    onPick(chosen)
  }
  return (
    <SettingsDialog
      name="draft-test-cases"
      title={t('specs.tests.draft.dialogTitle')}
      description={<p>{t('specs.tests.draft.dialogText')}</p>}
      onClose={onClose}
      onSubmit={() => {
        if (spec) void open(spec)
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={!spec || checking} aria-disabled={!spec || checking} data-draft-open-agent="">{t('specs.tests.draft.open')}</PrimaryButton>
        </>
      }
    >
      {gone !== null && <p className="text-label-sm text-destructive" role="alert" data-draft-spec-gone="">{t('specs.tests.draft.gone', { spec: gone })}</p>}
      {openProblem && <TestsProblemNotice problem={openProblem} />}
      {load.status === 'loading' && <LoadingStatus data-draft-specs-loading="">{t('specs.tests.draft.loading')}</LoadingStatus>}
      {load.status === 'error' && <TestsProblemNotice problem={load.problem} onRetry={() => void fetchSpecs()} />}
      {load.status === 'ready' && load.specs.length === 0 && <p className="text-label-sm text-foreground/70" data-draft-specs-none="">{t('specs.tests.draft.none')}</p>}
      {load.status === 'ready' && load.specs.length > 0 && (
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-spec`} className={LABEL}>{t('specs.tests.draft.spec')}</label>
          <select id={`${id}-spec`} className={FIELD} value={picked} onChange={(event) => setPicked(event.target.value)} data-draft-spec="">
            {load.specs.length > 1 && <option value="">{t('specs.tests.draft.pick')}</option>}
            {load.specs.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title} ({s.slug})
              </option>
            ))}
          </select>
          {spec && <p className="text-label-sm text-foreground/70" data-draft-document={spec.document.kind}>{t(spec.document.kind === 'bugfix' ? 'specs.tests.draft.fromBugfix' : 'specs.tests.draft.fromRequirements')}</p>}
        </div>
      )}
    </SettingsDialog>
  )
}
