/**
 * An Ask the agent answer, drawn (answer.ts reads it): Markdown as elements, never HTML; images as their alt text,
 * never loaded; links with their full address, opened in a new tab only on a click; citations as chips.
 */
import type { ReactNode } from 'react'
import type { AgentChatCitation } from '@nexgile/platform-client'
import { ShellLink } from '../../components/parts'
import { answerBlocks, citationHref, citationLabel, type AnswerInline, type ChatPlace } from './answer'

export interface AnswerMarkdownProps {
  text: string
  citations: readonly AgentChatCitation[]
  place: ChatPlace | null
  /** A doc chip of the document open in the editor: scroll there instead of leaving the page. */
  onCiteHere?(citation: Extract<AgentChatCitation, { kind: 'doc' }>): boolean
}

function Chip({ citation, place, onCiteHere }: { citation: AgentChatCitation; place: ChatPlace | null; onCiteHere?: AnswerMarkdownProps['onCiteHere'] }) {
  const label = citationLabel(citation)
  const href = citationHref(citation, place)
  const className = 'mx-0.5 inline-flex max-w-full items-center rounded-full bg-accent/10 px-1.5 align-baseline text-[0.85em] font-medium text-accent'
  if (!href) {
    return (
      <span className={className} data-citation={citation.kind} title={label}>
        <span className="truncate">{label}</span>
      </span>
    )
  }
  if (citation.kind === 'code') {
    // a file on GitHub: a new tab, with nothing of this page passed on
    return (
      <a href={href} className={`${className} underline-offset-2 hover:underline`} data-citation="code" title={label} target="_blank" rel="noopener noreferrer">
        <span className="truncate">{label}</span>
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
      <span className="truncate">{label}</span>
    </ShellLink>
  )
}

function Inline({ parts, citations, place, onCiteHere }: { parts: AnswerInline[] } & Omit<AnswerMarkdownProps, 'text'>): ReactNode {
  return parts.map((p, i) => {
    switch (p.type) {
      case 'text':
        return <span key={i}>{p.text}</span>
      case 'strong':
        return <strong key={i}>{p.text}</strong>
      case 'em':
        return <em key={i}>{p.text}</em>
      case 'code':
        return (
          <code key={i} className="rounded bg-foreground/[0.06] px-1 font-mono text-[0.9em]">
            {p.text}
          </code>
        )
      case 'link':
        // the full address shows, so nobody follows a link without seeing where it goes
        return p.href ? (
          <span key={i} data-answer-link="">
            <a href={p.href} target="_blank" rel="noopener noreferrer" className="text-accent underline underline-offset-2">
              {p.text}
            </a>
            {p.text !== p.href && <span className="break-all text-foreground/60"> ({p.href})</span>}
          </span>
        ) : (
          <span key={i} data-answer-unsafe-link="">
            {p.text}
          </span>
        )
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

export function AnswerMarkdown({ text, citations, place, onCiteHere }: AnswerMarkdownProps) {
  const shared = { citations, place, ...(onCiteHere ? { onCiteHere } : {}) }
  return (
    <div className="flex min-w-0 flex-col gap-1.5 break-words text-label-sm" data-answer-body="">
      {answerBlocks(text, citations).map((b, i) => {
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
        if (b.type === 'code')
          return (
            <pre key={i} className="overflow-x-auto rounded bg-foreground/[0.06] p-1.5 font-mono text-[0.9em]">
              <code>{b.text}</code>
            </pre>
          )
        const Tag = b.ordered ? 'ol' : 'ul'
        return (
          <Tag key={i} className={`${b.ordered ? 'list-decimal' : 'list-disc'} pl-4`}>
            {b.items.map((item, j) => (
              <li key={j}>
                <Inline parts={item} {...shared} />
              </li>
            ))}
          </Tag>
        )
      })}
    </div>
  )
}
