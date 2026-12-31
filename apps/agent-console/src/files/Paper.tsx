/** The picture of one page with what is marked on it: words, and everything else that was found there, each kind of thing with a colour of its own. The text always stands upright, also when the photo was taken from the side. */
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { useTexts } from '../state/console.tsx'
import { Button } from '../ui/Button.tsx'
import { Notice } from '../ui/Notice.tsx'
import { Waiting } from '../ui/Page.tsx'
import { pieceAt, piecesShown, type PieceView } from './found.ts'
import { type Box, boxOfPage, boxOfPiece, boxOfWords, isUnsure, wordAt, wordsOf, type PageView, type WordView } from './recognised.ts'

export const textOf = ({ x, y, width, height }: Box): string => [x, y, width, height].map((one) => one.toFixed(1)).join(' ')
export const turnOf = ({ width, height, angle }: PageView): string => `rotate(${-angle} ${width / 2} ${height / 2})`

interface PaperProps {
  /** The address of the picture. */
  address: string
  /** Of the picture, for whoever does not see it. */
  label: string
  page: PageView
  /** So that the part around one word can be shown a second time without asking for the picture again. */
  sheet: string
  /** The numbers of the words that the person looks for. */
  chosen: readonly number[]
  onWord(word: WordView): void
  /** The numbers of the things on the page that the person looks for. */
  chosenPieces: readonly number[]
  onPiece(piece: PieceView): void
}

export function Paper({ address, label, page, sheet, chosen, onWord, chosenPieces, onPiece }: PaperProps) {
  const { t } = useTexts()
  const [isLarge, setLarge] = useState(false)
  const [state, setState] = useState<'comes' | 'here' | 'broken'>('comes')
  const room = useRef<HTMLDivElement>(null)
  const paper = useRef<SVGGElement>(null)
  const words = wordsOf(page)
  const pieces = piecesShown(page).filter(({ number, corrected }) => corrected?.isGone !== true || chosenPieces.includes(number))
  // a line around each word of a letter written by hand would hide what the person has to read
  const isMarked = page.state === 'read' && words.some(isUnsure)
  const marked = new Set(chosen)
  const first = chosen[0] === undefined ? (chosenPieces[0] === undefined ? undefined : `piece-${chosenPieces[0]}`) : String(chosen[0])
  // the word comes to the middle of the large page. The page around it stays where it is: what was pressed shows the word too
  useEffect(() => {
    const mark = first !== undefined && isLarge ? paper.current?.querySelector(`[data-mark="${first}"]`) : null
    if (!mark || !room.current) return
    const [here, there] = [room.current.getBoundingClientRect(), mark.getBoundingClientRect()]
    room.current.scrollBy(there.x + there.width / 2 - here.x - here.width / 2, there.y + there.height / 2 - here.y - here.height / 2)
  }, [first, isLarge])
  const press = (event: MouseEvent): void => {
    const way = paper.current?.getScreenCTM()
    if (!way) return
    const at = new DOMPoint(event.clientX, event.clientY).matrixTransform(way.inverse())
    const word = wordAt(page, at.x, at.y)
    const piece = pieceAt(page, at.x, at.y)
    // a printed word in a table is a word, and what the first reading took for words in a note by hand belongs to the note
    if (piece && (!word || word.isReplaced || piece.content.kind !== 'table')) onPiece(piece)
    else if (word) onWord(word)
  }
  if (state === 'broken')
    return (
      <Notice kind="bad" title={t('paper.page.broken')}>
        <p>{t('paper.page.broken.more')}</p>
        <Button className="mt-2" onClick={() => setState('comes')}>
          {t('shell.again')}
        </Button>
      </Notice>
    )
  return (
    <div>
      {state === 'comes' && <Waiting label={t('paper.page.comes')} />}
      <div className={state === 'comes' ? 'h-0 overflow-hidden' : ''}>
        <div ref={room} role="group" tabIndex={isLarge ? 0 : undefined} aria-label={isLarge ? label : undefined} className={`paper rounded-lg border bg-sunken ${isLarge ? 'max-h-[75vh] overflow-auto' : ''}`}>
          {/* whoever does not use a mouse finds each word by the field below, and each place by its button */}
          <svg role="img" aria-label={label} viewBox={textOf(boxOfPage(page))} onClick={press} className={`mx-auto block ${isLarge ? 'w-[200%] max-w-none' : 'max-h-[75vh] w-full'}`}>
            <g ref={paper} transform={turnOf(page)}>
              <image id={sheet} href={address} width={page.width} height={page.height} preserveAspectRatio="none" onLoad={() => setState('here')} onError={() => setState('broken')} />
              {pieces.map((piece) => (
                <PieceMark key={`piece-${piece.number}`} piece={piece} page={page} isChosen={chosenPieces.includes(piece.number)} />
              ))}
              {words.map((word) => marked.has(word.number) ? <Mark key={word.number} word={word} angle={page.angle} look="chosen" /> : isMarked && isUnsure(word) && <Mark key={word.number} word={word} angle={page.angle} look="unsure" />)}
            </g>
          </svg>
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 text-label text-secondary">{[pieces.length > 0 && t('paper.page.frames'), isMarked && t('paper.page.marks'), words.length > 0 && t(page.mayCorrect ? 'paper.page.press' : 'paper.page.press.look')].filter(Boolean).join(' ')}</p>
          <Button aria-pressed={isLarge} onClick={() => setLarge(!isLarge)}>
            {t('paper.page.larger')}
          </Button>
        </div>
      </div>
    </div>
  )
}

