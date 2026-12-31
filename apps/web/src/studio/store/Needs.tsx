/** What a project needs before it works for real (#1775): business systems, models and people. */
import { useTranslation } from 'react-i18next'
import { Bot, Plug, UserRound } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioStoreSummary } from '@nexgile/platform-client'

const KINDS: Readonly<Record<string, string>> = {
  http: 'studio.store.connection.http', mcp: 'studio.store.connection.mcp', sql: 'studio.store.connection.sql', sharepoint: 'studio.store.connection.sharepoint',
  servicenow: 'studio.store.connection.servicenow', worker: 'studio.store.connection.worker', app: 'studio.store.connection.app', a2a: 'studio.store.connection.a2a', knowledge: 'studio.store.connection.knowledge', web: 'studio.store.connection.web',
  sftp: 'studio.store.connection.sftp', git: 'studio.store.connection.git',
}

export function NeedsList({ needs: { connections, models, roles } }: { needs: StudioStoreSummary['needs'] }) {
  const { t } = useTranslation()
  const lines = [
    ...connections.map(({ name, title, kind }) => ({ key: `connection ${name}`, icon: Plug, text: written(title), about: `${KINDS[kind] ? t(KINDS[kind]) : kind}. ${t('studio.store.needs.named', { name })}` })),
    ...models.map(({ name, description }) => ({ key: `model ${name}`, icon: Bot, text: t('studio.store.needs.model', { name }), about: written(description) })),
    ...(roles.length > 0 ? [{ key: 'roles', icon: UserRound, text: t('studio.store.needs.people', { count: roles.length }), about: roles.join(', ') }] : []),
  ]
  if (lines.length === 0) return <p className="text-label-sm" data-store-needs="0">{t('studio.store.needs.nothing')}</p>
  return (
    <ul role="list" className="flex min-w-0 flex-col gap-2.5 text-label-sm" data-store-needs={lines.length}>
      {lines.map(({ key, icon: Icon, text, about }) => (
        <li key={key} className="flex min-w-0 items-start gap-2.5" data-store-need={key}>
          <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" />
          <div className="min-w-0">
            <p dir="auto" className="font-medium wrap-anywhere">{text}</p>
            {about && <p dir="auto" className="text-secondary wrap-anywhere">{about}</p>}
          </div>
        </li>
      ))}
    </ul>
  )
}
