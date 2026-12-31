/** Small pieces the History panel, the preview, the compare view and the project timeline share (SPC-06 step 6). */
import { dateTimeFormat } from '../../format'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import type { DocumentVersionSummary } from '@nexgile/platform-client'
import { formatDate, formatShortDateTime } from '../../settings/format'
import { ShellLink } from '../components/parts'
import { askPath, skillProposalPath } from '../paths'
import { authorNames, initialsOf, KIND_KEYS, takenOverWords, versionSourceBadges, versionTitle } from './history-model'

/** "14:05" in the person's language and time zone. */
export function formatTime(iso: string, locale: string): string {
  return dateTimeFormat(locale, { timeStyle: 'short' }).format(new Date(iso))
}

/** The time formats of the person's language: a time, a date and time, a day (`YYYY-MM-DD`). */
export function useVersionTimes() {
  const { i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const time = useCallback((iso: string) => formatTime(iso, locale), [locale])
  const dateTime = useCallback((iso: string) => formatShortDateTime(iso, locale) ?? iso, [locale])
  const day = useCallback((ymd: string) => formatDate(`${ymd}T12:00:00`, locale) ?? ymd, [locale])
  return { time, dateTime, day }
}

/** A version's name, else "Automatic version, 14:05". */
export function useVersionTitle() {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  return useCallback((v: Pick<DocumentVersionSummary, 'name' | 'kind' | 'createdAt'>) => versionTitle(v, t, dateTime), [t, dateTime])
}

export function KindBadge({ kind }: { kind: DocumentVersionSummary['kind'] }) {
  const { t } = useTranslation()
  return (
    <span className="shrink-0 rounded border border-border px-1 text-label-sm" data-version-kind={kind}>
      {t(KIND_KEYS[kind])}
    </span>
  )
}

function SourceBadges({ sources }: { sources: readonly string[] }) {
  const { t } = useTranslation()
  if (sources.length === 0) return null
  return (
    <span className="flex flex-wrap gap-1">
      {versionSourceBadges(sources, t).map((b) => (
        <span key={b.source} className="rounded border border-border bg-foreground/[0.04] px-1 text-label-sm font-medium" data-source-badge={b.source}>
          {b.label}
        </span>
      ))}
    </span>
  )
}

/**
 * AGT-2.4: the reader's own Ask the agent chats whose suggestions the version took in, each opening on the project's
 * Agent page ("Open the chat", or "Chat 1", "Chat 2" for several). Nobody else's chats are named (the API leaves them
 * out). LRN-5: the proposal of **Improve our skills** that a version of a skill was made or taken back with.
 */
export function VersionChats({ version, orgSlug, projectKey }: { version: Pick<DocumentVersionSummary, 'agentChats' | 'skillProposalId'>; orgSlug: string; projectKey: string }) {
  const { t } = useTranslation()
  const chats = version.agentChats ?? []
  const proposal = version.skillProposalId
  if (chats.length === 0 && !proposal) return null
  const one = chats.length === 1
  return (
    <>
      {proposal && (
        <ShellLink href={skillProposalPath(orgSlug, projectKey, proposal)} className="text-label-sm underline underline-offset-2" data-history-proposal={proposal}>
          {t('specs.versions.proposal')}
        </ShellLink>
      )}
      {chats.map((id, i) => (
        <ShellLink
          key={id}
          href={`${askPath(orgSlug, projectKey)}?chat=${encodeURIComponent(id)}`}
          className="text-label-sm underline underline-offset-2"
          aria-label={one ? t('specs.versions.chat.label') : t('specs.versions.chat.labelN', { n: i + 1 })}
          data-history-chat={id}
        >
          {one ? t('specs.versions.chat.open') : t('specs.versions.chat.openN', { n: i + 1 })}
        </ShellLink>
      ))}
    </>
  )
}

/** Whose changes a version holds; of a page that arrived with the agent's text (BIG-2), who wrote it and who took it over, in words. */
export function VersionBy({ version }: { version: Pick<DocumentVersionSummary, 'authors' | 'sources' | 'revision' | 'createdBy' | 'createdByName' | 'takenWith'> }) {
  const { t, i18n } = useTranslation()
  const taken = takenOverWords(version, t, i18n.language || 'en')
  if (taken !== null) return <span className="min-w-0 text-label-sm wrap-anywhere" dir="auto" data-version-taken-over="">{taken}</span>
  return (
    <>
      <Authors version={version} />
      <SourceBadges sources={version.sources} />
    </>
  )
}

/** The people of a version: up to three initials, then "+2"; the names are read out and shown on hover. */
function Authors({ version }: { version: Pick<DocumentVersionSummary, 'authors'> }) {
  const { t } = useTranslation()
  const names = authorNames(version, t)
  if (names.length === 0) return null
  const shown = names.slice(0, 3)
  const more = names.length - shown.length
  return (
    <span className="flex items-center" role="img" aria-label={t('specs.versions.authors', { names: names.join(', ') })} title={names.join(', ')} data-version-authors={names.length}>
      {shown.map((name, i) => (
        <span key={`${name}:${i}`} aria-hidden="true" className="-ml-1 first:ml-0 inline-flex h-5 w-5 items-center justify-center rounded-full border border-background bg-foreground/15 text-[0.625rem] font-medium text-foreground">
          {initialsOf(name)}
        </span>
      ))}
      {more > 0 && <span aria-hidden="true" className="ml-1 text-label-sm text-foreground/70">+{more}</span>}
    </span>
  )
}
