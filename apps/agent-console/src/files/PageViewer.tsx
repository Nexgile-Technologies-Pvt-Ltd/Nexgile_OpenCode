/**
 * The pages of a scan or a photo (docs/agents/files.md): the page as a picture, the words that a person has to look at, everything else that was found
 * there (`FoundPart.tsx`), and the places where the values stand that an agent has given. The Runtime decides who may open the file, and who may say what a word is.
 */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react'
import { addressOf, type Answer } from '../api/client.ts'
import { withLateTexts } from '../i18n/index.ts'
import { OpenPage } from '../shell/OpenPage.tsx'
import { areaPath } from '../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../state/console.tsx'
import { Button } from '../ui/Button.tsx'
import { FIELD } from '../ui/field.ts'
import { Link } from '../ui/Link.tsx'
import { visible } from '../ui/outside.ts'
import { KnownPart } from '../ui/Page.tsx'
import { useFocusAfterDrawing } from '../ui/use-focus.ts'
import { Said, useHeard } from '../ui/Voice.tsx'
import { wholeNumberOf } from '../ui/whole-number.ts'
import { Paper, PartOfPaper } from './Paper.tsx'
import type { FoundPartProps, ReadingView } from './FoundPart.tsx'
import { askAgainIn } from './found.ts'
import { isUnsure, keyOfPlaced, lineOf, type PageView, type Placed, placesOf, textOfLine, type Value, wordsOf, type WordView } from './recognised.ts'
import { MOST_WAITED_MS } from './waits.ts'
import { WordForm } from './WordForm.tsx'

/** What was found beside the words: most files have none of it. */
const FOUND = { path: 'files/found', load: async () => (await withLateTexts(import('./FoundPart.tsx'), 'files', 'paper', 'pieces')).FoundPart }

/** So many at first, and all with a click. */
const FIRST_WORDS = 20
const FIRST_VALUES = 12
/** Words that are found by a few letters. */
const MOST_FOUND = 20
const FEWEST_LETTERS = 2

export interface PageViewerProps {
  area: string
  file: { id: string; name: string }
  /** What somebody has done with the file: it is looked for on each page. `title` says what it is. */
  values: readonly Value[]
  title: string
  page: number
  goTo(page: number): void
  /** A word was corrected: what else on the page says how many are left asks again. */
  onCorrected?(): Promise<void>
  /** On the page of the file alone: what was found stands beside the picture. Elsewhere a link leads there. */
  isAlone?: boolean
  /** Of the headings in it. Left out: those below the heading of the part of a page that shows the file. */
  level?: Level
  /** On that page: what stands beside both of them. */
  beside?: ReactNode
}

export function PageViewer({ area, file, page, goTo, ...rest }: PageViewerProps) {
  const { t } = useTexts()
  const { address } = useConsole()
  const alone = areaPath(area, 'file', file.id, String(page))
  const pages = useAnswer('files.pages', { params: { area, file: file.id } }, { timeoutMs: MOST_WAITED_MS })
  const read = pages.data?.pages ?? []
  const count = pages.data?.count ?? null
  const papers = pages.data?.papers ?? []
  const paper = papers.find(({ first, count: many }) => page >= first && page < first + many)
  const reading = pages.data?.reading ?? null
  const known = read.find((one) => one.page === page)
  const others = read.filter((one) => one.page !== page && (one.unsure > 0 || one.state === 'failed' || one.state === 'unclear'))
  useHeard(() => (!pages.data ? null : paper ? t('paper.inside.shown', { name: nameOf(paper, t), page: page - paper.first + 1, count: paper.count }) : t('paper.page.shown', { page })), { when: page })
  return (
    <KnownPart known={pages} isSecond>
      <div className="space-y-4">
        {papers.length > 0 && <PaperChooser papers={papers} chosen={paper} goTo={goTo} />}
        <Pager page={page} count={count} goTo={goTo} />
        {known && !rest.isAlone && address.leadsTo(alone) !== null && (
          <p className="text-label">
            <Link to={alone}>{t('paper.page.alone')}</Link>
          </p>
        )}
        {others.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-label">
            <span className="text-secondary">{t('paper.page.others')}</span>
            {others.slice(0, FIRST_WORDS).map((one) => (
              <Button key={one.page} onClick={() => goTo(one.page)}>
                {t(one.unsure > 0 ? 'paper.page.other' : 'paper.page.other.unread', { page: one.page, count: one.unsure })}
              </Button>
            ))}
          </div>
        )}
        {known ? (
          <ReadPage key={page} area={area} file={file} page={page} listed={`${reading?.level ?? reading?.levelOfArea} ${known.found?.state}`} reading={reading} refreshPages={pages.refresh} {...rest} />
        ) : pages.data?.isAway ? (
          <p className="text-label text-secondary">{t('paper.page.away')}</p>
        ) : (
          <PlainPage key={page} area={area} file={file} page={page} />
        )}
      </div>
    </KnownPart>
  )
}

