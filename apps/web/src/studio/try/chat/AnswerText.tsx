/** The words of an agent, drawn from the parts that `@nexgile/agent-spec/answer-text` finds: nothing in them is a link, a picture or a program. The signs of the sources become marks. */
import { Fragment, memo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { type Block, blocksOf, headsOf, type Inline, type Item, soFar, TAGS, wayOf } from '@nexgile/agent-spec/answer-text'
import { written } from '@nexgile/agent-spec/signs'
import type { TrySource } from '@nexgile/agent-spec/studio-link'
import { InBrackets } from '@nexgile/ui/in-brackets'
import { FOCUS } from '../../changes/parts'
import { sourceWords } from './chat-words'

export interface AnswerTextProps {
  text: string
  sources: readonly TrySource[]
  /** More of it is coming. */
  isWritten: boolean
  /** Null: a source is only named, and opens nothing. */
  onSource: ((source: TrySource) => void) | null
}

const CURSOR = <span key="cursor" aria-hidden="true" className="ms-0.5 inline-block h-[1em] w-2 translate-y-0.5 bg-accent-solid motion-safe:animate-pulse" />

export const AnswerText = memo(function AnswerText({ text, sources, isWritten, onSource }: AnswerTextProps) {
  const { t } = useTranslation()
  const inline = (parts: readonly Inline[]): ReactNode =>
    parts.map((part, index) => {
      if (part.kind === 'text') return <Fragment key={index}>{written(part.text)}</Fragment>
      if (part.kind === 'code') return <code key={index} className="rounded bg-sunken px-1 font-mono text-[0.8125em]">{written(part.text)}</code>
      if (part.kind === 'source') return <SourceMark key={index} number={part.number} source={sources.find((one) => one.number === part.number)} onSource={onSource} />
      const Tag = TAGS[part.kind]
      return <Tag key={index}>{inline(part.inside)}</Tag>
    })
  const items = (all: readonly Item[]): ReactNode => all.map((one, index) => <li key={index} className={`space-y-1 ps-1 ${one.hasBox ? '-ms-5 list-none [&>:not(:first-child)]:ms-5' : ''}`}>{one.blocks.map((block, at) => blockOf(block, at, null, true))}</li>)
  /** `isWithin`: it begins on the side of the list or the quote around it, and its letters go their own way. */
  const blockOf = (block: Block, key: number, end: ReactNode = null, isWithin = false): ReactNode => {
    const words = (parts: readonly Inline[]): ReactNode => (isWithin ? <bdi>{inline(parts)}</bdi> : inline(parts))
    const dir = isWithin ? undefined : 'auto'
    switch (block.kind) {
      case 'text': return <p key={key} dir={dir} className="whitespace-pre-wrap">{words(block.inside)}{end}</p>
      // it is one line of what somebody says, and no part of the page
      case 'heading': return <p key={key} dir={dir} className="pt-1 font-semibold whitespace-pre-wrap">{words(block.inside)}{end}</p>
      case 'quote': return <blockquote key={key} dir={wayOf(block)} className="border-s-4 border-border ps-3 space-y-1 text-secondary">{block.blocks.map((one, at) => blockOf(one, at, null, true))}</blockquote>
      case 'line': return <hr key={key} className="border-border" />
      case 'code': return <pre key={key} dir="ltr" className="rounded-md border border-border bg-sunken px-3 py-2 font-mono text-[0.75rem] leading-5 whitespace-pre-wrap wrap-anywhere"><code>{written(block.text)}</code></pre>
      case 'list': {
        const [first] = block.items
        return first && first.number !== null
          ? <ol key={key} start={first.number} dir={wayOf(block)} className="list-decimal space-y-1 ps-6">{items(block.items)}</ol>
          : <ul key={key} dir={wayOf(block)} className="list-disc space-y-1 ps-6">{items(block.items)}</ul>
      }
      case 'table':
        return (
          // it scrolls to the side on a phone, so the keyboard has to reach it. A conversation has many, so each says of what it is
          <div key={key} role="group" aria-label={[t('studio.try.chat.table'), written(headsOf(block))].filter((words) => words !== '').join(': ')} tabIndex={0} dir={wayOf(block)} className={`max-w-full overflow-x-auto rounded-md border border-border ${FOCUS}`}>
            <table className="w-full text-start text-label-sm">
              <thead><tr>{block.head.map((cell, index) => <th key={index} className={`border-b border-border px-2 py-1 font-medium whitespace-pre-wrap ${block.atEnd?.includes(index) ? 'text-end' : 'text-start'}`}><bdi>{inline(cell)}</bdi></th>)}</tr></thead>
              <tbody>{block.rows.map((row, at) => <tr key={at}>{row.map((cell, index) => <td key={index} className={`px-2 py-1 align-top whitespace-pre-wrap ${block.atEnd?.includes(index) ? 'text-end tabular-nums' : ''}`}><bdi>{inline(cell)}</bdi></td>)}</tr>)}</tbody>
            </table>
          </div>
        )
    }
  }
  const blocks = blocksOf(isWritten ? soFar(text) : text)
  const isEndInside = blocks.at(-1)?.kind === 'text'
  return (
    <div className="min-w-0 space-y-2 leading-relaxed wrap-anywhere" data-answer-text="">
      {blocks.map((block, index) => blockOf(block, index, isWritten && isEndInside && index === blocks.length - 1 ? CURSOR : null))}
      {isWritten && !isEndInside && CURSOR}
    </div>
  )
})

/** Not a flexbox: what is copied out of one gets a new line at each of its parts, in the middle of the sentence. */
const MARK = 'mx-0.5 inline-block max-w-60 rounded-full bg-accent-tint px-2 align-baseline text-label-sm leading-6 font-medium text-accent'

function SourceMark({ number, source, onSource }: Pick<AnswerTextProps, 'onSource'> & { number: number; source: TrySource | undefined }) {
  const { t } = useTranslation()
  const title = source ? sourceWords(t, source) : ''
  const words = (
    <span className="inline-block max-w-full truncate align-bottom">
      <span className="sr-only">{t('studio.try.chat.source.word')} </span>
      <InBrackets>{number}{title !== '' && <> <bdi>{title}</bdi></>}</InBrackets>
    </span>
  )
  // its number has come, and what it stands for not yet
  if (!source || !onSource) return <span className={MARK} title={title || undefined}>{words}</span>
  return <button type="button" title={title} onClick={() => onSource(source)} className={`${MARK} hover:underline pointer-coarse:leading-8 ${FOCUS}`} data-source={number}>{words}</button>
}
