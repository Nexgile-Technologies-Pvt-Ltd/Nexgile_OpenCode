/** What waits for a decision among the boxes and lines of the picture (GRF-3): how many, how long they take, and each with what it rests on. What is sure is approved from its line. */
import { type ReactNode, type Ref, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Check, X } from 'lucide-react'
import { type GraphEntry, graphKey } from '@nexgile/agent-ontology/graph'
import type { CompanyMapEntry } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { ShellLink } from '../../../shell/ShellLink'
import { LINK, Problem } from '../../../studio/ontology/parts'
import { KIND_ICON, kindWord, nameOf, type Names, shareWord, sourceWord } from '../words'
import { type ReadAhead, useReads } from './use-reads'
import { useSecondHalf } from './use-second-half'

/** How many lines stand there at first, and how many come with a press. */
export const FIRST_LINES = 5
const MORE_LINES = 15
/** One or two that are left stand there at once: a press for them is more than they are. */
export const linesOf = (proposals: readonly GraphEntry[], shown: number): readonly GraphEntry[] => (proposals.length - shown <= 2 ? proposals : proposals.slice(0, shown))

export interface ProposalsCardProps {
  /** In the order in which somebody comes to them. */
  proposals: readonly GraphEntry[]
  /** Everything that the person may see, for the names at the ends of a link. */
  byKey: ReadonlyMap<string, GraphEntry>
  names: Names | undefined
  open: string | null
  /** So many of them may be approved with one press. */
  sure: number
  /** Null: there is nothing among them that the person may decide. */
  minutes: number | null
  /** So many wait that the picture does not show, and what shows them. */
  hidden: number
  onShowHidden(): void
  /** So many wait in the tab Entries, because they are no proposals, and its address. */
  inEntries: number
  entriesHref: string
  ahead: ReadAhead
  shown: number
  onShown(count: number): void
  /** The decision of a line that is on its way, and why the last one did not go through. */
  sending: string | null
  refused: { key: string; error: unknown } | null
  hrefOf(key: string): string
  onFollow(): void
  /** `read`: what the line stands for, as it was read for it. */
  onApprove(entry: GraphEntry, read: CompanyMapEntry): void
  /** It could not be read, so nobody approves it from its line: opened, it says so, and can be read again. */
  onLook(entry: GraphEntry): void
  onReject(entry: GraphEntry): void
  onTogether(): void
  /** What the person just did. */
  done: ReactNode
  end?: ReactNode
  headingRef?: Ref<HTMLHeadingElement>
}

const ICON_BUTTON = 'grid h-8 w-10 shrink-0 place-items-center rounded-full border border-border bg-raised outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 pointer-coarse:size-11'

export function ProposalsCard({ proposals, byKey, names, open, sure, minutes, hidden, onShowHidden, inEntries, entriesHref, ahead, shown, onShown, sending, refused, hrefOf, onFollow, onApprove, onLook, onReject, onTogether, done, end, headingRef }: ProposalsCardProps) {
  const { t } = useTranslation()
  const count = proposals.length
  const lines = useMemo(() => linesOf(proposals, shown), [proposals, shown])
  const reads = useReads(ahead, lines)
  const isSecondHalf = useSecondHalf(lines[0] ? lines.map(graphKey).join(' ') : null)
  const more = count - lines.length
  return (
    <section aria-labelledby="map-proposals" className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-raised p-4 shadow-lift-1" data-proposals={count}>
      <div className="flex min-w-0 items-center justify-between gap-2">
        <h2 id="map-proposals" ref={headingRef} tabIndex={-1} className="min-w-0 wrap-anywhere text-label-lg font-semibold outline-none">{count === 0 ? t('companyMap.graph.decide.none') : t('companyMap.graph.decide.title', { count, number: formatNumber(count) })}</h2>
        {end}
      </div>
      {done}
      {minutes !== null && count > 0 && <p className="text-label-sm text-secondary" data-proposals-left={minutes}>{t('companyMap.graph.decide.left', { count: minutes, number: formatNumber(minutes) })}</p>}
      {sure > 0 && <PrimaryButton className="self-start" onClick={onTogether} disabled={sending !== null} data-approve-sure={sure}>{t('companyMap.graph.decide.sure', { count: sure, number: formatNumber(sure) })}</PrimaryButton>}
      {count > 0 && (
        <ul
          role="list" className="flex min-w-0 flex-col divide-y divide-border" onClickCapture={isSecondHalf}
          // a key that is held down would approve one after the other
          onKeyDown={(event) => { if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault() }}
          onClick={({ target }) => { if (target instanceof Element && target.closest('[data-proposal-open]')) onFollow() }}
        >
          {lines.map((entry) => {
            const key = graphKey(entry)
            return <Line key={key} entry={entry} byKey={byKey} names={names} isOpen={key === open} read={reads.get(key)} isSending={sending === key} isBusy={sending !== null} refused={refused?.key === key ? refused.error : null} href={hrefOf(key)} onApprove={onApprove} onLook={onLook} onReject={onReject} />
          })}
        </ul>
      )}
      {more > 0 && <SecondaryButton className="self-start" onClick={() => onShown(shown + MORE_LINES)} data-proposals-more={more}>{t('companyMap.graph.beside.more', { count: Math.min(more, MORE_LINES) })}</SecondaryButton>}
      {hidden > 0 && (
        <div className="flex min-w-0 flex-col items-start gap-2 text-label-sm" data-proposals-hidden={hidden}>
          <p className="text-secondary">{t('companyMap.graph.decide.hidden', { count: hidden, number: formatNumber(hidden) })}</p>
          <SecondaryButton onClick={onShowHidden}>{t('companyMap.graph.decide.showHidden')}</SecondaryButton>
        </div>
      )}
      {inEntries > 0 && (
        <p className="min-w-0 text-label-sm text-secondary wrap-anywhere" data-proposals-in-entries={inEntries}>
          {t('companyMap.graph.decide.inEntries', { count: inEntries, number: formatNumber(inEntries) })}{' '}
          <ShellLink href={entriesHref} className={LINK}>{t('companyMap.graph.decide.toEntries')}</ShellLink>
        </p>
      )}
    </section>
  )
}

