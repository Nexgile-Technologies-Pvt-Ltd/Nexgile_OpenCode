/** A document that an agent has written, drawn from the parts that `@nexgile/agent-spec/answer-text` finds: nothing in it is a link, a picture or a program, whatever it says it is. Loaded with the first document. */
import { type Block, blocksOf, type Inline, type Item, TAGS, wayOf } from '@nexgile/agent-spec/answer-text'
import { pageOfDocument } from '@nexgile/agent-spec/sheets'
import { Fragment, memo, type ReactNode } from 'react'
import type { SheetWords } from './words.ts'

/** The same as a file that a browser opens. */
export const htmlOfDocument = pageOfDocument

/** Under the name of the sheet, which is the first heading of the pane. */
const HEADINGS = [
  { Tag: 'h3', look: 'pt-2 text-[1.25rem] leading-snug font-semibold' }, { Tag: 'h4', look: 'pt-2 text-[1.125rem] leading-snug font-semibold' }, { Tag: 'h5', look: 'pt-1 font-semibold' }, { Tag: 'h6', look: 'pt-1 font-semibold text-secondary' },
] as const

export const DocumentText = memo(function DocumentText({ text, words }: { text: string; words: Pick<SheetWords, 'text' | 'say'> }) {
  const inline = (parts: readonly Inline[]): ReactNode =>
    parts.map((part, at) => {
      if (part.kind === 'text') return <Fragment key={at}>{words.text(part.text)}</Fragment>
      if (part.kind === 'code') return <code key={at} className="rounded bg-fill-hover px-1 font-mono text-mono-ui">{words.text(part.text)}</code>
      if (part.kind === 'source') return <sup key={at}>[{part.number}]</sup>
      const Tag = TAGS[part.kind]
      return <Tag key={at}>{inline(part.inside)}</Tag>
    })
  const items = (all: readonly Item[]): ReactNode => all.map((one, at) => <li key={at} className={`space-y-1 ps-1 ${one.hasBox ? '-ms-5 list-none [&>:not(:first-child)]:ms-5' : ''}`}>{one.blocks.map((inside, index) => block(inside, index, true))}</li>)
  /** `isWithin`: it begins on the side of the list or the quote around it, and its letters go their own way. */
  const block = (one: Block, key: number, isWithin = false): ReactNode => {
    const said = (parts: readonly Inline[]): ReactNode => (isWithin ? <bdi>{inline(parts)}</bdi> : inline(parts))
    const dir = isWithin ? undefined : 'auto'
    switch (one.kind) {
      case 'text': return <p key={key} dir={dir} className="whitespace-pre-wrap">{said(one.inside)}</p>
      case 'heading': { const { Tag, look } = HEADINGS[Math.min(one.level, HEADINGS.length) - 1]!; return <Tag key={key} dir={dir} className={look}>{said(one.inside)}</Tag> }
      case 'quote': return <blockquote key={key} dir={wayOf(one)} className="space-y-2 border-s-4 border-border ps-3 text-secondary">{one.blocks.map((inside, index) => block(inside, index, true))}</blockquote>
      case 'line': return <hr key={key} className="border-border" />
      case 'code': return <pre key={key} dir="ltr" className="rounded-lg border border-border bg-sunken px-3 py-2 font-mono text-mono-ui whitespace-pre-wrap wrap-anywhere"><code>{words.text(one.text)}</code></pre>
      case 'list': {
        const [first] = one.items
        return first && first.number !== null ? <ol key={key} start={first.number} dir={wayOf(one)} className="list-decimal space-y-1 ps-6">{items(one.items)}</ol> : <ul key={key} dir={wayOf(one)} className="list-disc space-y-1 ps-6">{items(one.items)}</ul>
      }
      case 'table':
        return (
          <div key={key} role="group" aria-label={words.say('kind.table')} tabIndex={0} dir={wayOf(one)} className="max-w-full overflow-x-auto rounded-lg border border-border print:overflow-visible">
            <table className="w-full border-collapse text-label">
              <thead className="bg-sunken"><tr>{one.head.map((cell, at) => <th key={at} scope="col" className={`border-b border-border px-3 py-1.5 font-medium whitespace-pre-wrap text-secondary ${one.atEnd?.includes(at) ? 'text-end' : 'text-start'}`}><bdi>{inline(cell)}</bdi></th>)}</tr></thead>
              <tbody>{one.rows.map((row, line) => <tr key={line} className="border-b border-border last:border-b-0">{row.map((cell, at) => <td key={at} className={`px-3 py-1.5 align-top whitespace-pre-wrap ${one.atEnd?.includes(at) ? 'text-end tabular-nums' : ''}`}><bdi>{inline(cell)}</bdi></td>)}</tr>)}</tbody>
            </table>
          </div>
        )
    }
  }
  return <div className="min-w-0 space-y-3 wrap-anywhere" data-sheet-document="">{blocksOf(text).map((one, at) => block(one, at))}</div>
})
