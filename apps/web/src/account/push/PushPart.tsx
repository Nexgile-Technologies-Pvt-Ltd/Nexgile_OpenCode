/**
 * The top of the Notifications page while messages on phones and computers are open for the person (EVR-1, the switch `cloud.push`):
 * what reaches them and where, quiet hours, what a message shows, their devices, and how the app gets onto a phone. The settings here are
 * the person's own for all their organisations; one organisation is set apart in the part below, as before.
 */
import { useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { ShellSession } from '../../shell/session'
import { formatList } from '../../format'
import type { NotificationTypeInfo } from '../../notifications/catalogue'
import { deviceIs } from '../../push/device'
import { install, installState, onInstallChange } from '../../push/install'
import type { PushSnapshot } from '../../push/store'
import { pushStore } from '../../push/runtime'
import { everySpaceWording } from '../../shell/space-wording'
import { spaceName } from '../../shell/spaces'
import type { PreferencesStore, PreferencesSnapshot } from '../preferences'
import { DevicesCard } from './DevicesCard'
import { InstallCard } from './InstallCard'
import { KindsCard } from './KindsCard'
import { QuietCard, ShowsCard } from './QuietCard'

export function PushPart({ id, snap, memberships, types, preferences, rows, saved }: { id: string; snap: PushSnapshot; memberships: ShellSession['memberships']; types: readonly NotificationTypeInfo[]; preferences: PreferencesStore; rows: PreferencesSnapshot['rows']; saved: boolean }) {
  const { t } = useTranslation()
  const installing = useSyncExternalStore(onInstallChange, installState, installState)
  const { settings, orgs } = snap.state!
  const device = deviceIs(navigator)
  const names = (orgIds: readonly string[]) => formatList(memberships.filter((m) => orgIds.includes(m.orgId)).map((m) => spaceName(m, t)))
  const kinds = new Set(types.filter((info) => info.push).map((info) => info.type))
  const own = [...new Set(rows.flatMap((row) => (row.orgId && kinds.has(row.type) ? [row.orgId] : [])))]
  return (
    <div className="flex min-w-0 flex-col gap-4 sm:gap-5" data-push-part="">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 items-center justify-between gap-3">
          <h2 id={`${id}-push`} className="text-2xl font-semibold tracking-tight">{t('web.notifications.preferences.heading')}</h2>
          <span role="status" data-press-result="" className="text-label-sm font-medium text-accent" data-push-saved={saved ? '' : undefined}>{saved ? t('web.notifications.preferences.saved') : ''}</span>
        </div>
        <p className="text-label text-secondary">{t('web.notifications.push.intro')}</p>
      </div>
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <KindsCard id={`${id}-kinds`} rows={rows} types={types} own={own.length > 0 ? names(own) : null} onChange={(changes) => preferences.setAll(changes)} />
          {settings && <QuietCard settings={settings} onSave={(patch) => void pushStore.saveSettings(patch)} />}
          {settings && <ShowsCard shows={settings.shows} limits={orgs.map((o) => o.shows)} limited={names(orgs.filter((o) => o.shows === 'waits').map((o) => o.orgId))} wording={everySpaceWording(memberships)} onSave={(patch) => void pushStore.saveSettings(patch)} />}
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <DevicesCard snap={snap} device={device} onAllow={() => void pushStore.allow()} onTry={(one) => void pushStore.try(one)} onEnd={(one) => void pushStore.end(one)} />
          <InstallCard state={installing} device={device} onInstall={() => void install()} />
        </div>
      </div>
    </div>
  )
}
