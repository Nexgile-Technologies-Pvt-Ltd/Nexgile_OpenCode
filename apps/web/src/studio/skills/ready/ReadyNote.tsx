/** Above a project (BLD-6): its copies of ready skills that have a newer version. Nothing changes before a person has compared it and takes it. */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Sparkles } from 'lucide-react'
import { usePageSearch } from '@nexgile/ui/page-search'
import { formatNumber } from '../../../format'
import { SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../../pages/page-parts'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { ShellLink } from '../../../shell/ShellLink'
import { useRead } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { studioNewerReadyPath } from '../../paths'
import { ownWords } from './ready-words'

/** Copies that have a line of their own. */
const LINES = 3

export function ReadyNote({ client, projectId, version }: { client: StudioClient; projectId: string; /** The newest one: another version can have other copies. */ version: number }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const read = useCallback((signal: AbortSignal) => client.call('studio.readySkills.inProject', { params: { orgId, projectId } }, { signal }), [client, orgId, projectId, version]) // eslint-disable-line react-hooks/exhaustive-deps -- another version of the project can have other copies
  const { value } = useRead(read)
  const [isPutOff, setIsPutOff] = useState(false)
  const [isAsked, setIsWhole] = useState(false)
  const isWhole = usePageSearch() || isAsked
  // Nobody misses this note when it could not be read: the project works as before
  const older = value?.copies.filter(({ newer }) => newer !== null) ?? []
  if (older.length === 0 || isPutOff) return null
  return (
    <section aria-label={t('studio.skills.ready.note.label')} className="flex min-w-0 shrink-0 flex-wrap items-start gap-x-4 gap-y-2 border-b border-border bg-accent-tint px-4 py-3 text-label-sm sm:px-8" data-ready-note={older.length}>
      <Sparkles aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" />
      <div className="flex min-w-0 flex-1 basis-72 flex-col gap-1">
        <p className="font-medium">{t('studio.skills.ready.note.title', { count: older.length, number: formatNumber(older.length) })}</p>
        <ul role="list" className="flex min-w-0 flex-col gap-1">
          {older.slice(0, isWhole ? older.length : LINES).map(({ name, readyId, version: of, newer, own }) => (
            <li key={name} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1" data-ready-note-of={name}>
              <span className="min-w-0 wrap-anywhere"><bdi className="font-medium">{name}</bdi>: {t('studio.skills.ready.copy.newer', { newer, version: of })}{ownWords(t, own) !== null && ` ${ownWords(t, own)}`}.</span>
              <ShellLink href={studioNewerReadyPath(slug, readyId, { in: 'project', projectId, name })} aria-label={t('studio.skills.ready.note.differenceOf', { name })} className={`${SECONDARY_BUTTON_CLASS} inline-flex items-center`} data-ready-note-look="">{t('studio.skills.ready.copy.difference')}</ShellLink>
            </li>
          ))}
        </ul>
        {!isWhole && older.length > LINES && <button type="button" onClick={() => setIsWhole(true)} className="min-h-8 self-start rounded-sm font-medium text-accent outline-none focus-visible:ring-2 focus-visible:ring-accent" data-ready-note-more="">{t('studio.asFile.more', { count: older.length - LINES, number: formatNumber(older.length - LINES) })}</button>}
      </div>
      <SecondaryButton onClick={() => setIsPutOff(true)} data-ready-note-later="">{t('studio.store.newer.later')}</SecondaryButton>
    </section>
  )
}
