/** What reaches the person, by its four kinds, and where: in the app, on phones and computers, by email (EVR-1, the table at the top of the page). */
import { useTranslation } from 'react-i18next'
import type { PreferenceRow } from '../preferences'
import type { NotificationTypeInfo } from '../../notifications/catalogue'
import { KIND_CHANNELS, kindCell, kindChange, kindsOf } from './kinds'
import { KindSwitch } from './parts'

const HEADS = { in_app: 'web.notifications.preferences.inApp', push: 'web.notifications.preferences.push', email: 'web.notifications.preferences.email' } as const
const LABELS = { in_app: 'web.notifications.preferences.inAppOf', push: 'web.notifications.preferences.pushOf', email: 'web.notifications.preferences.emailOf' } as const

export interface KindsCardProps {
  id: string
  rows: readonly PreferenceRow[]
  types: readonly NotificationTypeInfo[]
  /** The names of the organisations with settings of their own for one of these types. */
  own: string | null
  onChange(changes: ReturnType<typeof kindChange>): void
}

export function KindsCard({ id, rows, types, own, onChange }: KindsCardProps) {
  const { t } = useTranslation()
  const some = `${id}-some`
  const kinds = kindsOf(types).map(({ kind, types: ofKind }) => ({ kind, cells: KIND_CHANNELS.map((channel) => ({ channel, cell: kindCell(rows, null, ofKind, channel) })) }))
  const hasSome = kinds.some(({ cells }) => cells.some(({ cell }) => cell.value === 'some'))
  return (
    <div className="@container flex min-w-0 flex-col rounded-lg border border-border bg-raised px-2 py-2 shadow-lift-1 sm:px-3" data-push-kinds="">
      {/* On a narrow phone, and with large letters, the name of a kind stands above its three switches */}
      <table className="w-full border-collapse text-start text-label-sm @max-[19rem]:block [&_:is(thead,tbody)]:@max-[19rem]:block [&_tr]:@max-[19rem]:flex [&_tr]:@max-[19rem]:flex-wrap" aria-label={t('web.notifications.push.kinds.name')}>
        <thead>
          <tr className="border-b border-border text-muted-foreground">
            <th scope="col" className="px-2 py-2.5 text-start font-medium @max-[19rem]:w-full @max-[19rem]:pb-0">{t('web.notifications.push.kinds.what')}</th>
            {KIND_CHANNELS.map((channel) => <th key={channel} scope="col" className="w-[4.5rem] px-1 py-2.5 text-center font-medium sm:w-28 sm:px-2 @max-[19rem]:w-auto @max-[19rem]:min-w-0 @max-[19rem]:flex-1 @max-[19rem]:basis-0">{t(HEADS[channel])}</th>)}
          </tr>
        </thead>
        <tbody>
          {kinds.map(({ kind, cells }) => {
            const title = t(`web.notifications.push.kinds.${kind}`)
            return (
              <tr key={kind} className="border-b border-border/60 last:border-0" data-push-kind={kind}>
                <th scope="row" className="px-2 py-3.5 text-start font-semibold wrap-anywhere @max-[19rem]:w-full @max-[19rem]:pb-0">{title}</th>
                {cells.map(({ channel, cell }) => (
                  <td key={channel} className="px-1 py-3 text-center sm:px-2 @max-[19rem]:min-w-0 @max-[19rem]:flex-1 @max-[19rem]:basis-0">
                    <KindSwitch name={`${kind}:${channel}`} value={cell.value} label={t(LABELS[channel], { title })} describedBy={cell.value === 'some' ? some : undefined} onPress={() => onChange(kindChange(rows, null, cell, channel))} />
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
      {hasSome && <p id={some} className="px-2 pt-1 pb-2 text-label-sm text-secondary">{t('web.notifications.push.kinds.some')}</p>}
      {own && <p className="px-2 pt-1 pb-2 text-label-sm text-secondary" data-push-own="">{t('web.notifications.push.kinds.own', { orgs: own })}</p>}
    </div>
  )
}
