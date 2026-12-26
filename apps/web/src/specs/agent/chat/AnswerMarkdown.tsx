/**
 * An Ask the agent answer, drawn (answer.ts reads it): Markdown as elements, never HTML; images as their alt text,
 * never loaded; links with their full address, opened in a new tab only on a click; citations as chips.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentChatCitation } from '@nexgile/platform-client'
import { ShellLink } from '../../components/parts'
import { ListItem } from '../../comments/markdown'
import { previewOf } from '../../design-docs/mermaid-preview'
import { answerBlocks, citationHref, citationLabel, type AnswerInline, type AnswerList, type ChatPlace } from './answer'

type Render = (code: string) => string

export interface AnswerMarkdownProps {
  text: string
  citations: readonly AgentChatCitation[]
  place: ChatPlace | null
  /** A doc chip of the document open in the editor: scroll there instead of leaving the page. */
  onCiteHere?(citation: Extract<AgentChatCitation, { kind: 'doc' }>): boolean
  /**
   * BRN-1.2: draw each closed ```mermaid block with the Mermaid preview (a finished answer: a streaming one keeps its
   * text), its source under the drawing; a block the preview cannot draw stays text.
   */
  diagrams?: boolean
  /** The preview's renderer (tests give their own). */
  renderDiagram?: () => Promise<Render>
}

let renderer: Promise<Render> | null = null

/** The preview's renderer, loaded once (it brings `beautiful-mermaid`, kept out of the page's first load). */
function loadRenderer(): Promise<Render> {
  renderer ??= import('@nexgile/ui/markdown/mermaid-inline-svg').then((m) => m.renderInlineMermaidSvg)
  return renderer
}

function CodeBlock({ text }: { text: string }) {
  return (
    <pre className="overflow-x-auto rounded bg-foreground/[0.06] p-1.5 font-mono text-[0.9em]">
      <code>{text}</code>
    </pre>
  )
}

/**
 * A ```mermaid block of an answer, drawn as the design documents' preview draws one (`previewOf`; the renderer's SVG is
 * cleaned by DOMPurify and parsed in a detached document, and only its `<svg>` is moved in). Its source stays readable
 * under the drawing; until it is drawn, or when it cannot be, the block is its text.
 */
function AnswerDiagram({ source, render }: { source: string; render: () => Promise<Render> }) {
  const { t } = useTranslation()
  const [svg, setSvg] = useState<string | null>(null)
  const holder = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    let gone = false
    render().then(
      (draw) => {
        if (gone) return
        const preview = previewOf(source, draw)
        setSvg(preview.kind === 'svg' ? preview.svg : null)
      },
      () => {
        if (!gone) setSvg(null)
      },
    )
    return () => {
      gone = true
    }
  }, [source, render])

  useEffect(() => {
    const el = holder.current
    if (!el) return
    const root = svg ? new DOMParser().parseFromString(svg, 'text/html').body.firstElementChild : null
    if (root && root.localName === 'svg') {
      const drawn = document.importNode(root, true) as SVGSVGElement
      drawn.setAttribute('aria-hidden', 'true')
      drawn.style.maxWidth = '100%'
      drawn.style.height = 'auto'
      el.replaceChildren(drawn)
    } else el.replaceChildren()
  }, [svg])

  if (!svg) return <CodeBlock text={source} />
  return (
    <figure className="flex min-w-0 flex-col gap-1" data-answer-diagram="drawn">
      <div ref={holder} className="overflow-x-auto rounded border border-border bg-background p-1.5" />
      <details>
        <summary className="cursor-pointer text-foreground/70">{t('specs.agent.chat.diagramSource')}</summary>
        <CodeBlock text={source} />
      </details>
    </figure>
  )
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
        return <strong key={i}>{p.parts ? <Inline parts={p.parts} citations={citations} place={place} /> : p.text}</strong>
      case 'em':
        return <em key={i}>{p.parts ? <Inline parts={p.parts} citations={citations} place={place} /> : p.text}</em>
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
            {p.text !== p.href && <span className="break-all text-foreground/65"> ({p.href})</span>}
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

/** A list of an answer, each item with the list nested under it (GRN-5.1: a feature tree), further in at each level. */
function ListBlock({ list, depth, ...shared }: { list: AnswerList; depth: number } & Omit<AnswerMarkdownProps, 'text'>) {
  const Tag = list.ordered ? 'ol' : 'ul'
  const marker = list.ordered ? 'list-decimal' : depth % 2 === 1 ? 'list-disc' : 'list-[circle]'
  return (
    <Tag className={`${marker} pl-4`} data-answer-list-depth={depth}>
      {list.items.map((item, j) => (
        <ListItem key={j} box={item.box} ordered={list.ordered} words={<Inline parts={item.content} {...shared} />}>
          {item.list && <ListBlock list={item.list} depth={depth + 1} {...shared} />}
        </ListItem>
      ))}
    </Tag>
  )
}

export function AnswerMarkdown({ text, citations, place, onCiteHere, diagrams = false, renderDiagram = loadRenderer }: AnswerMarkdownProps) {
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
        if (b.type === 'code') return diagrams && b.lang === 'mermaid' && b.closed ? <AnswerDiagram key={i} source={b.text} render={renderDiagram} /> : <CodeBlock key={i} text={b.text} />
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
