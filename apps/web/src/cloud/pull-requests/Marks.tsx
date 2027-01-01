/**
 * What somebody wrote at the Git host, with its marks: headings, lists, code, tables and links. It is text from outside, so it can do nothing: HTML stands
 * there as it was written, a picture is a link that somebody may press, and nothing is loaded from anywhere.
 */
import { Fragment, memo, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { SyntaxNode } from '@lezer/common'
import { GFM, parser } from '@lezer/markdown'
import { written } from '@nexgile/agent-spec/signs'
import { FOCUS } from '../looks'

const reader = parser.configure(GFM)
/** Deeper than this is drawn as text: a thousand quotes in each other are no text of a person. */
const DEEPEST = 16

/** The sign or the letters themselves, never what is behind a name that only a browser knows. */
const ENTITIES: Readonly<Record<string, string>> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' }
/** What only marks the text. */
const SILENT = new Set(['HeaderMark', 'QuoteMark', 'ListMark', 'EmphasisMark', 'CodeMark', 'LinkMark', 'StrikethroughMark', 'TaskMarker', 'TableDelimiter', 'Comment', 'CommentBlock', 'LinkReference', 'CodeInfo', 'LinkTitle', 'ProcessingInstruction', 'ProcessingInstructionBlock'])
const LINKABLE = /^(?:https?:\/\/|mailto:)/i

/** The host of an address; null: it is none that a page opens. */
function hostOf(address: string): string | null {
  if (!LINKABLE.test(address)) return null
  try {
    const url = new URL(address)
    return url.protocol === 'mailto:' ? url.pathname : url.host
  } catch {
    return null
  }
}
const textOf = (node: SyntaxNode, text: string): string => text.slice(node.from, node.to)
/** Words that look like an address: whoever reads them has to see where the link goes when it is another one. */
const NAMES_A_HOST = /(?:^|[\s/@])((?:[\p{L}\p{N}-]+\.)+\p{L}{2,})(?=$|[\s/:?#])/u

function Link({ to, says, children }: { to: string; says: string; children: ReactNode }) {
  const host = hostOf(to)
  if (host === null) return <>{children}</>
  const [address] = /https?:\/\/[^\s<>()]+/i.exec(says) ?? []
  const named = (address && hostOf(address)) ?? NAMES_A_HOST.exec(says)?.[1]?.toLowerCase()
  const isOther = named !== undefined && named !== host.toLowerCase() && `www.${named}` !== host.toLowerCase()
  return <><a href={to} target="_blank" rel="noopener noreferrer nofollow" title={written(to)} className={`rounded-sm text-accent underline underline-offset-2 hover:text-foreground wrap-anywhere max-sm:py-1 ${FOCUS}`}>{children}</a>{isOther && <span className="text-secondary" data-goes-to=""> ({written(host)})</span>}</>
}

/** What `[1]` in the text stands for; null: it is text. */
export type RefOf = (n: number) => ReactNode

function Drawn({ body, refOf }: { body: string; refOf: RefOf | undefined }) {
  const { t } = useTranslation()
  const tree = useMemo(() => reader.parse(body), [body])
  const say = (from: number, to: number) => written(body.slice(from, to))
  /** The words of a link are drawn: an address in them leads nowhere of its own. */
  let isInLink = false

  /** The words of a node, or of a part of it, with the marks in them; what stands between two marks is text. */
  const inside = (node: SyntaxNode, depth: number, from = node.from, to = node.to): ReactNode[] => {
    const parts: ReactNode[] = []
    let at = from
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.from < from || child.to > to) continue
      if (child.from > at) parts.push(<Fragment key={`t${at}`}>{say(at, child.from)}</Fragment>)
      if (!SILENT.has(child.name)) parts.push(<Fragment key={child.from}>{one(child, depth + 1)}</Fragment>)
      at = child.to
    }
    if (to > at) parts.push(<Fragment key={`t${at}`}>{say(at, to)}</Fragment>)
    return parts
  }
  /** The blocks of a node; the signs between them (`> ` before each line) say nothing. */
  const blocks = (node: SyntaxNode, depth: number): ReactNode[] => {
    const parts: ReactNode[] = []
    for (let child = node.firstChild; child; child = child.nextSibling) if (!SILENT.has(child.name)) parts.push(<Fragment key={child.from}>{one(child, depth + 1)}</Fragment>)
    return parts
  }
  const code = (node: SyntaxNode): string => {
    const lines: string[] = []
    for (let child = node.firstChild; child; child = child.nextSibling) if (child.name === 'CodeText') lines.push(textOf(child, body))
    return written(lines.join(''))
  }
  const cells = (row: SyntaxNode) => row.getChildren('TableCell')

  const one = (node: SyntaxNode, depth: number): ReactNode => {
    if (depth > DEEPEST) return <p className="whitespace-pre-wrap">{say(node.from, node.to)}</p>
    const heading = /^(?:ATX|Setext)Heading(\d)$/.exec(node.name)
    // the page has headings of its own above it
    if (heading) return <p role="heading" aria-level={Math.min(6, Number(heading[1]) + 2)} className={Number(heading[1]) < 3 ? 'text-label-lg font-semibold' : 'text-label font-semibold'}>{inside(node, depth)}</p>
    switch (node.name) {
      // a new line is one, as at every host
      case 'Paragraph': return <p className="whitespace-pre-line">{inside(node, depth)}</p>
      case 'Blockquote': return <blockquote className="flex flex-col gap-2 border-s-2 border-border ps-3 text-secondary">{blocks(node, depth)}</blockquote>
      case 'BulletList': return <ul className="flex list-disc flex-col gap-1 ps-5">{blocks(node, depth)}</ul>
      case 'OrderedList': return <ol start={Number.parseInt(textOf(node, body), 10) || 1} className="flex list-decimal flex-col gap-1 ps-5">{blocks(node, depth)}</ol>
      case 'ListItem': return <li className={node.getChild('Task') ? 'list-none' : undefined}><div className="flex min-w-0 flex-col gap-1.5">{blocks(node, depth)}</div></li>
      case 'Task': {
        const isDone = /x/i.test(body.slice(node.from, node.from + 3))
        return <p className="-ms-5"><span aria-hidden="true" className="inline-block w-5">{isDone ? '☑' : '☐'}</span><span className="sr-only">{t(isDone ? 'web.pullRequests.text.done' : 'web.pullRequests.text.notDone')} </span>{inside(node, depth)}</p>
      }
      case 'FencedCode':
      case 'CodeBlock': return <pre tabIndex={0} dir="ltr" className={`max-w-full overflow-x-auto rounded-lg border border-border bg-sunken px-3 py-2 font-mono text-mono-ui ${FOCUS}`}><code>{code(node)}</code></pre>
      case 'HorizontalRule': return <hr className="border-border" />
      case 'HTMLBlock': return <p className="whitespace-pre-wrap text-secondary">{say(node.from, node.to)}</p>
      case 'Table': {
        const head = node.getChild('TableHeader')
        return (
          <div tabIndex={0} role="group" aria-label={t('web.pullRequests.text.table')} className={`max-w-full overflow-x-auto rounded-lg border border-border ${FOCUS}`}>
            <table className="w-full border-collapse text-start">
              {head && <thead className="bg-sunken"><tr>{cells(head).map((cell) => <th key={cell.from} scope="col" className="px-3 py-1.5 text-start font-medium">{inside(cell, depth)}</th>)}</tr></thead>}
              <tbody>{node.getChildren('TableRow').map((row) => <tr key={row.from} className="border-t border-border align-top">{cells(row).map((cell) => <td key={cell.from} className="px-3 py-1.5">{inside(cell, depth)}</td>)}</tr>)}</tbody>
            </table>
          </div>
        )
      }
      case 'Emphasis': return <em>{inside(node, depth)}</em>
      case 'StrongEmphasis': return <strong className="font-semibold">{inside(node, depth)}</strong>
      case 'Strikethrough': return <del>{inside(node, depth)}</del>
      case 'InlineCode': return <code dir="ltr" className="rounded bg-sunken px-1 py-0.5 font-mono text-[0.9em] wrap-anywhere">{inside(node, depth)}</code>
      case 'HardBreak': return <br />
      case 'Escape': return say(node.from + 1, node.to)
      case 'Entity': return ENTITIES[textOf(node, body)] ?? say(node.from, node.to)
      case 'URL': case 'Autolink': {
        const address = textOf(node, body).replace(/^<|>$/g, '')
        if (isInLink) return written(address)
        return <Link to={LINKABLE.test(address) ? address : address.includes('@') ? `mailto:${address}` : `https://${address}`} says={address}>{written(address)}</Link>
      }
      case 'Link': case 'Image': {
        const isPicture = node.name === 'Image'
        const from = node.from + (isPicture ? 2 : 1)
        const end = node.getChildren('LinkMark')[1]?.from ?? from
        const words = body.slice(from, end)
        // an address among the words is one of its children too
        const url = node.getChildren('URL').find((one) => one.from >= end)
        // `[text][name]`: where it leads stands somewhere else in the text, and is not followed
        if (!url) {
          const refs = refOf && !isPicture && /^(?:\[\d{1,2}\])+$/.test(textOf(node, body)) ? textOf(node, body).match(/\d+/g)!.map((n) => refOf(Number(n))) : []
          return refs.length > 0 && refs.every((ref) => ref !== null) ? refs.map((ref, n) => <Fragment key={n}>{n > 0 && ', '}{ref}</Fragment>) : say(node.from, node.to)
        }
        const wasInLink = isInLink
        isInLink = true
        const says = isPicture ? t('web.pullRequests.text.picture', { name: written(words) }) : inside(node, depth, from, end)
        isInLink = wasInLink
        return isInLink ? <>{says}</> : <Link to={textOf(url, body).replace(/^<|>$/g, '')} says={isPicture ? '' : words}>{says}</Link>
      }
      default: return node.firstChild ? inside(node, depth) : say(node.from, node.to)
    }
  }
  return <>{blocks(tree.topNode, 0)}</>
}

/** Drawn once for each text: a long one stays quick while the page around it is refreshed. */
export const Marks = memo(function Marks({ text, refOf }: { text: string; refOf?: RefOf }) {
  return <div dir="auto" className="flex min-w-0 flex-col gap-2 text-label wrap-anywhere" data-marks=""><Drawn body={text} refOf={refOf} /></div>
})
