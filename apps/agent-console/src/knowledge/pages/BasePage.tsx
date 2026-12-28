/** One knowledge base, in the parts that its tabs name. */
import type { ComponentType } from 'react'
import { type TextKey, withLateTexts } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useAnswer, usePlace, useTexts, type Shown } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Tabs } from '../../ui/Tabs.tsx'
import { basePath, basesPath, isTab, type Tab, TABS } from '../address.ts'
import { type Kept, useKept } from '../kept.ts'
import { type OneBase, stateOf } from '../words.ts'
import { useBaseDesk } from './AddFiles.tsx'
import { Documents } from './Documents.tsx'
import { Decision } from './Decision.tsx'
import { Worse } from './Worse.tsx'

/** What each part of the page gets. */
export interface OfBase {
  area: AreaOfMe
  /** The person who is signed in. */
  me: string
  base: OneBase
  known: Shown<OneBase>
  /** For a dialog that takes the whole base away. */
  kept: Kept<OneBase>
  /** What stands behind the name of the tab: a page of its own. */
  part: string
}

const NAMES: Record<Tab, TextKey> = { '': 'bases.tab.documents', how: 'bases.tab.how', test: 'bases.tab.test', who: 'bases.tab.who', versions: 'bases.tab.versions' }
/** What one sees first comes with the page, and each other part when somebody opens it. */
const HOW = { path: 'knowledge-bases/how', load: async () => (await withLateTexts(import('./HowSearched.tsx'), 'bases', 'inside', 'sending', 'starts.form')).HowSearched }
const TEST = { path: 'knowledge-bases/test', load: async () => (await withLateTexts(import('./TestSearch.tsx'), 'bases', 'bases.known', 'bases.measured', 'bases.test', 'documents', 'inside', 'sending', 'starts.form')).TestSearch }
const QUESTIONS = { path: 'knowledge-bases/questions', load: async () => (await withLateTexts(import('./KnownQuestions.tsx'), 'bases', 'bases.known', 'bases.measured', 'bases.test', 'documents', 'inside', 'sending', 'starts.form')).KnownQuestions }
const MEASUREMENT = { path: 'knowledge-bases/measurement', load: async () => (await withLateTexts(import('./OneMeasurement.tsx'), 'bases', 'bases.known', 'bases.measured', 'bases.test', 'inside', 'sending', 'starts.form')).OneMeasurement }
const WHO = { path: 'knowledge-bases/who', load: async () => (await withLateTexts(import('./WhoMay.tsx'), 'bases', 'inside', 'sending')).WhoMay }
const VERSIONS = { path: 'knowledge-bases/versions', load: async () => (await withLateTexts(import('./Versions.tsx'), 'bases', 'inside', 'sending')).Versions }
const PARTS: Record<Exclude<Tab, ''>, { path: string; load(): Promise<ComponentType<OfBase>> }> = { how: HOW, test: TEST, who: WHO, versions: VERSIONS }

/** The page of its own that stands behind the name of the tab, for `questions` or the number of a measurement. */
const partOf = (tab: Exclude<Tab, ''>, part: string) => (tab !== 'test' || part === '' ? PARTS[tab] : part === 'questions' ? QUESTIONS : MEASUREMENT)

export function BackToBases({ area }: { area: string }) {
  const { t } = useTexts()
  return (
    <Link to={basesPath(area)} className="inline-flex min-h-8 items-center gap-1 text-label underline-offset-2 hover:underline pointer-coarse:min-h-11">
      <span aria-hidden>←</span> {t('bases.title')}
    </Link>
  )
}

export function BasePage({ area, me, id, tab, part }: { area: AreaOfMe; me: string; id: string; tab: string; part: string }) {
  const texts = useTexts()
  const { t } = texts
  usePlace()
  const known = useAnswer('knowledge_bases.get', { params: { area: area.id, base: id } }, { every: (last) => (last?.state === 'reads' ? 3_000 : 30_000) })
  const { adding } = useBaseDesk(area.id, id, me)
  const kept = useKept(known)
  const { data: base } = kept
  if ((kept.isGone && !kept.isKept) || !isTab(tab))
    return (
      <Page title={t('bases.notThere')} above={<BackToBases area={area.id} />}>
        <p className="max-w-prose">{t('bases.notThere.more')}</p>
      </Page>
    )
  const state = base && stateOf(texts, base, adding)
  const of = base && { area, me, base, known, kept, part }
  return (
    <Page title={visible(base?.title ?? id)} of={t('bases.title')} above={<BackToBases area={area.id} />} known={kept.shown} actions={state && <Pill tone={state.tone}>{state.text}</Pill>}>
      {of && (
        <>
          <p className="-mt-3 mb-1 text-label text-secondary sm:-mt-5">
            {base.inUse === 0 ? base.id : t('bases.version.of', { id: base.id, version: base.inUse })} · {t('bases.ownedBy', { owner: base.owner })}
          </p>
          {base.about !== '' && (
            <p className="mb-2 max-w-prose wrap-anywhere">
              <bdi>{visible(base.about)}</bdi>
            </p>
          )}
          {base.latest > base.inUse && base.state === 'waits' && <Decision area={area} base={base} known={known} />}
          {base.worse && tab !== 'test' && (
            <div className="mb-4">
              <Worse area={area.id} base={base.id} worse={base.worse} />
            </div>
          )}
          <Tabs label={t('bases.tabs')} tabs={TABS.map((one) => ({ to: basePath(area.id, id, one), name: t(NAMES[one]), isShown: one === tab }))} />
          {tab === '' ? (
            <Documents {...of} />
          ) : part !== '' && !base.may.change ? (
            // known questions and measurements hold what stands in the documents
            <Notice>{t('bases.refused.questions', { owner: base.owner })}</Notice>
          ) : (
            <OpenPage key={`${tab}/${part}`} page={partOf(tab, part)} {...of} />
          )}
        </>
      )}
    </Page>
  )
}
