/**
 * The other place of a finding: on its card a link beside the kind (RVW-2), and in the open thread its own words below those of this page (WLK-2),
 * so that whoever decides reads both sides and opens each where it stands.
 */
import { useTranslation } from 'react-i18next'
import type { SpecCommentThread } from '@nexgile/platform-client'
import { ShellLink } from '../components/parts'
import { SheetLink } from '../components/SideSheet'
import { shownText } from '../editor/shown-text'
import { langOf } from '../text-lang'
import { codeWords, otherHref, placeWords } from './other-place'
import { passageSheet } from './PassageSheet'

/** "and Saved basket": what the finding contradicts, as a link that opens it beside the text. */
export function OtherPlace({ finding, hasSheet }: { finding: Pick<SpecCommentThread, 'id' | 'other'>; hasSheet: boolean }) {
  const { t } = useTranslation()
  const { other } = finding
  if (!other) return null
  if (!other.readable) return <span data-finding-other="unreadable">{t('specs.comments.kinds.andHidden')}</span>
  const href = typeof window === 'undefined' ? null : otherHref(other, window.location.pathname, finding.id)
  const link = 'text-foreground underline underline-offset-2'
  const name = placeWords(other, t)
  return (
    <span data-finding-other={other.type}>
      {t('specs.comments.kinds.and')}{' '}
      {hasSheet ? (
        <SheetLink sheet={passageSheet(finding.id)} {...(href ? { href } : {})} className={link}>
          {name}
        </SheetLink>
      ) : href ? (
        <ShellLink href={href} className={link}>
          {name}
        </ShellLink>
      ) : (
        name
      )}
    </span>
  )
}

/** In the open thread: what the other place is called, as a link that opens it, and its words as they stand there. */
export function OtherSide({ thread, hasSheet }: { thread: Pick<SpecCommentThread, 'id' | 'other'>; hasSheet: boolean }) {
  const { t } = useTranslation()
  const { other } = thread
  if (!other) return null
  if (!other.readable) return <p className="text-label-sm text-foreground/70" data-thread-other="unreadable">{t('specs.comments.kinds.otherHidden')}</p>
  const href = typeof window === 'undefined' ? null : otherHref(other, window.location.pathname, thread.id)
  const link = 'w-fit max-w-full rounded-sm text-foreground underline underline-offset-2 wrap-anywhere outline-none hover:text-accent focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11'
  const name = other.code ? codeWords(other.code, t) : placeWords(other, t)
  return (
    <div className="flex min-w-0 flex-col gap-0.5 text-label-sm" data-thread-other={other.type}>
      {hasSheet ? <SheetLink sheet={passageSheet(thread.id)} {...(href ? { href } : {})} className={link}>{name}</SheetLink> : href ? <ShellLink href={href} className={link}>{name}</ShellLink> : <p className="wrap-anywhere">{name}</p>}
      {other.quote && (
        <blockquote className="line-clamp-6 border-l-2 border-border pl-2 text-foreground/80 italic wrap-anywhere" lang={langOf(other.quote)} dir="auto" data-thread-other-quote="">
          {shownText(other.quote, t)}
        </blockquote>
      )}
    </div>
  )
}
