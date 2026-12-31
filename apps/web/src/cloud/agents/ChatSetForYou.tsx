/** "Set for you" (docs/cloud/home.md): what the platform sets for a new chat, in four lines, and the fields to change it. */
import { useId, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleDollarSign, Clock, Gauge, LockKeyhole, type LucideIcon } from 'lucide-react'
import { RESOURCE_CLASS_NAMES, type Workspace } from '@nexgile/platform-client'
import { zoneName } from '../../format'
import { hostNameKey } from '../../shell/git-host-name'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { newWorkspacePath } from './agents-model'
import type { ChatSettings } from './chat-start'
import { LIMIT_CHOICES, limitText, townOf } from './chat-settings'
import { timeZoneChoices } from './new-workspace'
import type { ChatRepository } from './repository-search'
import { cardsAt, placeOf, useWorkspacePlaces } from './workspace-places'
import { SIZE_NAME_KEYS, sizeOptions } from './workspace-settings'
import type { AgentsClient } from './workspaces-store'
import './chat-parts.css'

export function ChatSetForYou({ orgId, orgSlug, repository, existing, settings, onChange, client = platform }: {
  orgId: string
  orgSlug: string
  repository: ChatRepository | null
  /** The workspace the chat goes on in; null when one is made. Its size and time zone are its own. */
  existing: Pick<Workspace, 'name' | 'resourceClass' | 'timeZone'> | null
  settings: ChatSettings
  onChange(settings: ChatSettings): void
  client?: AgentsClient
}) {
  const { t } = useTranslation()
  const id = useId()
  const [open, setOpen] = useState(false)
  const zones = useMemo(() => timeZoneChoices(settings.timeZone), [settings.timeZone])
  // The personal workspace is made with the size and the time zone the platform knows, so there is nothing to choose
  const fixed = existing !== null || repository === null
  const size = existing?.resourceClass ?? settings.size
  const places = useWorkspacePlaces(client, orgId, open && !fixed, { repositoryIds: repository ? [repository.id] : [] }, settings.size)
  const zone = existing?.timeZone ?? settings.timeZone
  const limit = settings.limitUsd === null ? t('cloud.start.set.noLimit') : limitText(settings.limitUsd)
  const line = (key: string, Icon: LucideIcon, name: string, value: string, field?: { control(id: string): ReactNode }) => (
    <div key={key} data-set={key}>
      <dt><Icon aria-hidden="true" className="size-4 shrink-0" />{open && field ? <label htmlFor={`${id}-${key}`}>{name}</label> : name}</dt>
      <dd>{open && field ? field.control(`${id}-${key}`) : value}</dd>
    </div>
  )
  return (
    <section aria-labelledby={`${id}-title`} className="chat-set" data-chat-set="">
      <h2 id={`${id}-title`}>{t('cloud.start.set.title')}</h2>
      <dl>
        {line('workspace', LockKeyhole, t('cloud.start.set.workspace'), existing ? t('cloud.start.set.yours') : t('cloud.start.set.made'))}
        {line('size', Gauge, t('cloud.workspace.size.label'), t(SIZE_NAME_KEYS[size]), fixed ? undefined : {
          control: field => (
            <select id={field} value={settings.size} onChange={event => onChange({ ...settings, size: RESOURCE_CLASS_NAMES.find(one => one === event.target.value) ?? settings.size })}>
              {sizeOptions(t, { disk: false, cards: cardsAt(places, placeOf(places.items, null)), has: settings.size }).map(one => <option key={one.value} value={one.value}>{one.label}</option>)}
            </select>
          ),
        })}
        {line('zone', Clock, t('cloud.newWorkspace.timeZone.label'), townOf(zone), fixed ? undefined : {
          control: field => (
            <select id={field} value={settings.timeZone} onChange={event => onChange({ ...settings, timeZone: event.target.value })}>
              {zones.map(one => <option key={one} value={one}>{zoneName(one)}</option>)}
            </select>
          ),
        })}
        {line('limit', CircleDollarSign, t('cloud.start.set.limit'), limit, {
          control: field => (
            <select id={field} value={String(settings.limitUsd)} onChange={event => onChange({ ...settings, limitUsd: LIMIT_CHOICES.find(one => String(one) === event.target.value) ?? null })}>
              {LIMIT_CHOICES.map(one => <option key={String(one)} value={String(one)}>{one === null ? t('cloud.start.set.noLimit') : limitText(one)}</option>)}
            </select>
          ),
        })}
      </dl>
      <p className="chat-note">
        {repository ? t(repository.provider === 'import' ? 'cloud.start.set.uploadStays' : 'cloud.start.set.codeStays', { host: t(hostNameKey(repository.provider)) }) : t('cloud.start.set.limitDoes')}
        {' '}
        <button type="button" onClick={() => setOpen(now => !now)} aria-expanded={open} data-chat-set-change="">{open ? t('cloud.start.set.done') : t('cloud.start.set.change')}</button>
      </p>
      {open && repository && !existing && (
        <p className="chat-note"><ShellLink href={newWorkspacePath(orgSlug, { repository: repository.fullName })} className="font-medium underline">{t('cloud.start.set.several')}</ShellLink></p>
      )}
    </section>
  )
}
