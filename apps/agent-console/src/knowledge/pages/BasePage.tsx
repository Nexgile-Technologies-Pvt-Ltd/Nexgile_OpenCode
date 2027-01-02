/** One knowledge base, in the parts that its tabs name. */
import { type ComponentType, useEffect } from 'react'
import { type TextKey, withLateTexts } from '../../i18n/index.ts'
import { type AreaOfMe, isHere } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useAnswer, usePlace, useTexts, type Shown } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Tabs } from '../../ui/Tabs.tsx'
import { basePath, basesPath, isTab, sourcePath, type Tab, TABS } from '../address.ts'
import { type Kept, useKept } from '../kept.ts'
import { useBaseDesk } from '../use-base-desk.ts'
import { listOf, type OneBase, standsOutside, stateOf } from '../words.ts'
import { BackToBases } from './BackToBases.tsx'
import { BackToRelease } from './BackToRelease.tsx'
import { Decision } from './Decision.tsx'
import { StandsOutside } from './IndexPlace.tsx'
import { ReadBefore } from './ReadBefore.tsx'
import { Slow } from './Slow.tsx'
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

const NAMES: Record<Tab, TextKey> = { '': 'bases.tab.documents', sources: 'bases.tab.sources', how: 'bases.tab.how', test: 'bases.tab.test', facts: 'bases.tab.facts', map: 'bases.tab.map', who: 'bases.tab.who', versions: 'bases.tab.versions' }
/** Each part comes when somebody opens it, so none makes the others larger. */
const DOCUMENTS = { path: 'knowledge-bases/documents', load: async () => (await withLateTexts(import('./Documents.tsx'), 'bases', 'bases.adding', 'files', 'inside', 'sending')).Documents }
const SOURCES = { path: 'knowledge-bases/sources', load: async () => (await withLateTexts(import('./Sources.tsx'), 'bases', 'bases.sources', 'files', 'inside', 'sending')).Sources }
const HOW = { path: 'knowledge-bases/how', load: async () => (await withLateTexts(import('./HowSearched.tsx'), 'bases', 'bases.age', 'bases.test', 'files', 'inbox.field', 'inside', 'pieces', 'sending')).HowSearched }
const TEST = { path: 'knowledge-bases/test', load: async () => (await withLateTexts(import('./TestSearch.tsx'), 'bases', 'bases.age', 'bases.test', 'documents', 'files', 'inbox.field', 'inbox.files', 'inbox.values', 'inside', 'pieces', 'sending')).TestSearch }
const QUESTIONS = { path: 'knowledge-bases/questions', load: async () => (await withLateTexts(import('./KnownQuestions.tsx'), 'bases', 'bases.known', 'bases.measured', 'bases.test', 'files', 'inside', 'sending')).KnownQuestions }
const MEASUREMENT = { path: 'knowledge-bases/measurement', load: async () => (await withLateTexts(import('./OneMeasurement.tsx'), 'bases', 'bases.age', 'bases.known', 'bases.measured', 'bases.test', 'files', 'inbox.field', 'inside', 'pieces', 'sending')).OneMeasurement }
const FACTS = { path: 'knowledge-bases/facts', load: async () => (await withLateTexts(import('./Facts.tsx'), 'agents.stop', 'bases', 'bases.age', 'bases.facts', 'files', 'inbox.field', 'inside', 'sending')).Facts }
const FACT_PAGES: Readonly<Record<string, typeof FACTS>> = {
  waiting: { path: 'knowledge-bases/facts-waiting', load: async () => (await withLateTexts(import('./WaitingFacts.tsx'), 'bases', 'bases.facts', 'files', 'inside', 'sending')).WaitingFacts },
  names: { path: 'knowledge-bases/facts-names', load: async () => (await withLateTexts(import('./SameNames.tsx'), 'bases', 'bases.facts', 'files', 'inside', 'sending')).SameNames },
  kinds: { path: 'knowledge-bases/facts-kinds', load: async () => (await withLateTexts(import('./FactKinds.tsx'), 'bases', 'bases.facts', 'files', 'inside', 'sending')).FactKinds },
  graph: { path: 'knowledge-bases/facts-graph', load: async () => (await withLateTexts(import('./GraphOfFacts.tsx'), 'bases', 'bases.facts', 'bases.graph', 'changes', 'setting')).GraphOfFacts },
  changes: { path: 'knowledge-bases/facts-changes', load: async () => (await withLateTexts(import('./ChangedThere.tsx'), 'bases', 'bases.facts', 'bases.graph')).ChangedThere },
}
const MAP = { path: 'knowledge-bases/map', load: async () => (await withLateTexts(import('./FromTheMap.tsx'), 'bases', 'bases.map', 'files', 'inside', 'sending')).FromTheMap }
const WHO = { path: 'knowledge-bases/who', load: async () => (await withLateTexts(import('./WhoMay.tsx'), 'bases', 'bases.form', 'files', 'inside', 'sending')).WhoMay }
const VERSIONS = { path: 'knowledge-bases/versions', load: async () => (await withLateTexts(import('./Versions.tsx'), 'bases', 'bases.age', 'bases.test', 'files', 'inbox.field', 'inside', 'pieces', 'sending')).Versions }
const PARTS: Record<Tab, { path: string; load(): Promise<ComponentType<OfBase>> }> = { '': DOCUMENTS, sources: SOURCES, how: HOW, test: TEST, facts: FACTS, map: MAP, who: WHO, versions: VERSIONS }