type PaperOfArchive = Answer<'files.pages'>['papers'][number]

const nameOf = ({ name }: PaperOfArchive, t: ReturnType<typeof useTexts>['t']): string => (name === '' ? t('paper.inside.self') : visible(name))

/** The photos, scans and PDFs in an archive, or on an email or a PDF: whoever chooses one sees its first page. */
function PaperChooser({ papers, chosen, goTo }: { papers: readonly PaperOfArchive[]; chosen: PaperOfArchive | undefined; goTo(page: number): void }) {
  const { t } = useTexts()
  return (
    <label className="block text-label">
      <span className="mb-1 block text-secondary">{papers[0]!.name === '' ? t('paper.inside.choose.attached', { count: papers.length - 1 }) : t('paper.inside.choose', { count: papers.length })}</span>
      <select value={chosen?.first ?? ''} onChange={(event) => goTo(Number(event.target.value))} className={`${FIELD} max-w-full`}>
        {chosen === undefined && <option value="">{t('paper.inside.none')}</option>}
        {papers.map((paper) => (
          <option key={paper.first} value={paper.first}>
            {paper.count === 1 ? nameOf(paper, t) : t('paper.inside.paper', { name: nameOf(paper, t), count: paper.count })}
          </option>
        ))}
      </select>
    </label>
  )
}

export function Pager({ page, count, goTo }: { page: number; count: number | null; goTo(page: number): void }) {
  const { t } = useTexts()
  const [written, setWritten] = useState('')
  if (count === 1) return null
  return (
    <nav aria-label={t('paper.page.nav')} className="flex flex-wrap items-center gap-2 text-label">
      <Button disabled={page <= 1} onClick={() => goTo(page - 1)}>
        {t('paper.page.before')}
      </Button>
      <p className="px-1 tabular-nums">{count === null ? t('paper.page.one', { page }) : t('paper.page.of', { page, count })}</p>
      <Button disabled={count !== null && page >= count} onClick={() => goTo(page + 1)}>
        {t('paper.page.next')}
      </Button>
      {count !== null && count > 5 && (
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            const to = wholeNumberOf(written) ?? 0
            if (to >= 1 && to <= count) goTo(to)
            setWritten('')
          }}
        >
          <input value={written} inputMode="numeric" autoComplete="off" aria-label={t('paper.page.number')} placeholder={t('paper.page.number')} onChange={(event) => setWritten(event.target.value)} className={`${FIELD} max-w-32`} />
          <Button type="submit">{t('paper.page.go')}</Button>
        </form>
      )}
    </nav>
  )
}

const pictureOf = (base: string, area: string, file: string, page: number): string => base + addressOf('files.page_picture', { area, file, page })

/** A page whose text was in the file already, or that no agent has read yet. */
function PlainPage({ area, file, page }: { area: string; file: PageViewerProps['file']; page: number }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const [isBroken, setBroken] = useState(false)
  if (isBroken) return <p className="text-label text-secondary">{t('paper.page.none')}</p>
  return (
    <figure>
      <img src={pictureOf(address.base, area, file.id, page)} alt={t('paper.page.picture', { page, name: visible(file.name) })} onError={() => setBroken(true)} className="mx-auto max-h-[75vh] max-w-full rounded-lg border" />
      <figcaption className="mt-2 text-label text-secondary">{t('paper.page.plain')}</figcaption>
    </figure>
  )
}

interface ReadPageProps extends Omit<PageViewerProps, 'goTo'> {
  /** What the list of the pages says about this one: somebody has chosen how much is read, or a page has come. */
  listed: string
  reading: ReadingView | null
  refreshPages(): Promise<void>
}

