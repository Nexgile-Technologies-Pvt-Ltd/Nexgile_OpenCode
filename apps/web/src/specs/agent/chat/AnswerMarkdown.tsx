/**
 * An Ask the agent answer, drawn (answer.ts reads it): Markdown as elements, never HTML; images as their alt text,
 * never loaded; links with their full address, opened in a new tab only on a click, and those to a page of the app in
 * the same tab; citations as chips.
 */
import { Fragment, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Lock } from 'lucide-react'
import type { AgentChatCitation } from '@nexgile/platform-client'
import { isGuideAddress } from '@nexgile/shared/docs/guide-links'
import { TextWithSigns } from '@nexgile/ui/hidden-sign'
import { ShellLink } from '../../components/parts'
import { ListItem } from '../../comments/markdown'
import type { FileLinks } from '../../comments/read-markdown'
import { langOf } from '../../text-lang'
import { CodeText, Diagram, type DiagramProps } from '../../design-docs/Diagram'
import { answerBlocks, appPageOf, citationHref, citationLabel, type AnswerInline, type AnswerList, type ChatPlace } from './answer'

export interface AnswerMarkdownProps {
  text: string
  citations: readonly AgentChatCitation[]
  place: ChatPlace | null
  /** A doc chip of the document open in the editor: scroll there instead of leaving the page. */
  onCiteHere?(citation: Extract<AgentChatCitation, { kind: 'doc' }>): boolean
  /**
   * BRN-1.2: draw each closed ```mermaid block (a finished answer: a streaming one keeps its text), its source under the
   * drawing; a block that cannot be drawn stays text.
   */
  diagrams?: boolean
  /** The text of a page that is proposed: a link to another page of the project is its name alone, as the page itself will show it. */
  files?: FileLinks
  /** What stands for words in backticks, such as a place in the code to click on (WIS-2). Null: the words. */
  code?(words: string): ReactNode
  /** Whether a link may be opened by a click; without this every one may. One that may not shows its address. */
  opens?(href: string): boolean
  /** What draws (tests give their own). */
  draw?: DiagramProps['draw']
}

function Chip({ citation, place, onCiteHere }: { citation: AgentChatCitation; place: ChatPlace | null; onCiteHere?: AnswerMarkdownProps['onCiteHere'] }) {
  const { t } = useTranslation()
  // KNW-3: a page that nobody else sees has a lock
  const isPrivate = 'private' in citation && citation.private === true
  const label = isPrivate ? t('specs.agent.chat.privateChip', { page: citationLabel(citation) }) : citationLabel(citation)
  const href = citationHref(citation, place)
  const className = 'mx-0.5 inline-flex max-w-full items-center rounded-full bg-accent/10 px-1.5 align-baseline text-[0.85em] font-medium text-accent'
  if (!href) {
    return (
      <span className={className} data-citation={citation.kind} title={label}>
        {isPrivate && <Lock aria-hidden="true" className="mr-1 size-3 shrink-0" />}
        <span className="truncate">{label}</span>
      </span>
    )
  }
  if (citation.kind === 'code') {
    // a file on GitHub: a new tab, with nothing of this page passed on. A path that does not fit loses its folders first: several files of an answer often lie in one
    const name = label.lastIndexOf('/', label.length - (citation.release?.length ?? 0) - 1)
    return (
      <a href={href} className={`${className} underline-offset-2 hover:underline`} data-citation="code" title={label} target="_blank" rel="noopener noreferrer">
        <span className="min-w-0 shrink-[999] truncate">{label.slice(0, name)}</span>
        <span className="min-w-0 truncate" data-citation-file="">{label.slice(name)}</span>
      </a>
    )
  }
  if (citation.kind === 'web') {
    // AGT-8: a stranger's page: a new tab, with nothing of this page passed on; the full address shows on hover
    return (
      <a href={href} className={`${className} underline-offset-2 hover:underline`} data-citation="web" title={href} target="_blank" rel="noopener noreferrer nofollow">
        <span className="truncate">{label}</span>
      </a>
    )
  }
  // a page of the app: the shell navigates, unless the chip is of the document open (the editor moves to the heading)
  return (
    <ShellLink
      href={href}
      className={`${className} underline-offset-2 hover:underline`}
      data-citation={citation.kind}
      title={label}
      onClick={(e) => {
        if (citation.kind === 'doc' && onCiteHere && onCiteHere(citation)) e.preventDefault()
      }}
    >
      {isPrivate && <Lock aria-hidden="true" className="mr-1 size-3 shrink-0" />}
      <span className="truncate">{label}</span>
    </ShellLink>
  )
}

