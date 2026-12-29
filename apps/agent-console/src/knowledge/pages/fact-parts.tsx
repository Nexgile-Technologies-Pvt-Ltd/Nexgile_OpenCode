/** What the pages of the facts share: a fact as a sentence, the document behind it, and the way back. */
import type { ReactNode } from 'react'
import { type Shown, useAnswer, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { documentPath, factsPath } from '../address.ts'
import { calledIn, type Fact, type FactsView, type Kinds, linkWords } from '../facts.ts'
import type { OneBase } from '../words.ts'
import { placeText } from './DocumentText.tsx'

/** Read again soon while a model reads documents, or while the facts of a new version are compared with its texts. */
export const useFacts = (area: string, base: string): Shown<FactsView> =>
  useAnswer('knowledge_facts.view', { params: { area, base } }, { every: (last) => (last?.isComparing || last?.readings[0]?.state === 'open' ? 3_000 : 30_000) })

/** `Unit U-7`. With `onPress`, a press puts it into the middle of the picture. */
export function ThingName({ map, thing, onPress }: { map: Kinds; thing: Fact['from'] | { id: string; kind: string; name: string }; onPress?: ((id: string) => void) | undefined }) {
  const called = <bdi>{calledIn(map, thing)}</bdi>
  if (!onPress) return called
  return (
    <button type="button" data-thing={thing.id} onClick={() => onPress(thing.id)} className="inline max-w-full text-start font-medium underline decoration-control underline-offset-2 wrap-anywhere hover:decoration-current pointer-coarse:min-h-11">
      {called}
    </button>
  )
}

/** `Pump P-20 is built into Unit U-7`. */
export const Sentence = ({ map, fact: { from, link, to }, onPress }: { map: Kinds; fact: Fact; onPress?: (id: string) => void }) => (
  <>
    <ThingName map={map} thing={from} onPress={onPress} /> {linkWords(map, link)} <ThingName map={map} thing={to} onPress={onPress} />
  </>
)

const MARK = '\u0000'
/** A link or a name between the quotation marks of the language. */
export function Quoted({ children }: { children: ReactNode }) {
  const [before, behind] = useTexts().t('bases.quoted', { name: MARK }).split(MARK)
  return (
    <>
      {before}
      {children}
      {behind}
    </>
  )
}

export interface FactPlace {
  area: string
  base: OneBase
  /** The version that was asked. */
  version: number
}

/** The document that says it, at the place where it stands. */
export function FactSourceLink({ area, base, version, fact: { document, place, part }, number, className = 'underline underline-offset-2' }: FactPlace & { fact: Fact; number?: number; className?: string }) {
  const texts = useTexts()
  // the first heading of a document is mostly its title, which stands in front
  const where = place.startsWith(`${document.title} > `) ? place.slice(document.title.length + 3) : place === document.title ? '' : place
  return (
    <Link to={documentPath(area, base.id, { name: document.name, version: version === base.inUse || version === 0 ? null : version, part })} className={className}>
      {number !== undefined && `${number} `}
      <bdi>{[visible(document.title), where !== '' && placeText(texts, where)].filter(Boolean).join(', ')}</bdi>
    </Link>
  )
}

export function BackToFacts({ area, base, children }: { area: string; base: string; children?: ReactNode }) {
  const { t } = useTexts()
  return (
    <p className="mb-2 flex flex-wrap items-center gap-x-4">
      <Link to={factsPath(area, base)} className="inline-flex min-h-8 items-center gap-1 text-label underline-offset-2 hover:underline pointer-coarse:min-h-11">
        <span aria-hidden>←</span> {t('bases.tab.facts')}
      </Link>
      {children}
    </p>
  )
}