function ReadPage({ area, file, page: number, listed, reading, refreshPages, onCorrected, values, title, isAlone = false, level = isAlone ? 'h2' : 'h3', beside }: ReadPageProps) {
  const known = useAnswer('files.page', { params: { area, file: file.id, page: number } }, { every: (last) => askAgainIn(last?.everything?.state) })
  const { data, at, refresh } = known
  const again = async (): Promise<void> => void (await Promise.all([refresh(), refreshPages(), onCorrected?.()]))
  // a page that was read meanwhile changes what the others and the head of the page say
  const state = data?.everything?.state
  const before = useRef(state)
  useEffect(() => {
    if (before.current !== undefined && state !== before.current) void Promise.all([refreshPages(), onCorrected?.()])
    before.current = state
  }, [state])
  const listedBefore = useRef(listed)
  useEffect(() => {
    if (listed !== listedBefore.current) void refresh()
    listedBefore.current = listed
  }, [listed])
  return (
    <KnownPart known={known} isSecond>
      {data && <Page area={area} file={file} page={data} at={at} refresh={again} values={values} title={title} reading={reading} isAlone={isAlone} level={level} beside={beside} />}
    </KnownPart>
  )
}

interface OnePageProps extends Pick<ReadPageProps, 'area' | 'file' | 'values' | 'title' | 'reading' | 'beside'> {
  page: PageView
  at: number | null
  isAlone: boolean
  level: Level
  refresh(): Promise<void>
}

function Page({ area, file, page, at, refresh, values, title, reading, isAlone, level, beside }: OnePageProps) {
  const { t } = useTexts()
  const { address, voice } = useConsole()
  const sheet = `sheet${useId().replace(/\W/g, '')}`
  const [chosen, setChosen] = useState<{ word: number } | { place: Placed } | { piece: number } | null>(null)
  const focusOn = useFocusAfterDrawing()
  const box = useRef<HTMLDivElement>(null)
  const cameFrom = useRef<HTMLElement | null>(null)
  const words = useMemo(() => wordsOf(page), [page])
  const unsure = words.filter(isUnsure)
  const placed = useMemo(() => placesOf(page, values), [page, values])
  const word = chosen && 'word' in chosen ? words.find((one) => one.number === chosen.word) : undefined
  const place = chosen && 'place' in chosen ? chosen.place : null
  const piece = chosen && 'piece' in chosen ? chosen.piece : null
  const open = (one: Pick<WordView, 'number'>): void => {
    if (document.activeElement instanceof HTMLElement) cameFrom.current = document.activeElement
    setChosen({ word: one.number })
  }
  const close = (): void => {
    setChosen(null)
    focusOn(() => (cameFrom.current?.isConnected && cameFrom.current !== document.body ? cameFrom.current : box.current))
  }
  const done = (from: number, text: string): void => {
    const next = unsure.find((one) => one.number > from) ?? unsure.find((one) => one.number < from)
    voice.say([t(text === '' ? 'paper.word.saved.none' : 'paper.word.saved', { text: visible(text) }), next ? t('paper.word.next', { text: visible(next.text) }) : t('paper.words.all')].join(' '))
    if (next) return setChosen({ word: next.number })
    setChosen(null)
    focusOn(() => box.current)
  }
  const picture = (
    <Paper
      key={page.page}
      address={pictureOf(address.base, area, file.id, page.page)}
      label={t('paper.page.picture', { page: page.page, name: visible(file.name) })}
      page={page}
      sheet={sheet}
      chosen={word ? [word.number] : (place?.places.flat() ?? [])}
      onWord={open}
      chosenPieces={piece !== null ? [piece] : (place?.pieces ?? [])}
      onPiece={({ number }) => setChosen(number === piece ? null : { piece: number })}
    />
  )
  const found = (page.everything !== null || (isAlone && reading !== null)) && (
    <OpenPage<FoundPartProps> page={FOUND} level={level} area={area} file={file} view={page} at={at} sheet={sheet} reading={reading} chosen={piece} onChoose={(number) => setChosen(number === null ? null : { piece: number })} refresh={refresh} />
  )
  const rest = (
    <>
      {page.state !== 'read' && <p className="text-label">{t(`paper.page.state.${page.state}`)}</p>}
      {words.length > 0 && (
        <div ref={box} tabIndex={-1} className="space-y-4">
          <Unsure level={level} words={unsure} isRead={page.state === 'read'} mayCorrect={page.mayCorrect} chosen={word?.number ?? null} onChoose={open} />
          {word && <WordForm key={word.number} area={area} file={file.id} page={page} at={at} sheet={sheet} word={word} refresh={refresh} onDone={(text) => done(word.number, text)} onClose={close} />}
        </div>
      )}
      {!isAlone && picture}
      {values.length > 0 && (words.length > 0 || page.everything !== null) && <Places level={level} page={page} sheet={sheet} placed={placed} title={title} chosen={place} onChoose={(one) => setChosen(one === null ? null : { place: one })} />}
      {!isAlone && found}
      {(words.length > 0 || page.text.length > 0) && <TextOfPage page={page} onChoose={open} />}
    </>
  )
  if (!isAlone) return <div className="space-y-4">{rest}</div>
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:grid-rows-[auto_1fr] min-[90rem]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)_minmax(0,3fr)]">
      <div className="min-w-0 lg:sticky lg:top-4 lg:row-span-2">{picture}</div>
      <div className="min-w-0 space-y-4">
        {found}
        {rest}
      </div>
      {beside && <div className="min-w-0">{beside}</div>}
    </div>
  )
}

