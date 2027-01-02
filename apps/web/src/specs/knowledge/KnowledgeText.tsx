/**
 * TRC-6: the text of a knowledge file as agents read it, with its headings as a table of contents, and the passage that the
 * address names marked in it: by a line under the words and a colour, and in words for a screen reader. The parts of a long
 * file come as the reader asks for them.
 *
 * SRC-16: words that were left out for the agent stand in their place, marked and with the reason, for the person.
 *
 * KNW-4: a transcript is shown as its lines, and what decided something is marked and leads to its card.
 */
import { Fragment, useEffect, useMemo, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_LEFT_OUT_CHARS, type KnowledgeLeftOutWhy, type KnowledgeText as Text, type KnowledgeTextPart, type KnowledgeTextPassage } from '@nexgile/platform-client/schemas/knowledge-text'
import { SecondaryButton } from '../../pages/page-parts'
import { shownLines } from '@nexgile/file-readers/transcript-text'
import { partAt, secondOfHeading, type BlockAt } from './meeting/model'
import { DecidedWords, SpokenLines, type TextOfMeeting } from './meeting/SpokenLines'
import { langOf } from '../text-lang'
import { leftOutPieces, markIn, piecesOf, textBlocks, type Span } from './text-blocks'

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
const MARK = 'rounded-sm bg-info/25 text-foreground underline decoration-info decoration-2 underline-offset-4 outline-none'

export interface KnowledgeTextProps {
  text: Text
  /** Which parts are on their way. */
  loading: 'earlier' | 'later' | 'jump' | null
  onEarlier(): void
  onLater(): void
  /** A heading of the contents: its part is shown. */
  onPart(part: number): void
  /** The part to scroll to, once: that of the passage, or the one that was asked for. */
  target: { part: number; round: number } | null
  /** KNW-4: the file may come from a meeting: a transcript is shown line by line, and what decided something leads to its card. */
  meeting?: TextOfMeeting | undefined
}

type Passage = Pick<KnowledgeTextPassage, 'start' | 'end'> | null

