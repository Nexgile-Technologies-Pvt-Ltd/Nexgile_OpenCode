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
 *
 * WLK-6: with requirements in full depth most of them stand on the pages of the features, so the features are offered beside
 * the specs (`specs.full_depth`, and `specs.rule_tests` for cases of a feature). A feature whose page has no requirement
 * and no rule yet is said so, and nothing is asked.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Spec, SpecDocumentSummary } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useFlag, useSetFlag } from '../../shell/flags'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { FeatureGroups, type ProductFeature } from '../items/ProductFeatureFields'
import { statusOf } from '../../shell/errors'
import { criteriaDocumentOf } from './draft-with-agent'
import { testsProblem, type TestsProblem } from './errors'
import { FIELD, LABEL, TestsProblemNotice } from './parts'
import { compareNames } from '../by-name'

/** A spec the dialog offers, with the document its cases are drafted from. */
export interface DraftableSpec {
  id: string
  slug: string
  title: string
  document: Pick<SpecDocumentSummary, 'id' | 'kind' | 'title'>
}

/** A feature the dialog offers: its page is the document the cases are drafted from. */
export type DraftableFeature = Pick<ProductFeature, 'id' | 'title'> & { document?: undefined }

/** What was chosen: a spec has a document of its own, a feature is one. */
export const isFeature = (chosen: DraftableSpec | DraftableFeature): chosen is DraftableFeature => chosen.document === undefined

/** Pages of 100 specs read at most. */
export const DRAFT_SPEC_PAGES = 10

/** The specs that have a requirements or bugfix document, by title (then slug). */
export function draftableSpecs(specs: readonly { id: string; slug: string; title: string; documents: readonly Pick<SpecDocumentSummary, 'id' | 'kind' | 'title'>[] }[]): DraftableSpec[] {
  return specs
    .flatMap((s) => {
      const document = criteriaDocumentOf(s.documents)
      return document ? [{ id: s.id, slug: s.slug, title: s.title, document: { id: document.id, kind: document.kind, title: document.title } }] : []
    })
    .sort((a, b) => compareNames(a.title, b.title) || a.slug.localeCompare(b.slug))
}

interface Load {
  status: 'loading' | 'ready' | 'error'
  specs: DraftableSpec[]
  problem: TestsProblem | null
}

export function DraftFromRequirementsDialog({ orgId, projectId, client, onClose, onPick }: { orgId: string; projectId: string; client: SpecsClient; onClose(): void; onPick(chosen: DraftableSpec | DraftableFeature): void }) {
  const { t } = useTranslation()
  const id = useId()
  const withFeatures = [useSetFlag('specs.full_depth', orgId), useFlag('specs.rule_tests', orgId)].every(Boolean)
  const readFeatures = useCallback(async (): Promise<readonly ProductFeature[]> => (withFeatures ? (await client.call('specs.features.tree', { params: { orgId, projectId } })).items : []), [client, orgId, projectId, withFeatures])
  const { state: tree, reload: readTree } = useQuietRead(readFeatures, orgId, projectId)
  const features = useMemo(() => (tree.status === 'ready' ? tree.value : []), [tree])
  const [load, setLoad] = useState<Load>({ status: 'loading', specs: [], problem: null })
  const [picked, setPicked] = useState('')
  // Open the agent: the chosen spec is read again first
  const [checking, setChecking] = useState(false)
  const [gone, setGone] = useState<string | null>(null)
  /** The title of a feature whose page has nothing to test yet. */
  const [bare, setBare] = useState<string | null>(null)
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
    } catch (error) {
      if (n !== read.current) return
      setLoad({ status: 'error', specs: [], problem: { ...testsProblem(error), retryable: true } })
    }
  }, [client, orgId, projectId])

  useEffect(() => {
    void fetchSpecs()
  }, [fetchSpecs])

  const isRead = load.status === 'ready' && tree.status !== 'loading'
  // one spec: nothing to choose
  const only = features.length === 0 && load.specs.length === 1 ? load.specs[0]! : null
  const chosen: DraftableSpec | DraftableFeature | null = load.specs.find((s) => s.id === picked) ?? features.find((f) => f.id === picked) ?? only

  async function open(chosen: DraftableSpec | DraftableFeature) {
    if (checking) return
    setChecking(true)
    setGone(null)
    setBare(null)
    setOpenProblem(null)
    try {
      if (isFeature(chosen)) {
        const { counts } = await client.call('specs.featureRules.list', { params: { orgId, documentId: chosen.id } })
        if (counts.live + counts.changing === 0) {
          setChecking(false)
          return setBare(chosen.title)
        }
      } else await client.call('specs.specs.get', { params: { orgId, specId: chosen.id } })
    } catch (error) {
      setChecking(false)
      if (statusOf(error) === 404) {
        setGone(chosen.title)
        setPicked('')
        void fetchSpecs()
        void readTree(true)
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
      description={<p>{t(withFeatures ? 'specs.tests.draft.dialogTextPages' : 'specs.tests.draft.dialogText')}</p>}
      onClose={onClose}
      onSubmit={() => {
        if (chosen) void open(chosen)
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={!chosen || checking} aria-disabled={!chosen || checking} data-draft-open-agent="">{t('specs.tests.draft.open')}</PrimaryButton>
        </>
      }
    >
      {gone !== null && <p className="text-label-sm text-destructive" role="alert" data-draft-spec-gone="">{t(withFeatures ? 'specs.tests.draft.gonePage' : 'specs.tests.draft.gone', { spec: gone })}</p>}
      {bare !== null && <p className="text-label-sm text-destructive" role="alert" data-draft-feature-bare="">{t('specs.tests.draft.bare', { feature: bare })}</p>}
      {openProblem && <TestsProblemNotice problem={openProblem} />}
      {!isRead && load.status !== 'error' && <LoadingStatus data-draft-specs-loading="">{t('specs.tests.draft.loading')}</LoadingStatus>}
      {load.status === 'error' && <TestsProblemNotice problem={load.problem} onRetry={() => void fetchSpecs()} />}
      {load.status === 'ready' && tree.status === 'error' && <TestsProblemNotice problem={{ ...testsProblem(tree.error), retryable: true }} onRetry={() => void readTree(false)} />}
      {isRead && load.specs.length + features.length === 0 && tree.status === 'ready' && <p className="text-label-sm text-foreground/70" data-draft-specs-none="">{t(withFeatures ? 'specs.tests.draft.nonePage' : 'specs.tests.draft.none')}</p>}
      {isRead && load.specs.length + features.length > 0 && (
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-spec`} className={LABEL}>{t(withFeatures ? 'specs.tests.draft.page' : 'specs.tests.draft.spec')}</label>
          <select
            id={`${id}-spec`}
            className={FIELD}
            value={chosen?.id ?? ''}
            onChange={(event) => {
              setPicked(event.target.value)
              setBare(null)
            }}
            data-draft-spec=""
          >
            {!only && <option value="">{t(withFeatures ? 'specs.tests.draft.pickPage' : 'specs.tests.draft.pick')}</option>}
            <FeatureGroups
              specs={load.specs.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title} ({s.slug})
                </option>
              ))}
              features={features}
            />
          </select>
          {chosen && (
            <p className="text-label-sm text-foreground/70" data-draft-document={isFeature(chosen) ? 'feature' : chosen.document.kind}>
              {t(isFeature(chosen) ? 'specs.tests.draft.fromFeature' : chosen.document.kind === 'bugfix' ? 'specs.tests.draft.fromBugfix' : 'specs.tests.draft.fromRequirements')}
            </p>
          )}
        </div>
      )}
    </SettingsDialog>
  )
}
