/** NXT-1: what the list, the card and the question before a yes show alike: the chip of an entry, and exactly what is written there. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { OutsideAction } from '@nexgile/platform-client'
import { chipOf, type Said, type Tone } from './model'

const CHIP: Readonly<Record<Tone, string>> = {
  neutral: 'bg-foreground/[0.06] text-foreground',
  good: 'bg-accent-tint text-accent',
  wait: 'bg-info-tint text-info',
  bad: 'bg-destructive/10 text-destructive',
}
export function Chip({ said }: { said: Said }) {
  return <span className={`inline-flex shrink-0 items-center rounded-md border border-transparent px-2 py-0.5 text-caption font-medium ${CHIP[said.tone]}`} data-outside-chip={said.tone}>{said.words}</span>
}
export function EntryChip({ entry }: { entry: OutsideAction }) {
  const { t } = useTranslation()
  return <Chip said={chipOf(entry, t)} />
}

const BOX = 'min-w-0 whitespace-pre-wrap rounded-lg border border-border bg-background px-3 py-2.5 text-label-sm leading-relaxed wrap-anywhere'
function Part({ label, children }: { label: string | null; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {label && <p className="text-caption text-secondary">{label}</p>}
      {children}
    </div>
  )
}
/** The words as they are there now: they go, or stand before the new ones. */
const Old = ({ children, name }: { children: ReactNode; name: string }) => <div dir="auto" className="min-w-0 whitespace-pre-wrap border-s-2 border-border ps-2.5 text-label-sm text-secondary wrap-anywhere" data-outside-there={name}>{children}</div>

/**
 * Exactly what is written there, letter for letter, and of a change what stands there now, or stood there before it was done. `isWhole`: before a yes, where nothing is folded away.
 */
export function Exactly({ entry, isWhole = false }: { entry: OutsideAction; isWhole?: boolean }) {
  const { t } = useTranslation()
  const { kind, content: c, there } = entry
  const isChange = kind === 'ticket_change'
  const isDone = entry.state === 'done'
  const old = (name: 'title' | 'text', words: string | null | undefined) => {
    if (!isChange || !words) return null
    if (name === 'title' || isWhole) return <Old name={name}>{words}</Old>
    return (
      <details className="min-w-0 text-label-sm">
        <summary className="cursor-pointer text-accent">{t(isDone ? 'specs.outsideActions.card.thereBefore' : 'specs.outsideActions.card.thereNow')}</summary>
        <div className="mt-1.5"><Old name={name}>{words}</Old></div>
      </details>
    )
  }
  return (
    <div className="flex min-w-0 flex-col gap-2.5" data-outside-exactly={kind}>
      {c.title !== null && (
        <Part label={t(isChange ? 'specs.outsideActions.card.titleNew' : 'specs.outsideActions.card.titleOf')}>
          {old('title', there?.title)}
          <p dir="auto" className={`${BOX} font-medium`} data-outside-title="">{c.title}</p>
        </Part>
      )}
      {c.status !== null && (
        <Part label={t('specs.outsideActions.card.status')}>
          <p className={BOX} data-outside-status=""><bdi>{there?.status?.name ? t('specs.outsideActions.card.statusFromTo', { was: there.status.name, now: c.status.name }) : c.status.name}</bdi></p>
        </Part>
      )}
      {c.text !== null && (
        <Part label={kind === 'page_change' ? t(c.was !== null ? (isDone ? 'specs.outsideActions.card.insteadDone' : 'specs.outsideActions.card.instead') : 'specs.outsideActions.card.behind') : isChange ? t('specs.outsideActions.card.textNew') : c.title !== null ? t('specs.outsideActions.card.textOf') : null}>
          {kind === 'page_change' ? <Old name="passage">{c.was ?? c.after}</Old> : isWhole ? old('text', there?.text) : null}
          <p dir="auto" className={BOX} data-outside-text="">{c.text}</p>
          {!isWhole && kind !== 'page_change' && old('text', there?.text)}
        </Part>
      )}
    </div>
  )
}
