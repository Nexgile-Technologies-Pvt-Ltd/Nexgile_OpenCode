/** The text of a week's page (SGN-4.2), drawn as elements, never as HTML: a link of this app opens here, another in a new tab. */
import { Fragment, type ReactNode } from 'react'
import { ShellLink } from '../components/parts'
import type { AnswerInline, AnswerList } from '../agent/chat/answer'
import { ListItem } from '../comments/markdown'
import { innerHref, weekBlocks } from './week-markdown'

const LINK = 'text-accent underline underline-offset-2'

function Inline({ parts, base }: { parts: readonly AnswerInline[]; base: string }): ReactNode {
  return parts.map((p, i) => {
    switch (p.type) {
      case 'text':
        return <Fragment key={i}>{p.text}</Fragment>
      case 'strong':
        return <strong key={i}>{p.text}</strong>
      case 'em':
        return <em key={i}>{p.text}</em>
      case 'strike':
        return <s key={i}>{p.text}</s>
      case 'code':
        return <code key={i} className="rounded bg-foreground/[0.06] px-1 font-mono text-[0.9em]">{p.text}</code>
      case 'link': {
        const inside = p.href === null ? null : innerHref(p.href, base)
        if (inside !== null) return <ShellLink key={i} href={inside} className={LINK} data-week-link="">{p.text}</ShellLink>
        // where it leads is said when the words are not the address, so that nobody follows it without seeing that
        return p.href === null ? <Fragment key={i}>{p.text}</Fragment> : (
          <Fragment key={i}>
            <a href={p.href} target="_blank" rel="noopener noreferrer nofollow" className={LINK}>{p.text}</a>
            {p.text !== p.href && <span className="break-all text-foreground/65"> ({p.href})</span>}
          </Fragment>
        )
      }
      case 'image':
        // nothing is loaded from elsewhere: only its words
        return <Fragment key={i}>{p.alt}</Fragment>
      case 'mention':
        return <Fragment key={i}>@{p.name}</Fragment>
      case 'break':
        return <br key={i} />
      case 'citation':
        return null
    }
  })
}

function List({ list, base }: { list: AnswerList; base: string }) {
  const Tag = list.ordered ? 'ol' : 'ul'
  return (
    <Tag className={`${list.ordered ? 'list-decimal' : 'list-disc'} flex flex-col gap-1 pl-5`} {...(list.start === undefined ? {} : { start: list.start })}>
      {list.items.map((item, i) => (
        <ListItem key={i} box={item.box} ordered={list.ordered} words={<Inline parts={item.content} base={base} />}>
          {item.list && <List list={item.list} base={base} />}
        </ListItem>
      ))}
    </Tag>
  )
}

/** `base`: the path of the page, which its own links start from. */
export function WeekText({ markdown, base }: { markdown: string; base: string }) {
  return (
    <div className="flex max-w-3xl min-w-0 flex-col gap-3 text-label leading-relaxed wrap-anywhere" data-week-text="">
      {weekBlocks(markdown).map((b, i) => {
        switch (b.type) {
          case 'heading':
            return <p key={i} role="heading" aria-level={Math.min(6, Math.max(3, b.level + 1))} className={`font-semibold ${b.level <= 2 ? 'mt-2 text-label-lg' : ''}`}><Inline parts={b.content} base={base} /></p>
          case 'paragraph':
            return <p key={i}><Inline parts={b.content} base={base} /></p>
          case 'code':
            return <pre key={i} className="overflow-x-auto rounded bg-foreground/[0.06] p-2 font-mono text-label-sm" tabIndex={0}><code>{b.text}</code></pre>
          case 'list':
            return <List key={i} list={b} base={base} />
          case 'table':
            return (
              <div key={i} className="overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0}>
                <table className="border-collapse text-left text-label-sm">
                  <thead><tr>{b.head.map((c, j) => <th key={j} scope="col" className="border border-border px-2 py-1 font-semibold"><Inline parts={c} base={base} /></th>)}</tr></thead>
                  <tbody>{b.rows.map((row, r) => <tr key={r}>{row.map((c, j) => <td key={j} className="border border-border px-2 py-1 align-top"><Inline parts={c} base={base} /></td>)}</tr>)}</tbody>
                </table>
              </div>
            )
        }
      })}
    </div>
  )
}