function Inline({ parts, citations, place, onCiteHere, files, code, opens }: { parts: AnswerInline[] } & Omit<AnswerMarkdownProps, 'text'>): ReactNode {
  const inside = { citations, place, files, ...(code && { code }), ...(opens && { opens }) }
  return parts.map((p, i) => {
    switch (p.type) {
      case 'text':
        return <span key={i}><TextWithSigns text={p.text} /></span>
      case 'strong':
        return <strong key={i}>{p.parts ? <Inline parts={p.parts} {...inside} /> : p.text}</strong>
      case 'em':
        return <em key={i}>{p.parts ? <Inline parts={p.parts} {...inside} /> : p.text}</em>
      case 'strike':
        return <s key={i}>{p.parts ? <Inline parts={p.parts} {...inside} /> : p.text}</s>
      case 'code': {
        const drawn = code?.(p.text)
        if (drawn) return <Fragment key={i}>{drawn}</Fragment>
        return (
          <code key={i} className="rounded bg-foreground/[0.06] px-1 font-mono text-[0.9em]">
            {p.text}
          </code>
        )
      }
      case 'link': {
        const page = p.href ? appPageOf(p.href) : null
        // a page of the app: the shell navigates, and the chat stays open beside it
        if (page) {
          return (
            <ShellLink key={i} href={page} className="text-accent underline underline-offset-2" data-answer-page="">
              {p.text}
            </ShellLink>
          )
        }
        if (p.href && opens && !opens(p.href)) return <span key={i} data-answer-closed-link="">{p.text}{p.text !== p.href && <span className="break-all"> ({p.href})</span>}</span>
        // any other: the full address shows, so nobody follows a link without seeing where it goes; a guide of the app is behind Help too
        return p.href ? (
          <span key={i} data-answer-link="">
            <a href={p.href} target="_blank" rel="noopener noreferrer" className="text-accent underline underline-offset-2">
              {p.text}
            </a>
            {p.text !== p.href && !isGuideAddress(p.href) && <span className="break-all text-foreground/65"> ({p.href})</span>}
          </span>
        ) : (
          <span key={i} className={files === 'words' ? 'rounded bg-foreground/[0.06] box-decoration-clone px-1 text-[0.9em] font-medium' : undefined} data-answer-unsafe-link="">
            {p.text}
          </span>
        )
      }
      case 'image':
        // never an <img>: only the alt text
        return p.alt ? (
          <span key={i} className="text-foreground/70" data-answer-image="">
            {p.alt}
          </span>
        ) : null
      case 'mention':
        return <span key={i}>@{p.name}</span>
      case 'break':
        return <br key={i} />
      case 'citation': {
        const c = citations[p.index]
        return c ? <Chip key={i} citation={c} place={place} {...(onCiteHere ? { onCiteHere } : {})} /> : null
      }
    }
  })
}

/** A list of an answer, each item with the list nested under it (GRN-5.1: a feature tree), further in at each level. */
function ListBlock({ list, depth, ...shared }: { list: AnswerList; depth: number } & Omit<AnswerMarkdownProps, 'text'>) {
  const Tag = list.ordered ? 'ol' : 'ul'
  const marker = list.ordered ? 'list-decimal' : depth % 2 === 1 ? 'list-disc' : 'list-[circle]'
  return (
    <Tag className={`${marker} pl-4`} {...(list.start === undefined ? {} : { start: list.start })} data-answer-list-depth={depth}>
      {list.items.map((item, j) => (
        <ListItem key={j} box={item.box} ordered={list.ordered} words={<Inline parts={item.content} {...shared} />}>
          {item.list && <ListBlock list={item.list} depth={depth + 1} {...shared} />}
        </ListItem>
      ))}
    </Tag>
  )
}

export function AnswerMarkdown({ text, citations, place, onCiteHere, diagrams = false, files = 'address', code, opens, draw }: AnswerMarkdownProps) {
  const shared = { citations, place, files, ...(onCiteHere ? { onCiteHere } : {}), ...(code && { code }), ...(opens && { opens }) }
  return (
    <div className="flex min-w-0 flex-col gap-1.5 break-words text-label-sm" lang={langOf(text)} data-answer-body="">
      {answerBlocks(text, citations, files).map((b, i) => {
        if (b.type === 'heading')
          return (
            <p key={i} className="font-semibold" role="heading" aria-level={Math.min(6, b.level + 3)}>
              <Inline parts={b.content} {...shared} />
            </p>
          )
        if (b.type === 'paragraph')
          return (
            <p key={i}>
              <Inline parts={b.content} {...shared} />
            </p>
          )
        if (b.type === 'code') return diagrams && b.lang === 'mermaid' && b.closed ? <Diagram key={i} source={b.text} draw={draw} /> : <CodeText key={i} text={b.text} />
        if (b.type === 'table')
          return (
            // wider than the chat: the table scrolls, not the page, and with the keyboard too
            <div key={i} className="overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} data-answer-table="">
              <table className="border-collapse text-start">
                <thead>
                  <tr>
                    {b.head.map((cell, j) => (
                      <th key={j} scope="col" className="border border-border px-2 py-1 text-start font-semibold">
                        <Inline parts={cell} {...shared} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {b.rows.map((row, r) => (
                    <tr key={r}>
                      {row.map((cell, j) => (
                        <td key={j} className="border border-border px-2 py-1 align-top">
                          <Inline parts={cell} {...shared} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        return <ListBlock key={i} list={b} depth={1} {...shared} />
      })}
    </div>
  )
}
