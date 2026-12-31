/**
 * What the web host adds to a workspace for the databases that its chats ask (WIS-4, docs/cloud/data-connections.md): the view **Data** beside a chat, behind
 * `cloud.data_agent`. The code of the panel loads when it is opened.
 */
import { lazy, Suspense, useEffect, useSyncExternalStore, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { i18n } from '@nexgile/shared/i18n'
import type { HostDatabases } from '@/host/types'
import { withCoworkStrings } from '../../app-strings'
import { useSetFlag } from '../../shell/flags'
import type { DataPlace } from './DataPanel'
import { createDatabaseStore } from './data-store'

const DataPanel = lazy(withCoworkStrings(i18n, () => import('./DataPanel')))

export function hostDatabases({ mayAsk, ...place }: DataPlace & { /** Whether this person's role lets them ask at all. */ mayAsk: boolean }): HostDatabases {
  const store = createDatabaseStore(place)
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
      const { t } = useTranslation()
      return <Suspense fallback={<p role="status" className="text-label-sm text-secondary">{t('web.shell.loading')}</p>}><DataPanel key={props.sessionId} place={place} store={store} {...props} /></Suspense>
    },
  }
}