/** A file that has the page for itself has no other heading above its parts than the title of the page. */
export type Level = 'h2' | 'h3'
const Heading = ({ level: Title, children }: { level: Level; children: string }) => <Title className="mb-1.5 text-label font-semibold">{children}</Title>

/** The words that the program was not sure of. */
function Unsure({ level, words, isRead, mayCorrect, chosen, onChoose }: { level: Level; words: readonly WordView[]; isRead: boolean; mayCorrect: boolean; chosen: number | null; onChoose(word: WordView): void }) {
  const { t } = useTexts()
  const [isWhole, setWhole] = useState(false)
  if (words.length === 0) return <p className="text-label text-secondary">{t('paper.words.all')}</p>
  return (
    <div>
      <Heading level={level}>{t('paper.words.unsure', { count: words.length })}</Heading>
      {!mayCorrect ? <p className="mb-2 text-label text-secondary">{t('paper.word.others')}</p> : isRead && <p className="mb-2 text-label text-secondary">{t('paper.words.more', { count: words.length })}</p>}
      <ul className="flex flex-wrap gap-2">
        {(isWhole ? words : words.slice(0, FIRST_WORDS)).map((word) => (
          <li key={word.number} className="max-w-full">
            <Button aria-pressed={word.number === chosen} className="aria-pressed:border-accent aria-pressed:bg-accent-tint" onClick={() => onChoose(word)}>
              <bdi>{visible(word.text)}</bdi>
            </Button>
          </li>
        ))}
        {!isWhole && words.length > FIRST_WORDS && (
          <li>
            <Button onClick={() => setWhole(true)}>{t('paper.words.whole', { count: words.length })}</Button>
          </li>
        )}
      </ul>
    </div>
  )
}

interface PlacesProps {
  level: Level
  page: PageView
  sheet: string
  placed: readonly Placed[]
  title: string
  chosen: Placed | null
  onChoose(place: Placed | null): void
}

