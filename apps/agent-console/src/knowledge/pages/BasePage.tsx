/** One knowledge base, in the parts that its tabs name. */
import type { ReactNode } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { useAnswer, usePlace, useTexts, type Shown } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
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
import { HowSearched } from './HowSearched.tsx'
import { Worse } from './KnownAnswers.tsx'
import { TestSearch } from './TestSearch.tsx'
import { Versions } from './Versions.tsx'
import { WhoMay } from './WhoMay.tsx'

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
const PARTS: Record<Tab, (of: OfBase) => ReactNode> = { '': Documents, how: HowSearched, test: TestSearch, who: WhoMay, versions: Versions }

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
  const Part = PARTS[tab]
  return (
    <Page title={visible(base?.title ?? id)} of={t('bases.title')} above={<BackToBases area={area.id} />} known={kept.shown} actions={state && <Pill tone={state.tone}>{state.text}</Pill>}>
      {base && (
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
          <Part area={area} me={me} base={base} known={known} kept={kept} part={part} />
        </>
      )}
    </Page>
  )
}
