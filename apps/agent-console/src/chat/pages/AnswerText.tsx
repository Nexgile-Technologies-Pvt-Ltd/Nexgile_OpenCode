/** The words of an agent, drawn from the parts that `@nexgile/agent-spec/answer-text` finds: nothing in them is a link, a picture or a program. The signs of the sources become marks. */
import { Fragment, memo, type ReactNode } from 'react'
import type { Texts } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { type Block, blocksOf, type Inline, type Item, wordsOf } from '@nexgile/agent-spec/answer-text'
import type { Part } from '../talk.ts'
import { sourceTitle } from '../words.ts'

type Source = Part<'source'>

export interface AnswerTextProps {
  text: string
  sources: readonly Source[]
  /** More of it is coming. */
  isWritten?: boolean
  /** Opens a source beside the conversation. */
  onSource(source: Source, button: HTMLElement): void
}

const CURSOR = <span key="cursor" aria-hidden className="ms-0.5 inline-block h-[1em] w-2 translate-y-0.5 bg-accent-solid motion-safe:animate-pulse" />

export const AnswerText = memo(function AnswerText({ text, sources, isWritten = false, onSource }: AnswerTextProps) {
  const { t } = useTexts()
  const inline = (parts: readonly Inline[]): ReactNode =>
    parts.map((part, index) => {
      if (part.kind === 'text') return <Fragment key={index}>{visible(part.text)}</Fragment>
      if (part.kind === 'code') return <code key={index} className="rounded bg-fill-hover px-1 font-mono text-mono-ui">{visible(part.text)}</code>
      if (part.kind === 'source') return <SourceMark key={index} number={part.number} source={sources.find((one) => one.number === part.number)} onSource={onSource} />
      const Tag = ({ strong: 'strong', emphasis: 'em', struck: 's' } as const)[part.kind]
      return <Tag key={index}>{inline(part.inside)}</Tag>
    })
  const items = (all: readonly Item[]): ReactNode => all.map((one, index) => <li key={index} className="space-y-1 ps-1">{one.blocks.map((block, at) => blockOf(block, at))}</li>)
  const blockOf = (block: Block, key: number, end: ReactNode = null): ReactNode => {
    switch (block.kind) {
      case 'text': return <p key={key} dir="auto" className="whitespace-pre-wrap">{inline(block.inside)}{end}</p>
      // it is one line of what somebody says, and no part of the page
      case 'heading': return <p key={key} dir="auto" className="pt-1 font-semibold">{inline(block.inside)}{end}</p>
      case 'quote': return <blockquote key={key} dir="auto" className="border-s-4 border-subtle ps-3 whitespace-pre-wrap text-secondary">{inline(block.inside)}{end}</blockquote>
      case 'line': return <hr key={key} className="border-subtle" />
      case 'code':
        return (
          <pre key={key} className="rounded-lg border border-subtle bg-sunken px-3 py-2 font-mono text-mono-ui whitespace-pre-wrap wrap-anywhere">
            <code>{visible(block.text)}</code>
          </pre>
        )
      case 'list': {
        const [first] = block.items
        return first && first.number !== null ? (
          <ol key={key} start={first.number} className="list-decimal space-y-1 ps-6">{items(block.items)}</ol>
        ) : (
          <ul key={key} className="list-disc space-y-1 ps-6">{items(block.items)}</ul>
        )
      }
      case 'table':
        return (
          // it scrolls to the side on a phone, so the keyboard has to reach it
          <div key={key} role="region" aria-label={t('chat.table')} tabIndex={0} className="max-w-full overflow-x-auto rounded-lg border border-subtle">
            <table>
              <thead>
                <tr>{block.head.map((cell, index) => <th key={index} dir="auto" className="text-start">{inline(cell)}</th>)}</tr>
              </thead>
              <tbody>
                {block.rows.map((row, at) => <tr key={at}>{row.map((cell, index) => <td key={index} dir="auto">{inline(cell)}</td>)}</tr>)}
              </tbody>
            </table>
          </div>
        )
    }
  }
  const blocks = blocksOf(text)
  const isEndInside = blocks.at(-1)?.kind === 'text'
  return (
    <div className="min-w-0 space-y-2 wrap-anywhere">
      {blocks.map((block, index) => blockOf(block, index, isWritten && isEndInside && index === blocks.length - 1 ? CURSOR : null))}
      {isWritten && !isEndInside && CURSOR}
    </div>
  )
})

/** The text as it is read out: without the signs of its sources, and of its format. */
export const spoken = (text: string): string => wordsOf(text).replace(/ +([.,;:!?])/g, '$1').trim()

/** The text as somebody takes it along, with the sources below it. */
export function takenAlong(texts: Texts, text: string, sources: readonly Source[]): string {
  const cited = sources.map((one) => `[${one.number}] ${sourceTitle(texts, one)}${one.document && /^https?:\/\//.test(one.document.address) ? ` (${one.document.address})` : ''}`)
  return [wordsOf(text, (number) => `[${number}]`), ...(cited.length > 0 ? [`${texts.t('chat.copy.sources')}\n${cited.join('\n')}`] : [])].join('\n\n')
}

const MARK = 'mx-0.5 inline-flex max-w-60 min-h-6 items-center gap-1 rounded-full bg-accent-tint px-2 align-baseline text-label leading-tight font-medium text-accent'

function SourceMark({ number, source, onSource }: Pick<AnswerTextProps, 'onSource'> & { number: number; source: Source | undefined }) {
  const texts = useTexts()
  const title = source ? sourceTitle(texts, source) : ''
  const words = (
    <>
      <span className="sr-only">{texts.t('chat.source')} </span>
      {number}
      {title !== '' && <bdi className="truncate">{title}</bdi>}
    </>
  )
  // its number has come, and what it stands for not yet
  if (!source) return <span className={MARK}>{words}</span>
  return (
    <button type="button" data-source={number} title={title || undefined} onClick={({ currentTarget }) => onSource(source, currentTarget)} className={`${MARK} hover:underline pointer-coarse:min-h-8`}>
      {words}
    </button>
  )
}
