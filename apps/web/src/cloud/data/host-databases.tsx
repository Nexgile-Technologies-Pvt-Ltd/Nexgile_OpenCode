/**
 * What the web host adds to a workspace for the databases that its chats ask, behind `cloud.data_agent`: the view **Data** beside a chat (WIS-4,
 * docs/cloud/data-connections.md), the buttons of an answer, and the pages that people kept (WIS-5, docs/cloud/data-questions.md). Their code loads when it is needed.
 * With `cloud.company_map` the entries on a card can be pressed on, and the map is searched while somebody types (USE-1).
 */
import { lazy, Suspense, useEffect, useSyncExternalStore, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { COMPANY_MAP_WORD_LIMITS } from '@nexgile/platform-client'
import { i18n } from '@nexgile/shared/i18n'
import type { HostDatabases } from '@/host/types'
import { withCoworkStrings } from '../../app-strings'
import { useSetFlag } from '../../shell/flags'
import type { DataAnswerEntryProps } from '@nexgile/ui/data-answer'
import type { DataPlace } from './DataPanel'
import { createDatabaseStore } from './data-store'
import { FromTheMap } from './from-the-map'

const DataPanel = lazy(withCoworkStrings(i18n, () => import('./DataPanel')))
const AnswerActions = lazy(withCoworkStrings(i18n, () => import('./AnswerActions')))
const KeptPage = lazy(withCoworkStrings(i18n, () => import('./KeptPage')))

function Loading() {
  const { t } = useTranslation()
  return <p role="status" className="text-label-sm text-secondary">{t('web.shell.loading')}</p>
}

export function hostDatabases({ mayAsk, ...place }: DataPlace & { /** Whether this person's role lets them ask at all. */ mayAsk: boolean }): HostDatabases {
  const store = createDatabaseStore(place)
  function MapEntry(props: DataAnswerEntryProps) {
    return <Suspense fallback={<Loading />}><FromTheMap show="entry" place={place} {...props} /></Suspense>
  }
  const findInMap = async (words: string) => (await place.client.call('companyMapWords.offered', { params: { orgId: place.orgId }, query: { words: words.slice(0, COMPANY_MAP_WORD_LIMITS.typedChars) } })).items
  return {
    look: async () => mayAsk && ((await store.load())?.length ?? 0) > 0,
    useIsOffered() {
      const isOn = useSetFlag('cloud.data_agent', place.orgId) && mayAsk
      const known = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
      const isUnread = isOn && known === null
      useEffect(() => { if (isUnread) void store.load() }, [isUnread])
      return isOn && known !== null && known.length > 0
    },
    Panel: function Databases(props: ComponentProps<HostDatabases['Panel']>) {
      return <Suspense fallback={<Loading />}><DataPanel key={props.sessionId} place={place} store={store} {...props} /></Suspense>
    },
    // the card shows its file and its statement meanwhile, so nothing is said about the wait
    AnswerActions: function OfAnAnswer(props: ComponentProps<HostDatabases['AnswerActions']>) {
      return <Suspense fallback={null}><AnswerActions place={place} {...props} /></Suspense>
    },
    useMapSearch: () => (useSetFlag('cloud.company_map', place.orgId) && mayAsk ? findInMap : null),
    useMapEntry: () => (useSetFlag('cloud.company_map', place.orgId) ? MapEntry : null),
    KeptPage: function Kept(props: ComponentProps<HostDatabases['KeptPage']>) {
      return <Suspense fallback={<Loading />}><KeptPage key={props.pageId} place={place} {...props} /></Suspense>
    },
  }
}