/** The page of its own that stands behind the name of the tab, for `questions`, the number of a measurement, or what belongs to the facts. */
const partOf = (tab: Tab, part: string) => (tab === 'facts' ? (FACT_PAGES[part] ?? FACTS) : tab !== 'test' || part === '' ? PARTS[tab] : part === 'questions' ? QUESTIONS : MEASUREMENT)

/** The facts are read out of documents that the Runtime keeps itself, and are for whoever may do something with them. */
const hasFacts = (area: AreaOfMe, base: OneBase): boolean => isHere({ feature: 'knowledge_facts' }, area) && !standsOutside(base) && (base.may.search || base.may.change)

/** A search that knows customers is a part of questions over several sources. An index of the company keeps nothing that could say whom a document names. */
const hasMap = (area: AreaOfMe, base: OneBase): boolean => isHere({ feature: 'across' }, area) && !standsOutside(base) && (base.may.search || base.may.change)

export function BasePage({ area, me, id, tab, part }: { area: AreaOfMe; me: string; id: string; tab: string; part: string }) {
  const texts = useTexts()
  const { t, language } = texts
  usePlace()
  const known = useAnswer('knowledge_bases.get', { params: { area: area.id, base: id } }, { every: (last) => (last?.state === 'reads' ? 3_000 : 30_000) })
  const { adding } = useBaseDesk(area.id, id, me)
  const kept = useKept(known)
  // the documents are what most people come for: their page is on its way while the Runtime still answers about the base
  useEffect(() => {
    if (tab === '') void DOCUMENTS.load().catch(() => {})
  }, [tab])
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
    <Page part={`${tab}/${part}`} title={visible(base?.title ?? id)} of={t('bases.title')} open={tab === '' ? null : t(NAMES[tab])} above={<BackToBases area={area.id} />} known={kept.shown} actions={state && <Actions area={area.id} base={base} tab={tab} part={part} state={state} />}>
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
          <BackToRelease area={area.id} base={base} />
          {base.latest > base.inUse && base.state === 'waits' && <Decision area={area} base={base} known={known} />}
          {base.worse && tab !== 'test' && (
            <div className="mt-3 mb-4">
              <Worse area={area.id} base={base.id} worse={base.worse} />
            </div>
          )}
          {base.withoutDays !== null && (
            <div className="mt-3 mb-4">
              <Notice kind="bad" title={t('bases.withoutDays', { field: visible(base.withoutDays) })}>
                <p>{t('bases.withoutDays.more', { tab: t('bases.tab.how') })}</p>
              </Notice>
            </div>
          )}
          {base.slow && (
            <div className="mt-3 mb-4">
              <Slow slow={base.slow} timeZone={base.timeZone} />
            </div>
          )}
          {!!base.readBefore && tab !== 'how' && (
            <div className="mt-3 mb-4">
              <ReadBefore area={area.id} base={base.id} count={base.readBefore} />
            </div>
          )}
          <Tabs label={t('bases.tabs')} tabs={TABS.filter((one) => one === tab || (one === 'sources' ? base.may.change : one === 'facts' ? hasFacts(area, base) : one === 'map' ? hasMap(area, base) : one !== 'versions' || !standsOutside(base) || base.latest > 0)).map((one) => ({ to: basePath(area.id, id, one), name: t(NAMES[one]), isShown: one === tab }))} />
          {standsOutside(base) && (tab === '' || (tab === 'versions' && base.latest === 0)) ? (
            <StandsOutside area={area} base={base} />
          ) : standsOutside(base) && tab === 'test' && part !== '' ? (
            <StandsOutside area={area} base={base}>{t('bases.outside.questions')}</StandsOutside>
          ) : standsOutside(base) && tab === 'map' ? (
            <StandsOutside area={area} base={base}>{t('bases.outside.map')}</StandsOutside>
          ) : standsOutside(base) && tab === 'facts' ? (
            <StandsOutside area={area} base={base}>{t('bases.outside.facts')}</StandsOutside>
          ) : ((tab === 'facts' && isHere({ feature: 'knowledge_facts' }, area)) || (tab === 'map' && isHere({ feature: 'across' }, area))) && !base.may.search && !base.may.change ? (
            <Notice>{t('bases.documents.notYours', { roles: listOf(language, [base.owner, ...base.editors, ...base.searchers]) })}</Notice>
          ) : tab === 'test' && part !== '' && !base.may.change ? (
            // known questions and measurements hold what stands in the documents
            <Notice>{t('bases.refused.questions', { owner: base.owner })}</Notice>
          ) : (
            <OpenPage key={`${tab}/${part}`} page={partOf(tab, part)} {...of} />
          )}
          <AreaClock timeZone={base.timeZone} />
        </>
      )}
    </Page>
  )
}

/** How the base stands, and on its sources what somebody comes for: more documents, or another place from which they come. An empty one names that place too, beside its files. */
function Actions({ area, base, tab, part, state: { tone, text } }: { area: string; base: OneBase; tab: Tab; part: string; state: ReturnType<typeof stateOf> }) {
  const { t } = useTexts()
  const pill = <Pill tone={tone}>{text}</Pill>
  const isEmpty = tab === '' && base.latest === 0
  if ((tab !== 'sources' && !isEmpty) || part !== '' || standsOutside(base)) return pill
  return (
    <div className="flex flex-wrap items-center gap-2">
      {pill}
      {base.may.change && !isEmpty && <LinkButton to={basePath(area, base.id)}>{t('bases.add')}</LinkButton>}
      {base.may.set && (
        <LinkButton look={isEmpty ? 'usual' : 'main'} to={sourcePath(area, base.id, 'new')}>
          <Icon name="plus" className="size-4" />
          {t('bases.addSource')}
        </LinkButton>
      )}
    </div>
  )
}
