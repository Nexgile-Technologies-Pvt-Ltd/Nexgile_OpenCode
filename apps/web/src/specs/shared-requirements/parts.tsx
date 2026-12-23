/** SGN-6: the pieces that the pages, the dialogs and the lines under a source share. */
import { useTranslation } from 'react-i18next'
import type { SharedTextChange, SharedUseState } from '@nexgile/platform-client'
import { AnswerMarkdown } from '../agent/chat/AnswerMarkdown'
import { changedWords, type WordsPart } from '../sources/model'
import { STATE_KEYS } from './model'

export const BADGE = 'inline-flex w-fit min-w-0 items-center rounded border px-1.5 py-0.5 text-label-sm wrap-anywhere'

const TONES: Record<SharedUseState, string> = {
  same: 'border-success/40 bg-success/10',
  changed: 'border-info/50 bg-info-tint',
  withdrawn: 'border-info/50 bg-info-tint',
  different: 'border-border',
  kept: 'border-border',
}

/** How a place stands, in words; the colour says nothing more. */
export function UseState({ state }: { state: SharedUseState }) {
  const { t } = useTranslation()
  return <span className={`${BADGE} ${TONES[state]}`} data-shared-state={state}>{t(STATE_KEYS[state])}</span>
}

function Side({ label, parts, isNow }: { label: string; parts: readonly WordsPart[]; isNow: boolean }) {
  const Changed = isNow ? 'ins' : 'del'
  return (
    <figure className="flex min-w-0 flex-col gap-1" data-shared-side={isNow ? 'now' : 'was'}>
      <figcaption className="text-foreground/70">{label}</figcaption>
      <blockquote className="max-h-60 min-w-0 overflow-auto rounded-sm border-l-2 border-border bg-foreground/5 px-2 py-1 whitespace-pre-wrap wrap-anywhere" dir="auto">
        {parts.map((part, i) => (part.changed ? <Changed key={i} className={isNow ? 'bg-success/15 underline' : 'bg-destructive/10 line-through'}>{part.text}</Changed> : <span key={i}>{part.text}</span>))}
      </blockquote>
    </figure>
  )
}

/** What two texts of a requirement say differently, line by line: struck out before, underlined now. */
export function TextChanges({ changes, isNarrow = false }: { changes: readonly SharedTextChange[]; isNarrow?: boolean }) {
  const { t } = useTranslation()
  if (changes.length === 0) return null
  return (
    <ul className="flex min-w-0 flex-col gap-3 text-label-sm" data-shared-changes={changes.length}>
      {changes.map((change, i) => {
        const { before, after } = changedWords(change.was, change.now)
        return (
          <li key={i} className={`grid min-w-0 gap-2 ${isNarrow || !change.was || !change.now ? '' : 'sm:grid-cols-2'}`}>
            {change.was && <Side label={t(change.now ? 'specs.shared.change.was' : 'specs.shared.change.gone')} parts={before} isNow={false} />}
            {change.now && <Side label={t(change.was ? 'specs.shared.change.now' : 'specs.shared.change.added')} parts={after} isNow />}
          </li>
        )
      })}
    </ul>
  )
}

/** The text of a requirement, read. */
export function SharedText({ markdown, label }: { markdown: string; label: string }) {
  return (
    <div role="group" aria-label={label} tabIndex={0} dir="auto" className="max-h-96 min-w-0 overflow-auto rounded-md border border-border px-3 py-2 wrap-anywhere focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-shared-text="">
      <AnswerMarkdown text={markdown} citations={[]} place={null} />
    </div>
  )
}