/** A frame around a thing on the page, in the colour that its kind has in the list too. */
function PieceMark({ piece: { number, content, x, y, w, h }, page, isChosen }: { piece: PieceView; page: PageView; isChosen: boolean }) {
  const { angle } = page
  // so that the line hides nothing of what somebody wrote
  const gap = Math.max(page.width, page.height) * 0.006
  const line = { x: x - w / 2 - gap, y: y - h / 2 - gap, width: w + 2 * gap, height: h + 2 * gap, rx: gap / 2, vectorEffect: 'non-scaling-stroke' } as const
  return (
    <g data-mark={`piece-${number}`} transform={`rotate(${angle} ${x} ${y})`} className={`paper-piece piece-${content.kind}`} data-chosen={isChosen || undefined}>
      <rect {...line} className="paper-edge" />
      <rect {...line} />
    </g>
  )
}

/** A line around a word. The white one below keeps it to be seen on a dark photo. `gap`: so much is free between them. */
export function Mark({ word: { number, x, y, w, h }, angle, look, gap = h * 0.35 }: { word: Pick<WordView, 'number' | 'x' | 'y' | 'w' | 'h'>; angle: number; look: 'unsure' | 'chosen'; gap?: number }) {
  const line = { x: x - w / 2 - gap, y: y - h / 2 - gap, width: w + 2 * gap, height: h + 2 * gap, rx: gap, vectorEffect: 'non-scaling-stroke' } as const
  return (
    <g data-mark={number} transform={`rotate(${angle} ${x} ${y})`} className={`paper-${look}`}>
      <rect {...line} className="paper-edge" />
      <rect {...line} />
    </g>
  )
}

/** The part of the page around a few words, so large that a person can read them. `piece`: around a thing that was found there. */
export function PartOfPaper({ page, sheet, words = [], piece, label }: { page: PageView; sheet: string; words?: readonly WordView[]; piece?: PieceView; label: string }) {
  return (
    <svg role="img" aria-label={label} viewBox={textOf(piece ? boxOfPiece(page, piece) : boxOfWords(page, words))} className={`block w-full rounded-lg border bg-sunken ${piece ? 'max-h-48' : 'max-h-24'}`}>
      <g transform={turnOf(page)}>
        <use href={`#${sheet}`} />
        {piece && <PieceMark piece={piece} page={page} isChosen />}
        {words.map((word) => (
          <Mark key={word.number} word={word} angle={page.angle} look="chosen" />
        ))}
      </g>
    </svg>
  )
}
