/**
 * The blocks of a legal text or a guide (`markdown.ts`) as React elements (OPS-14): the page never sets HTML, which the
 * Trusted Types policy refuses (WEB-10). A link whose address is not allowed (`isSafeHref`) is shown as its text; a link
 * to another site opens in a new tab. A wide table and a code block scroll on their own and can be reached with the
 * keyboard.
 */
import { Fragment, type ReactNode } from 'react'
import { inlineText, isSafeHref, type Block, type Inline } from './markdown'

const LINK = 'text-accent underline underline-offset-4'

function InlineContent({ content }: { content: Inline[] }) {
  return (
    <>
      {content.map((part, index) => {
        const inside = 'parts' in part && part.parts ? <InlineContent content={part.parts} /> : part.text
        switch (part.type) {
          case 'strong':
            return <strong key={index} className="font-semibold">{inside}</strong>
          case 'code':
            return <code key={index} className="rounded bg-foreground/5 px-1 font-mono text-[0.9em]">{part.text}</code>
          case 'link':
            if (!isSafeHref(part.href)) return <Fragment key={index}>{inside}</Fragment>
            return /^https:/i.test(part.href) ? (
              <a key={index} href={part.href} target="_blank" rel="noopener noreferrer" className={LINK}>{inside}</a>
            ) : (
              <a key={index} href={part.href} className={LINK}>{inside}</a>
            )
          default:
            return <Fragment key={index}>{part.text}</Fragment>
        }
      })}
    </>
  )
}

const HEADING = { 2: 'mt-6 text-label-lg font-semibold', 3: 'mt-4 text-label font-semibold', 4: 'mt-3 text-label-sm font-semibold' } as const

/** `labelledBy`: the id of the page's title, which labels a table that comes before any heading. */
export function LegalMarkdown({ blocks, labelledBy }: { blocks: Block[]; labelledBy: string }) {
  let section = labelledBy
  const out: ReactNode[] = []
  blocks.forEach((block, index) => {
    switch (block.type) {
      case 'heading': {
        section = block.id
        const Tag = `h${block.level}` as 'h2' | 'h3' | 'h4'
        out.push(
          <Tag key={index} id={block.id} className={`scroll-mt-4 ${HEADING[block.level]}`}>
            <InlineContent content={block.content} />
          </Tag>,
        )
        break
      }
      case 'paragraph':
        out.push(<p key={index}><InlineContent content={block.content} /></p>)
        break
      case 'list': {
        const List = block.ordered ? 'ol' : 'ul'
        out.push(
          <List key={index} className={`flex flex-col gap-1 pl-6 ${block.ordered ? 'list-decimal' : 'list-disc'}`}>
            {block.items.map((item, i) => <li key={i}><InlineContent content={item} /></li>)}
          </List>,
        )
        break
      }
      case 'pre':
        // Scrolls on its own; the keyboard reaches it
        out.push(
          <pre key={index} tabIndex={0} className="overflow-x-auto rounded-md border border-border bg-foreground/[0.03] p-3 font-mono text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
            {block.text}
          </pre>,
        )
        break
      case 'image':
        out.push(<img key={index} src={block.src} alt={block.alt} width={block.width} height={block.height} loading="lazy" decoding="async" className="h-auto w-full rounded-md" />)
        break
      case 'table':
        out.push(
          <div key={index} role="region" aria-labelledby={section} tabIndex={0} className="overflow-x-auto rounded-md border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
            <table className="w-full min-w-[36rem] border-collapse text-left text-label-sm">
              <thead className="bg-foreground/[0.03]">
                <tr>{block.head.map((cell, i) => <th key={i} scope="col" className="border-b border-border px-3 py-2 align-bottom font-semibold"><InlineContent content={cell} /></th>)}</tr>
              </thead>
              <tbody>
                {block.rows.map((row, r) => (
                  <tr key={r} className="border-b border-border/60 last:border-b-0">
                    {block.head.map((column, i) => (
                      <td key={i} data-column={inlineText(column)} className="px-3 py-2 align-top">
                        <InlineContent content={row[i] ?? []} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        )
        break
    }
  })
  return <div className="flex flex-col gap-3 text-label leading-relaxed" data-legal-text="">{out}</div>
}
