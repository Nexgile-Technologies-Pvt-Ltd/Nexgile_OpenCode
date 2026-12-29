/**
 * A comment body as React elements (SPC-05 step 6). The body is Markdown, read with a small reader of its own and
 * drawn as elements, never as HTML: raw HTML (`<script>`, `<img onerror=…>`) shows as the text it is.
 *
 * What it reads: paragraphs and line breaks, `#` headings, `>` quotes, `-` and `1.` lists with lists in them, an item's box (`- [ ]`, `- [x]`), tables, a backslash that takes a sign as it is (`\\<`),
 * fenced code blocks, `` `code` `` (in the words of a link too), `**bold**`, `*italic*`, `~~struck~~`, an address as it is (`https://…`), links `[text](href)` (a link only when SPC-15's `isSafeHref` allows its target: otherwise the text
 * alone; the address of a file, `../../src/a.ts`, stands beside it as text), images `![alt](src)` (never drawn: their alt text, as attachments are SPC-17's) and mentions
 * `@[Name](user:<id>)` (the name, marked as a mention). A document's reference to code, `#[[file:src/a.ts]]`, is a link in a document only:
 * agents write it in answers and comments too, and there the path stands as code, also when it is in backticks.
 */
import type { ReactNode } from 'react'
import { CodeText, Diagram } from '../design-docs/Diagram'
import { useNewScreens } from '../hooks/useNewScreens'
import { langOf } from '../text-lang'
import type { ItemBox, LineList } from './line-blocks'
import { parseCommentMarkdown, type CommentBlock, type CommentInline } from './read-markdown'

const CODE_CLASS = 'rounded bg-foreground/[0.06] px-1 font-mono text-[0.9em]'

/** The words of a link, with the names of code in them. */
const linkWords = (text: string): ReactNode => text.split(/`([^`]+)`/).map((part, i) => (i % 2 === 1 ? <code key={i} className={CODE_CLASS}>{part}</code> : part))

function Inline({ parts, mentionLabel, mayFollow }: { parts: CommentInline[]; mentionLabel: (name: string) => string; mayFollow?: (href: string) => boolean }): ReactNode {
  return parts.map((p, i) => {
    switch (p.type) {
      case 'text':
        return <span key={i}>{p.text}</span>
      case 'strong':
        return <strong key={i}>{p.parts ? <Inline parts={p.parts} mentionLabel={mentionLabel} mayFollow={mayFollow} /> : p.text}</strong>
      case 'em':
        return <em key={i}>{p.parts ? <Inline parts={p.parts} mentionLabel={mentionLabel} mayFollow={mayFollow} /> : p.text}</em>
      case 'strike':
        return <s key={i}>{p.parts ? <Inline parts={p.parts} mentionLabel={mentionLabel} mayFollow={mayFollow} /> : p.text}</s>
      case 'code':
        return (
          <code key={i} className={CODE_CLASS}>
            {p.text}
          </code>
        )
      case 'link':
        return p.href && (mayFollow?.(p.href) ?? true) ? (
          <a key={i} href={p.href} target="_blank" rel="noopener noreferrer nofollow" className="text-accent underline underline-offset-2">
            {linkWords(p.text)}
          </a>
        ) : (
          <span key={i} data-comment-unsafe-link="">
            {linkWords(p.text)}
          </span>
        )
      case 'image':
        return p.alt ? (
          <span key={i} className="text-foreground/70" data-comment-image="">
            {p.alt}
          </span>
        ) : null
      case 'mention':
        return (
          <span key={i} className="rounded bg-accent/10 px-0.5 font-medium" data-comment-mention={p.userId} title={mentionLabel(p.name)}>
            @{p.name}
          </span>
        )
      case 'break':
        return <br key={i} />
    }
  })
}

/**
 * An item of a list, its words behind its box when it has one (the box takes the place of the dot, not of a number). The
 * box says what the text says and takes no click: the text is changed where it is written.
 */
export function ListItem({ box, ordered, words, children }: { box: ItemBox; ordered: boolean; words: ReactNode; children?: ReactNode }) {
  if (box === null)
    return (
      <li>
        {words}
        {children}
      </li>
    )
  return (
    <li className={ordered ? undefined : '-ml-4 list-none'}>
      <label>
        <input type="checkbox" checked={box} disabled className="mr-1.5 align-middle" />
        {words}
      </label>
      {children}
    </li>
  )
}

/** WRK-5: a ```mermaid block is drawn with the new screens, and stays text without them. */
function DiagramBlock({ text }: { text: string }) {
  return useNewScreens() ? <Diagram source={text} /> : <CodeText text={text} />
}

type DrawnLinks = { mentionLabel: (name: string) => string; mayFollow?: (href: string) => boolean }

/** A list, each item with the list nested under it, further in at each level. */
function List({ list, depth, ...links }: { list: LineList<CommentInline>; depth: number } & DrawnLinks) {
  const Tag = list.ordered ? 'ol' : 'ul'
  return (
    <Tag className={`${list.ordered ? 'list-decimal' : depth % 2 === 1 ? 'list-disc' : 'list-[circle]'} pl-4`} {...(list.start === undefined ? {} : { start: list.start })}>
      {list.items.map((item, j) => (
        <ListItem key={j} box={item.box} ordered={list.ordered} words={<Inline parts={item.content} {...links} />}>
          {item.list && <List list={item.list} depth={depth + 1} {...links} />}
        </ListItem>
      ))}
    </Tag>
  )
}

function Blocks({ blocks, ...links }: { blocks: CommentBlock[] } & DrawnLinks): ReactNode {
  return blocks.map((b, i) => {
    switch (b.type) {
      case 'paragraph':
        return (
          <p key={i}>
            <Inline parts={b.content} {...links} />
          </p>
        )
      case 'heading':
        return (
          <p key={i} className="font-semibold" role="heading" aria-level={Math.min(6, b.level + 3)}>
            <Inline parts={b.content} {...links} />
          </p>
        )
      case 'quote':
        return (
          <blockquote key={i} className="flex flex-col gap-1.5 border-l-2 border-border pl-3">
            <Blocks blocks={b.blocks} {...links} />
          </blockquote>
        )
      case 'code':
        return b.isDiagram ? <DiagramBlock key={i} text={b.text} /> : <CodeText key={i} text={b.text} />
      case 'list':
        return <List key={i} list={b} depth={1} {...links} />
      case 'table':
        return (
          // wider than its place: the table scrolls, not the page, and with the keyboard too
          <div key={i} className="overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} data-comment-table="">
            <table className="border-collapse text-start">
              <thead>
                <tr>
                  {b.head.map((cell, j) => (
                    <th key={j} scope="col" className="border border-border px-2 py-1 text-start font-semibold">
                      <Inline parts={cell} {...links} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, j) => (
                      <td key={j} className="border border-border px-2 py-1 align-top">
                        <Inline parts={cell} {...links} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
    }
  })
}

/** A comment body, drawn. A link `mayFollow` refuses is text (SGN-2.2: a guest's, `editor/guest-links.ts`). */
export function CommentMarkdown({ body, ...links }: { body: string } & DrawnLinks) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 break-words text-label-sm" lang={langOf(body)} data-comment-body="">
      <Blocks blocks={parseCommentMarkdown(body)} {...links} />
    </div>
  )
}
