/**
 * A place of a project where nothing is yet (HLP-3): what it is for in one sentence, the way that is best for most people, up to
 * three others, and beside them the card that explains the word of the place (`place-word.ts`).
 *
 * `ways` are those that this person can go, the best first. Somebody who can go none reads who can, and gets a good example: a
 * button that would only be refused is never shown. A search or a filter that finds nothing is something else: `NothingFound`.
 */
import { useContext, useEffect, useLayoutEffect, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { EmptyWays, type OtherWays } from '../components/EmptyWays'
import { useOnlyReadWords } from '../components/only-read'
import type { PieceAction } from '../components/piece-actions'
import { WordTip } from '../components/WordTip'
import { PlaceWordContext } from './place-word'
import { EMPTY_PLACES, type EmptyPlace } from './places'
import { goodExample } from './words'
import './place-empty.css'

const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect
const isWay = (way: PieceAction | false | null | undefined): way is PieceAction => Boolean(way)

/** What a page offers to somebody who begins, with the card of the page's word beside it. `mayMake`: this person may make one. */
export function BesideWord({ mayMake, children, intro = false }: { mayMake: boolean; children: ReactNode; intro?: boolean }) {
  const about = useContext(PlaceWordContext)
  const onEmpty = about?.onEmpty
  useBeforePaint(() => {
    onEmpty?.({ mayMake })
    return () => onEmpty?.(false)
  }, [onEmpty, mayMake])
  const isOpen = about?.tip.isOpen
  return (
    <div className="@container min-w-0">
      <div className={intro ? 'place-empty-layout' : `grid min-w-0 items-start gap-4 ${isOpen ? '@2xl:grid-cols-[17rem_minmax(0,1fr)]' : ''}`}>
        {isOpen && <WordTip tip={about.tip} words={about.words} illustrated={intro} />}
        {children}
      </div>
    </div>
  )
}

export interface PlaceEmptyProps {
  place: EmptyPlace
  ways: ReadonlyArray<PieceAction | false | null | undefined>
  /** This person may make the first one; false where the ways are others, such as writing feedback in a place that somebody else sets up. */
  mayMake?: boolean
  /** In the place of the usual heading and sentence. */
  heading?: string | undefined
  sentence?: string | undefined
  /** In the place of who can do it. */
  note?: string | undefined
}

export function PlaceEmpty({ place, ways, mayMake, heading: ownHeading, sentence, note }: PlaceEmptyProps) {
  const { t } = useTranslation()
  const onlyRead = useOnlyReadWords()
  const { icon, heading, sentence: usual, word } = EMPTY_PLACES[place]
  const [main, ...others] = ways.filter(isWay)
  const may = mayMake ?? main !== undefined
  const example: PieceAction = { label: t('specs.pieces.tip.example'), href: goodExample(word) }
  return (
    <div className="min-w-0" data-place-empty={place}>
      <BesideWord mayMake={may} intro>
        <EmptyWays icon={icon} heading={ownHeading ?? t(heading)} sentence={sentence ?? t(usual)} note={onlyRead ?? (may ? undefined : note ?? t('specs.help.empty.who'))} main={main ?? example} others={others.slice(0, 3) as unknown as OtherWays} />
      </BesideWord>
    </div>
  )
}