export function KnowledgeTextView({ text, loading, onEarlier, onLater, onPart, target, meeting }: KnowledgeTextProps) {
  const { t } = useTranslation()
  const box = useRef<HTMLDivElement>(null)
  const lang = useMemo(() => langOf(text.parts.map((p) => p.text).join('\n')), [text.parts])
  const [first, last] = [text.parts[0]?.part ?? 0, text.parts.at(-1)?.part ?? -1]
  const openedAt = useRef(meeting?.onOpenedAt)
  openedAt.current = meeting?.onOpenedAt
  useEffect(() => {
    const view = box.current
    if (!view || !target) return
    const at = (target.round === 0 ? view.querySelector('[data-passage-mark]') : null) ?? view.querySelector(`[data-text-part="${target.part}"]`)
    if (at) view.scrollTop += at.getBoundingClientRect().top - view.getBoundingClientRect().top - (target.round === 0 ? view.clientHeight / 3 : 0)
    // a passage at the end of the text stands low in the box, and the box itself may reach below what the window shows
    if (target.round === 0) at?.scrollIntoView({ block: 'nearest' })
    const line = target.round === 0 ? at?.closest<HTMLElement>('[data-spoken-line]') : null
    if (line) openedAt.current?.(Number(line.dataset.spokenLine))
  }, [target])

  // a card asked for the words of its minute: they come into view, after their part was read where it is not here yet
  const shown = meeting?.shown ?? null
  const isShown = useRef(shown)
  useEffect(() => {
    const view = box.current
    if (!view || !shown || isShown.current === shown) return
    const part = partAt(text.contents, shown.second)
    const lines = [...view.querySelectorAll<HTMLElement>('[data-spoken-line]')]
    const at = (second: number | undefined) => lines.find((l) => Number(l.dataset.spokenLine) === second)
    const line = at(shown.second) ?? (text.parts.some((p) => p.part === part) ? at(lines.map((l) => Number(l.dataset.spokenLine)).filter((s) => s < shown.second).at(-1)) : undefined)
    if (line) {
      isShown.current = shown
      view.scrollTop += line.getBoundingClientRect().top - view.getBoundingClientRect().top - view.clientHeight / 3
      // the box itself may stand below what the window shows
      line.scrollIntoView({ block: 'nearest' })
    } else if (part !== null && loading === null) onPart(part)
  }, [shown, text, loading, onPart])
  // the lines of a transcript begin with their times: the times once more beside them would only take their room
  const isSpoken = meeting !== undefined && text.contents.some((h) => secondOfHeading(h.text) !== null)
  // the contents of a very long meeting are cut: the blocks that are here count too
  const begins = useMemo(() => [...text.contents, ...text.parts.flatMap((p) => p.headings)].flatMap((h) => secondOfHeading(h.text) ?? []).sort((a, b) => a - b), [text])
  const blockBegins: BlockAt = (second) => begins.findLast((begin) => begin <= second) ?? null
  let heading: string | null = null

  return (
    <div className={`flex min-w-0 flex-col gap-3 ${isSpoken ? '' : 'lg:flex-row'}`} data-knowledge-text="" data-knowledge-text-parts={text.total}>
      {text.contents.length > 1 && (
        <details open={(!isSpoken && text.contents.length <= 12) || undefined} className={`min-w-0 shrink-0 rounded-md border border-border p-2 text-label-sm ${isSpoken ? '' : 'lg:w-64 lg:self-start'}`} data-knowledge-contents="">
          <summary className={`min-h-6 cursor-pointer rounded-sm font-medium ${FOCUS}`}>{t('specs.knowledge.file.contents')}</summary>
          <nav aria-label={t('specs.knowledge.file.contents')} tabIndex={0} className={`max-h-[60vh] overflow-auto ${FOCUS}`}>
            {text.contents.some((h) => h.about) && <p className="py-1 text-foreground/70">{t('specs.knowledge.file.about')}</p>}
            <ul className="flex flex-col py-1">
              {text.contents.map((h, i) => (
                <li key={`${h.part}:${i}`} style={{ paddingInlineStart: `${Math.min(h.depth - 1, 5) * 0.75}rem` }}>
                  <button type="button" onClick={() => onPart(h.part)} className={`min-h-6 w-full break-words rounded-sm py-0.5 text-start underline-offset-2 hover:underline ${FOCUS}`} dir="auto" data-contents-part={h.part}>
                    {h.text}
                  </button>
                  {h.about && (
                    <p className="break-words pb-1 text-foreground/70" dir="auto" data-contents-about="">
                      {h.about}
                    </p>
                  )}
                </li>
              ))}
            </ul>
            {text.contentsLeftOut > 0 && <p className="text-foreground/70">{t('specs.knowledge.file.contentsLeftOut', { count: text.contentsLeftOut })}</p>}
          </nav>
        </details>
      )}
      {/* Focusable, so a keyboard scrolls it (axe: scrollable-region-focusable). `relative`: the words for the ear beside a mark belong to this box; without
          it they stood far below on the page, which could be scrolled into nothing, and Safari did so to show the mark */}
      <div ref={box} data-keeps-place="text" role="region" aria-label={t('specs.knowledge.file.text')} aria-busy={loading !== null} tabIndex={0} className={`relative max-h-[75vh] min-w-0 flex-1 overflow-auto rounded-md border border-border p-3 text-sm leading-relaxed ${FOCUS}`} data-knowledge-text-view="" lang={lang}>
        {first > 0 && (
          <SecondaryButton onClick={onEarlier} disabled={loading !== null} data-text-earlier="">
            {t(loading === 'earlier' ? 'specs.knowledge.file.loading' : 'specs.knowledge.file.earlier')}
          </SecondaryButton>
        )}
        {text.parts.map((part, i) => {
          // the parts of one long turn have its heading once: over the first
          heading = part.headings.at(-1)?.text ?? heading ?? text.contents.filter((h) => h.part <= part.part).at(-1)?.text ?? null
          return <TextPart key={part.part} part={part} passage={text.passage} newPage={part.page !== null && part.page !== text.parts[i - 1]?.page ? part.page : null} heading={heading} meeting={meeting} blockBegins={blockBegins} />
        })}
        {last + 1 < text.total && (
          <SecondaryButton onClick={onLater} disabled={loading !== null} data-text-later="">
            {t(loading === 'later' ? 'specs.knowledge.file.loading' : 'specs.knowledge.file.later')}
          </SecondaryButton>
        )}
      </div>
    </div>
  )
}

/** The size of a heading by its depth; the page's own headings are above it. */
const HEADING = ['text-lg font-semibold', 'text-base font-semibold', 'text-sm font-semibold']

const LEFT_OUT: Record<KnowledgeLeftOutWhy, string> = { speaks_to_ai: 'specs.knowledge.file.leftOut.speaksToAi', unseen: 'specs.knowledge.file.leftOut.unseen' }

