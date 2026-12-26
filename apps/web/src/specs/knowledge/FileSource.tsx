/**
 * SRC-1: where a knowledge file comes from, on the Knowledge page and in a search hit: the source's name, when the
 * original was changed there, **Open the original** (a new tab, no referrer, `https` only), and in words when the
 * original is no longer at the source (the copy here stays readable; since when and why is FileWithdrawn.tsx's). People who may change files also read why the
 * page has no rename or replace for it. A source of a kind this page does not know reads the same: by its name.
 * SRC-3: and who changed it there, when the source says.
 * SRC-19: a copy whose original is gone says on which day the source's rule deletes it.
 * SRC-2: a file that came through a connection names it, and says when that connection was removed.
 * SRC-8: with its tenant or address, so files of the same name from two connections of one kind are told apart.
 */
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import type { KnowledgeFileSource, KnowledgeHit } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { serverNow } from '../../server-clock'
import { formatShortDateTime } from '../../settings/format'
import { WithdrawnBadge, WithdrawnReason } from './FileWithdrawn'
import { originalHref } from './model'
import { throughWords } from './sharing-model'

/** The link to the original; nothing without an `https` address. */
export function OriginalLink({ name, url }: { name: string; url: string | null | undefined }) {
  const { t } = useTranslation()
  const href = originalHref(url)
  if (!href) return null
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer nofollow"
      referrerPolicy="no-referrer"
      aria-label={t('specs.knowledge.source.openOf', { name })}
      className="inline-flex min-h-6 items-center gap-1 rounded text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      data-knowledge-original=""
    >
      {t('specs.knowledge.source.open')}
      <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
    </a>
  )
}

const CHIP = 'inline-flex shrink-0 items-center rounded-full border border-border px-2 py-0.5 text-label-sm text-foreground'

/** SRC-9: since when the source lets us in no more, so nobody can check the file or who may read it. */
function NotCheckedSince({ since }: { since: string }) {
  const { t } = useTranslation()
  return <span className={CHIP} data-knowledge-not-checked-since={since}>{t('specs.knowledge.source.notCheckedSince', { date: formatDate(since) })}</span>
}

/** The words that the original is gone, of a file that says nothing more about it (`specs.knowledge_withdrawals` off). */
function Withdrawn() {
  const { t } = useTranslation()
  return <span className={CHIP} data-knowledge-source-withdrawn="">{t('specs.knowledge.source.withdrawn')}</span>
}

/** Under a file's name on the Knowledge page; nothing for a file without a source. `openedElsewhere`: only its text is kept, and OpenAtSource.tsx leads to it (SRC-11). */
export function FileSource({ name, source, withdrawn = false, openedElsewhere = false, canManage, locale, now = serverNow() }: { name: string; source: KnowledgeFileSource | null; withdrawn?: boolean; openedElsewhere?: boolean; canManage: boolean; locale: string; now?: number }) {
  const { t } = useTranslation()
  if (!source) return null
  const through = throughWords(source)
  const when = source.modifiedAt ? formatShortDateTime(source.modifiedAt, locale) : null
  const from =
    when && source.modifiedBy
      ? t('specs.knowledge.source.fromChangedBy', { source: source.name, when, who: source.modifiedBy })
      : when
        ? t('specs.knowledge.source.fromChanged', { source: source.name, when })
        : t('specs.knowledge.source.from', { source: source.name })
  return (
    <div className="flex flex-col gap-1 text-label-sm text-foreground/70" data-knowledge-source={source.kind}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="min-w-0 break-words" data-knowledge-source-from="">
          {from}
        </span>
        {through && <span className="min-w-0 break-words" data-knowledge-source-connection="">{t(through.key, through.values)}</span>}
        {source.state === 'withdrawn' && !withdrawn && <Withdrawn />}
        {source.notCheckedSince && <NotCheckedSince since={source.notCheckedSince} />}
        {source.disconnected && <span className={CHIP} data-knowledge-source-disconnected="">{t('specs.knowledge.source.disconnected')}</span>}
        {openedElsewhere ? <span data-knowledge-text-only="">{t('specs.knowledge.originals.file.textOnly')}</span> : <OriginalLink name={name} url={source.url} />}
      </div>
      {canManage && (
        <p data-knowledge-source-managed="">{t(source.deletesAt ? 'specs.knowledge.source.managed' : source.state === 'withdrawn' || source.disconnected ? 'specs.knowledge.source.managedWithdrawn' : 'specs.knowledge.source.managed')}</p>
      )}
      {source.deletesAt && (
        <p className="text-foreground" data-knowledge-source-deletes={source.deletesAt}>
          {Date.parse(source.deletesAt) > now ? t('specs.knowledge.removal.file.deletesAt', { when: formatShortDateTime(source.deletesAt, locale) ?? '' }) : t('specs.knowledge.removal.file.deletesSoon')}
        </p>
      )}
    </div>
  )
}

/** The same in a search hit, in one line; of an uploaded file that a person marked, that it was withdrawn (TRC-3). */
export function HitSource({ hit }: { hit: Pick<KnowledgeHit, 'name' | 'sourceName' | 'sourceUrl' | 'sourceState' | 'sourceConnection' | 'withdrawn' | 'notCheckedSince'> }) {
  const { t } = useTranslation()
  if (hit.sourceName === undefined && !hit.withdrawn && !hit.notCheckedSince) return null
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-label-sm text-foreground/70" data-knowledge-hit-source="">
      {hit.sourceName !== undefined && <span className="min-w-0 break-words">{t('specs.knowledge.source.from', { source: hit.sourceName })}</span>}
      {hit.sourceConnection !== undefined && <span className="min-w-0 break-words" data-knowledge-hit-connection="">{t('specs.knowledge.source.through', { connection: hit.sourceConnection })}</span>}
      {hit.withdrawn ? (
        <>
          <WithdrawnBadge mark={hit.withdrawn} />
          <WithdrawnReason mark={hit.withdrawn} />
        </>
      ) : (
        hit.sourceState === 'withdrawn' && <Withdrawn />
      )}
      {hit.notCheckedSince && <NotCheckedSince since={hit.notCheckedSince} />}
      <OriginalLink name={hit.name} url={hit.sourceUrl} />
    </span>
  )
}
