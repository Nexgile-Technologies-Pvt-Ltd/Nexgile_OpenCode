/** The text of a wiki's page: its parts, and behind each sentence the lines that show it. */
import { Fragment, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link2, UserPen } from 'lucide-react'
import type { WikiBlock, WikiClaim, WikiLines, WikiSection, WikiSpan } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatDateTime, formatRelative } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { FOCUS } from '../looks'
import { LineLink, LineLinks } from './LineLinks'
import { isRows, isShownWithNext, withoutEnd } from './shape'
import { WikiPicture } from './WikiPicture'
import { personName } from './words'
import { useDrawnEachMinute } from '../../shell/use-now'

const CODE = 'rounded bg-sunken px-1 py-0.5 font-mono text-[0.9em] wrap-anywhere'

function Spans({ spans }: { spans: readonly WikiSpan[] }) {
  return (
    <>
      {spans.map(({ text, style }, n) => {
        const says = written(text)
        if (style === 'code') return <code key={n} dir="ltr" className={CODE}>{says}</code>
        if (style === 'strong') return <strong key={n} className="font-semibold">{says}</strong>
        return style === 'em' ? <em key={n}>{says}</em> : <Fragment key={n}>{says}</Fragment>
      })}
    </>
  )
}

/** The lines stand before the end of the sentence, as in "… without an order pay.ts:18–44." */
function Claim({ claim, lines }: { claim: WikiClaim; lines: readonly WikiLines[] }) {
  if (claim.lines.length === 0) return <Spans spans={claim.spans} />
  const { spans, end } = withoutEnd(claim.spans)
  return <><Spans spans={spans} />{' '}<LineLinks places={claim.lines} lines={lines} />{end}</>
}

function Block({ block, lines }: { block: WikiBlock; lines: readonly WikiLines[] }): ReactNode {
  const { t } = useTranslation()
  switch (block.type) {
    case 'heading': return <h3 dir="auto" className="text-label font-semibold wrap-anywhere">{written(block.text)}</h3>
    case 'text': return <p dir="auto" className="wrap-anywhere">{block.claims.map((claim, n) => <Fragment key={n}>{n > 0 && ' '}{isShownWithNext(block.claims, n) ? <Spans spans={claim.spans} /> : <Claim claim={claim} lines={lines} />}</Fragment>)}</p>
    case 'list': {
      if (isRows(block.items)) {
        return (
          <ul role="list" className="flex flex-col">
            {block.items.map(({ spans, lines: [place] }, n) => (
              <li key={n} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-border py-1.5">
                <span dir="auto" className="min-w-0 wrap-anywhere"><Spans spans={spans} /></span>
                {lines[place!] && <LineLink lines={lines[place!]!} />}
              </li>
            ))}
          </ul>
        )
      }
      const List = block.isOrdered ? 'ol' : 'ul'
      return <List className={`flex flex-col gap-1.5 ps-5 ${block.isOrdered ? 'list-decimal' : 'list-disc'}`}>{block.items.map((claim, n) => <li key={n} dir="auto" className="wrap-anywhere"><Claim claim={claim} lines={lines} /></li>)}</List>
    }
    case 'table': {
      const hasLines = block.rows.some((row) => row.lines.length > 0)
      return (
        <div tabIndex={0} role="group" aria-label={t('web.wiki.table')} className={`max-w-full overflow-x-auto rounded-lg border border-border ${FOCUS}`}>
          <table className="w-full border-collapse text-start text-label">
            {block.head && <thead className="bg-sunken"><tr>{block.head.map((cell, n) => <th key={n} scope="col" dir="auto" className="px-3 py-1.5 text-start text-label-sm font-medium"><Spans spans={cell} /></th>)}{hasLines && <th scope="col" className="px-3 py-1.5 text-start text-label-sm font-medium">{t('web.wiki.lines.column')}</th>}</tr></thead>}
            <tbody>
              {block.rows.map((row, n) => (
                <tr key={n} className="border-t border-border align-top first:border-t-0">
                  {row.cells.map((cell, at) => <td key={at} dir="auto" className="min-w-24 px-3 py-1.5 wrap-break-word"><Spans spans={cell} /></td>)}
                  {hasLines && <td className="px-3 py-1.5"><LineLinks places={row.lines} lines={lines} /></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    }
    case 'code': return (
      <div className="flex min-w-0 flex-col gap-1">
        <pre tabIndex={0} dir="ltr" className={`max-w-full overflow-x-auto rounded-lg border border-border bg-sunken px-3 py-2 font-mono text-label-sm ${FOCUS}`}><code>{written(block.text)}</code></pre>
        {block.lines.length > 0 && <p className="text-label-sm"><LineLinks places={block.lines} lines={lines} /></p>}
      </div>
    )
    case 'picture': return <WikiPicture picture={block} lines={lines} />
  }
}

export const WikiBlocks = ({ blocks, lines }: { blocks: readonly WikiBlock[]; lines: readonly WikiLines[] }) => <>{blocks.map((block, n) => <Block key={n} block={block} lines={lines} />)}</>

/** The element of a part. The word before it keeps a heading of the page apart from the names that the app itself uses. */
export const partId = (anchor: string): string => `part-${anchor}`

/** `language`: the one that the wiki is written in, for whoever has it read aloud. */
export function WikiPart({ section, language, hrefOf }: { section: WikiSection; language?: string; hrefOf(anchor: string): string }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const { heading, anchor, byHand } = section
  const says = written(heading)
  return (
    <section aria-label={says || undefined} className="flex min-w-0 flex-col gap-2 text-label" data-part={anchor} data-by-hand={byHand ? '' : undefined}>
      {heading !== '' && (
        <h2 id={partId(anchor)} tabIndex={-1} dir="auto" className="group mt-1.5 scroll-mt-4 text-label-lg font-semibold wrap-anywhere outline-none">
          <span lang={language}>{says}</span>
          <ShellLink href={hrefOf(anchor)} aria-label={t('web.wiki.linkTo', { heading: says })} className="ms-1.5 inline-flex size-6 items-center justify-center align-middle text-secondary opacity-0 hover:text-accent focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"><Link2 aria-hidden="true" className="size-4" /></ShellLink>
        </h2>
      )}
      {byHand && <p className="-mt-1 flex items-center gap-1.5 text-label-sm text-secondary" title={formatDateTime(byHand.at)}><UserPen aria-hidden="true" className="size-3.5 shrink-0" />{t('web.wiki.byHand', { name: personName(t, byHand.by.name), when: formatRelative(byHand.at) })}</p>}
      <div lang={language} className="contents"><WikiBlocks blocks={section.blocks} lines={section.lines} /></div>
    </section>
  )
}