/** Text of a part, with what was left out for the agent put back and marked. */
function Words({ text, leftOut }: { text: string; leftOut: KnowledgeTextPart['leftOut'] }) {
  const { t } = useTranslation()
  if (!leftOut) return text
  return leftOutPieces(text, leftOut).map((piece, i) =>
    typeof piece === 'string' ? (
      <Fragment key={i}>{piece}</Fragment>
    ) : (
      <span key={i} className="rounded-sm border border-dashed border-destructive/50 bg-destructive/5 px-1 font-normal [box-decoration-break:clone]" data-left-out={piece.why}>
        <strong className="text-label-sm font-medium">{t(LEFT_OUT[piece.why])}</strong> {piece.words}
        {piece.words.length === KNOWLEDGE_LEFT_OUT_CHARS && '…'}
      </span>
    ),
  )
}

interface TextPartProps {
  part: KnowledgeTextPart
  passage: Passage
  newPage: number | null
  heading: string | null
  meeting: TextOfMeeting | undefined
  blockBegins: BlockAt
}

function TextPart({ part, passage, newPage, heading, meeting, blockBegins }: TextPartProps) {
  const { t } = useTranslation()
  const { text } = part
  const mark = markIn(passage, part.part, text)
  // a passage of which only the heading is known: its headings are marked
  const isHeading = passage?.start != null && passage.end === null && passage.start.part === part.part
  const lines = meeting && heading !== null ? shownLines(heading, text) : null
  const words = (span: Span): ReactNode =>
    piecesOf(span, mark).map((piece) =>
      piece.marked ? (
        <mark key={piece.from} className={MARK} tabIndex={mark!.starts && piece.from === mark!.from ? -1 : undefined} data-passage-mark="">
          {mark!.starts && piece.from === mark!.from && <span className="sr-only">{t('specs.knowledge.file.markStart')} </span>}
          <Words text={text.slice(piece.from, piece.to)} leftOut={part.leftOut} />
          {mark!.ends && piece.to === mark!.to && <span className="sr-only"> {t('specs.knowledge.file.markEnd')}</span>}
        </mark>
      ) : (
        <Words key={piece.from} text={text.slice(piece.from, piece.to)} leftOut={part.leftOut} />
      ),
    )
  /** The words of something that is no transcript, with those marked that decided something. */
  const decided = (span: Span): ReactNode => (meeting && meeting.points.length > 0 ? <DecidedWords text={text} span={span} points={meeting.points} onCard={meeting.onCard} words={words} /> : words(span))
  return (
    <div className={`flex min-w-0 flex-col ${lines ? '' : 'gap-2 py-1.5'}`} data-text-part={part.part}>
      {newPage !== null && <p className="border-t border-border pt-1 text-label-sm text-foreground/70" data-text-page={newPage}>{t('specs.knowledge.file.page', { page: newPage })}</p>}
      {part.headings.map((h, i) => (
        <p key={i} role="heading" aria-level={Math.min(h.depth + 2, 6)} dir="auto" className={lines && !isHeading ? 'sr-only' : `break-words ${HEADING[Math.min(h.depth - 1, 2)]}`}>
          {isHeading && i === part.headings.length - 1 ? (
            <mark className={MARK} tabIndex={-1} data-passage-mark="">
              <span className="sr-only">{t('specs.knowledge.file.markSection')} </span>
              <Words text={h.text} leftOut={part.leftOut} />
            </mark>
          ) : (
            <Words text={h.text} leftOut={part.leftOut} />
          )}
        </p>
      ))}
      {lines && <SpokenLines lines={lines} text={text} meeting={meeting!} blockBegins={blockBegins} words={words} />}
      {!lines && textBlocks(text).map((block, i) =>
        block.kind === 'text' ? (
          <p key={i} dir="auto" className="whitespace-pre-wrap break-words">
            {decided(block.span)}
          </p>
        ) : (
          <div key={i} className={`max-w-full overflow-x-auto ${FOCUS}`} role="region" aria-label={t('specs.knowledge.file.table')} tabIndex={0}>
            <table className="border-collapse text-label-sm">
              <thead>
                <tr>
                  {block.heading.map((cell, k) => (
                    <th key={k} scope="col" dir="auto" className="border border-border bg-foreground/[0.04] px-2 py-1 text-start align-top font-medium">{decided(cell)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, k) => (
                      <td key={k} dir="auto" className="border border-border px-2 py-1 align-top">{decided(cell)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ),
      )}
    </div>
  )
}
