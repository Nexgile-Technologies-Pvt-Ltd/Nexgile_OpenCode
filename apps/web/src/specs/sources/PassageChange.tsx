/**
 * TRC-2: a passage of a file that a new version changed, as it was and as it is now, side by side where there is room for
 * it. The words that differ are struck out before and underlined now, so that nobody needs the colour to find them. A
 * text that was only read better, and a passage that is gone, say so in words. `StillRight` is the button beside it, and
 * beside lines of code that a push changed (`CodeLines.tsx`).
 */
import { useTranslation } from 'react-i18next'
import type { RequirementSourceChange } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { changedWords, type WordsPart } from './model'

const LONG = 400

function Passage({ label, note, parts, now }: { label: string; note: string; parts: readonly WordsPart[]; now: boolean }) {
  const Changed = now ? 'ins' : 'del'
  // a long passage scrolls in its box, which the keyboard has to reach
  const long = parts.reduce((n, part) => n + part.text.length, 0) > LONG
  return (
    <figure className="flex min-w-0 flex-col gap-1" data-source-passage={now ? 'now' : 'was'}>
      <figcaption className="min-w-0 text-foreground/70 wrap-anywhere">
        <span className="font-medium">{label}</span>
        {note && <> · <span dir="auto">{note}</span></>}
      </figcaption>
      <blockquote className="max-h-60 min-w-0 overflow-auto rounded-sm border-l-2 border-border bg-foreground/5 px-2 py-1 whitespace-pre-wrap wrap-anywhere focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" dir="auto" {...(long ? { tabIndex: 0, role: 'group', 'aria-label': label } : {})}>
        {parts.map((part, i) => (part.changed ? <Changed key={i} className={now ? 'bg-accent/10 underline underline-offset-2' : 'bg-destructive/10 line-through'}>{part.text}</Changed> : <span key={i}>{part.text}</span>))}
      </blockquote>
    </figure>
  )
}

export interface PassageChangeProps {
  change: RequirementSourceChange
  /** The version whose words the source quotes. */
  version: number | null
}

export function PassageChange({ change, version }: PassageChangeProps) {
  const { t } = useTranslation()
  const { was, now } = change
  const parts = was !== null && now ? changedWords(was, now.passage) : null
  const versionOf = (n: number | null) => (n === null ? '' : t('specs.sources.version', { version: n }))
  return (
    <div className="@container flex min-w-0 flex-col gap-1.5" data-source-change={change.state} data-source-read-better={change.readBetter || undefined}>
      <p className="font-medium">
        {change.state === 'gone' ? t('specs.sources.change.gone', { date: formatDate(change.changedAt) }) : t(change.readBetter ? 'specs.sources.change.readBetter' : 'specs.sources.change.changed', { date: formatDate(change.changedAt) })}
      </p>
      {(was !== null || now) && (
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 @lg:grid-cols-[repeat(2,minmax(0,1fr))]">
          {was !== null && <Passage label={t('specs.sources.change.was')} note={versionOf(version)} parts={parts?.before ?? [{ text: was, changed: false }]} now={false} />}
          {now && <Passage label={t('specs.sources.change.now')} note={[versionOf(now.version), now.headingPath.join(' › ')].filter(Boolean).join(' · ')} parts={parts?.after ?? [{ text: now.passage, changed: false }]} now />}
        </div>
      )}
    </div>
  )
}

export function StillRight({ name, busy, onStillRight, hintKey = 'specs.sources.change.stillRightHint' }: { name: string; busy: boolean; onStillRight(): void; hintKey?: string }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-1">
      <SecondaryButton className="h-8 w-fit px-3 text-label-sm" disabled={busy} aria-disabled={busy} aria-label={t('specs.sources.code.stillRightOf', { place: name })} onClick={onStillRight} data-source-still-right="">
        {t('specs.sources.code.stillRight')}
      </SecondaryButton>
      <p className="text-foreground/70">{t(hintKey)}</p>
    </div>
  )
}