/** What an agent has given, or what an action is done with: a press shows where it stands. */
function Places({ level, page, sheet, placed, title, chosen, onChoose }: PlacesProps) {
  const { t } = useTexts()
  const [isWhole, setWhole] = useState(false)
  const key = chosen && keyOfPlaced(chosen)
  return (
    <div>
      <Heading level={level}>{title}</Heading>
      {placed.length === 0 ? (
        <p className="text-label text-secondary">{t('paper.places.none')}</p>
      ) : (
        <>
          <p className="mb-2 text-label text-secondary">{t('paper.places.more')}</p>
          <ul className="divide-y divide-subtle rounded-lg border bg-paper">
            {(isWhole ? placed : placed.slice(0, FIRST_VALUES)).map((one) => {
              const isChosen = keyOfPlaced(one) === key
              return (
                <li key={keyOfPlaced(one)}>
                  <button type="button" aria-pressed={isChosen} onClick={() => onChoose(isChosen ? null : one)} className="flex min-h-9 w-full flex-wrap items-baseline gap-x-3 px-3 py-1.5 text-start text-label hover:bg-fill-hover aria-pressed:bg-accent-tint pointer-coarse:min-h-11">
                    <span className="min-w-0 break-words text-secondary">
                      <bdi>{visible(one.name)}</bdi>
                    </span>
                    <span className="min-w-0 font-medium break-words">
                      <bdi>{visible(String(one.value))}</bdi>
                    </span>
                    {one.places.length + one.pieces.length > 1 && <span className="text-secondary">{t('paper.places.count', { count: one.places.length + one.pieces.length })}</span>}
                    {!one.isSure && <span className="rounded-full bg-info-tint px-2 font-medium">{t('paper.places.look')}</span>}
                  </button>
                  <Said className="space-y-2 px-3 pt-1 pb-3 text-label break-words empty:hidden">{isChosen && <Marked page={page} sheet={sheet} place={one} />}</Said>
                </li>
              )
            })}
          </ul>
          {!isWhole && placed.length > FIRST_VALUES && (
            <Button className="mt-2" onClick={() => setWhole(true)}>
              {t('paper.places.whole', { count: placed.length })}
            </Button>
          )}
        </>
      )}
    </div>
  )
}

/** Where a value stands: the part of the page, large, and its line in words for whoever does not see the picture. */
function Marked({ page, sheet, place }: { page: PageView; sheet: string; place: Placed }) {
  const { t } = useTexts()
  const words = wordsOf(page)
  const pieces = (page.everything?.pieces ?? []).filter(({ number }) => place.pieces.includes(number))
  const inPieces = pieces.map((piece) => (
    <div key={`piece ${piece.number}`}>
      <p className="mb-1">{t(`paper.places.in.${piece.content.kind}`)}</p>
      <PartOfPaper page={page} sheet={sheet} piece={piece} label={t('paper.word.large')} />
    </div>
  ))
  return [...inPieces, ...place.places.map((numbers) => {
    const at = lineOf(page, numbers[0]!)
    if (!at) return null
    const says = t('paper.places.at', { line: at.line, text: visible(at.text) })
    return (
      <div key={numbers[0]}>
        <p className="mb-1">{says}</p>
        <PartOfPaper page={page} sheet={sheet} words={words.filter(({ number }) => numbers.includes(number))} label={t('paper.word.large')} />
      </div>
    )
  })]
}

/** The whole text for whoever does not see the picture or wants to copy it, and the way to each word without a mouse. */
function TextOfPage({ page, onChoose }: { page: PageView; onChoose(word: WordView): void }) {
  const { t } = useTexts()
  const [looked, setLooked] = useState('')
  const letters = lookedFor(looked.trim())
  const found = letters.length < FEWEST_LETTERS ? [] : wordsOf(page).filter(({ text }) => lookedFor(text).includes(letters))
  return (
    <details className="rounded-lg border bg-paper px-3 py-2 text-label">
      <summary className="min-h-6 font-medium pointer-coarse:min-h-11">{t('paper.text')}</summary>
      <div className="mt-3 space-y-3">
        <label className="block">
          <span className="mb-1 block text-secondary">{t('paper.text.find')}</span>
          <input value={looked} autoComplete="off" onChange={(event) => setLooked(event.target.value)} className={`${FIELD} max-w-64`} />
        </label>
        <Said className="empty:hidden">{letters.length >= FEWEST_LETTERS && t(found.length > MOST_FOUND ? 'paper.text.many' : 'paper.text.found', { count: found.length, most: MOST_FOUND })}</Said>
        {found.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {found.slice(0, MOST_FOUND).map((word) => (
              <li key={word.number} className="max-w-full">
                <Button onClick={() => onChoose(word)}>
                  <bdi>{visible(word.text)}</bdi>
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div dir="auto" className="overflow-x-auto font-mono text-mono-ui whitespace-pre-wrap wrap-anywhere">
          {(page.everything === null ? page.lines.map(textOfLine) : page.text).map((line, index) => (
            <p key={index}>{visible(line)}</p>
          ))}
        </div>
      </div>
    </details>
  )
}