/** "Contract is signed by Customer", or the name with what it is. */
export function saidOf(entry: GraphEntry, byKey: ReadonlyMap<string, GraphEntry>): { from: string; word: string; to: string } | null {
  const [from, to] = entry.kind === 'link' ? [byKey.get(entry.from ?? ''), byKey.get(entry.to ?? '')] : []
  // one that a program found is called "Contract → Customer" and has no word of its own
  return from && to && !nameOf(entry).includes(' → ') ? { from: nameOf(from), word: nameOf(entry), to: nameOf(to) } : null
}
/** In one line: what was counted for it, or which paper says it, or where it stands. */
function restsOn(t: TFunction, entry: GraphEntry, names: Names | undefined): string {
  const { keys, papers, sources, kind } = entry
  if (keys) return t('companyMap.graph.decide.keysInLine', { found: formatNumber(keys.found), of: formatNumber(keys.of), count: keys.of })
  if (papers && papers.length > 0) return t('companyMap.graph.decide.outOf', { papers: formatList(papers.map((paper) => nameOf({ title: paper, id: paper }))) })
  return [kindWord(t, kind), ...sources.map((source) => sourceWord(source, names))].join(', ')
}

function Line({ entry, byKey, names, isOpen, read, isSending, isBusy, refused, href, onApprove, onLook, onReject }: {
  entry: GraphEntry; byKey: ReadonlyMap<string, GraphEntry>; names: Names | undefined; isOpen: boolean; read: CompanyMapEntry | 'failed' | undefined; isSending: boolean; isBusy: boolean; refused: unknown; href: string
  onApprove(entry: GraphEntry, read: CompanyMapEntry): void; onLook(entry: GraphEntry): void; onReject(entry: GraphEntry): void
}) {
  const { t } = useTranslation()
  const [Icon, said, title] = [KIND_ICON[entry.kind], saidOf(entry, byKey), nameOf(entry)]
  const name = said ? `${said.from} ${said.word} ${said.to}` : title
  const { share } = entry
  const blocks = read && read !== 'failed' ? read.blocks : []
  // what was read is newer than the graph, which hears of an entry when that one changes and not when another one with its name goes
  const keeps = read && read !== 'failed' ? (read.keeps ?? undefined) : entry.keeps
  // what this person wrote somebody else has to approve. They see it before they press
  const isYours = keeps === 'yours' || blocks.includes('you_wrote')
  const why = isYours ? t('companyMap.graph.decide.youWrote') : keeps !== undefined ? t(`companyMap.graph.decide.keeps.${keeps}`) : blocks.length > 0 ? t('companyMap.graph.decide.notYet') : null
  return (
    <li className="flex min-w-0 flex-col gap-1.5 py-2.5 first:pt-0 last:pb-0" data-proposal-line={graphKey(entry)}>
      <div className="flex min-w-0 items-start gap-2">
        <div className="min-w-0 flex-1 text-label-sm">
          <ShellLink href={href} aria-current={isOpen || undefined} className="inline-block min-w-0 rounded-sm outline-none hover:text-accent focus-visible:ring-2 focus-visible:ring-accent wrap-anywhere aria-[current]:text-accent pointer-coarse:-my-1.5 pointer-coarse:py-3 pointer-coarse:pe-3" data-proposal-open="">
            <Icon aria-hidden="true" className="me-1 inline size-3.5 align-[-0.15em] text-secondary" />
            {said ? <><strong dir="auto" className="font-semibold">{said.from}</strong> <span dir="auto">{said.word}</span> <strong dir="auto" className="font-semibold">{said.to}</strong></> : <strong dir="auto" className="font-semibold">{title}</strong>}
          </ShellLink>
          <p dir="auto" className="text-secondary wrap-anywhere">{restsOn(t, entry, names)}{share !== undefined && <span className="tabular-nums">, {t('companyMap.graph.decide.howSure', { share: shareWord(share) })}</span>}</p>
          {why !== null && <p className="text-secondary" data-line-why={isYours ? 'you_wrote' : (keeps ?? blocks[0])}>{why}</p>}
        </div>
        {why === null && (
          <button type="button" className={`${ICON_BUTTON} text-success`} onClick={() => (read === 'failed' ? onLook(entry) : read && onApprove(entry, read))} disabled={isBusy || read === undefined} aria-busy={isSending || undefined} aria-label={t('companyMap.graph.decide.approve', { title: name })} title={t('studio.map.decide.approve')} data-line-approve={read === undefined ? 'reads' : ''}><Check aria-hidden="true" className="size-4" /></button>
        )}
        <button type="button" className={ICON_BUTTON} onClick={() => onReject(entry)} disabled={isBusy} aria-label={t('companyMap.graph.decide.reject', { title: name })} title={t('studio.map.decide.reject')} data-line-reject=""><X aria-hidden="true" className="size-4" /></button>
      </div>
      {refused !== null && <div data-line-refused=""><Problem error={refused} /></div>}
    </li>
  )
}

