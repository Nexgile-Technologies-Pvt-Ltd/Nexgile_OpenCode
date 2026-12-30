/** What a version of a sheet shows, whatever it is, with where it comes from. */
import { diagramIn, isAmountColumn, type SheetContent, type SheetData, type SheetSource, type SheetView, sizeOfDiagram } from '@nexgile/agent-spec/sheets'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { addressOfPicture } from './copied.ts'
import type { DocumentText as DocumentPart } from './DocumentText.tsx'
import { LINK } from './parts.tsx'
import { SheetChart } from './SheetChart.tsx'
import { SheetTable } from './SheetTable.tsx'
import type { SheetSentence, SheetWords } from './words.ts'

/** The parts that are other in each program: where a page has its frame, and how a source is opened. */
export interface SheetHost {
  words: SheetWords
  /** Reads a sentence out to whoever does not see the page. */
  say(sentence: string): void
  /** The frame of a page. It is closed: no script, no network, no cookies. */
  page(version: number, title: string): ReactNode
  /** The address of the picture that this version shows. Empty: nobody has it here. */
  picture(version: number): string
  sources?: { /** Its number in the answer. Null: that answer does not name it. */ number(receipt: string): number | null; open(source: SheetSource, button: HTMLElement): void } | undefined
}

export interface SheetContentsProps {
  host: SheetHost
  title: string
  version: number
  content: SheetContent
  view: SheetView
  onView(view: SheetView): void
  onCell: ((line: number, column: number, is: string) => SheetSentence | null) | null
  isLarge: boolean
}

/** So many refused things stand there at once. More of them are a press away: the page is what somebody wants to see. */
const FEW = 4

export function SheetContents({ host, title, version, content, view, onView, onCell, isLarge }: SheetContentsProps) {
  const { words } = host
  const isDark = useIsDark()
  switch (content.kind) {
    case 'chart':
      return (
        <>
          <SheetChart title={title} data={content.data} chart={content.chart} words={words} height={isLarge ? 420 : 260} />
          <Sources data={content.data} host={host} />
          <SheetTable title={title} data={content.data} view={view} onView={onView} words={words} onCell={onCell} room={isLarge ? 'max-h-[50dvh]' : 'max-h-80'} few={12} say={host.say} />
        </>
      )
    case 'table':
      return (
        <>
          <SheetTable title={title} data={content.data} view={view} onView={onView} words={words} onCell={onCell} room={isLarge ? 'max-h-[70dvh]' : 'max-h-[60dvh]'} few={5} say={host.say} />
          <Sources data={content.data} host={host} />
        </>
      )
    case 'document':
      return <Document text={content.text} title={title} words={words} />
    case 'page':
      return (
        <>
          <div className={`min-w-0 overflow-hidden rounded-md border border-border bg-white ${isLarge ? 'h-[70dvh]' : 'h-[60dvh]'}`}>{host.page(version, title)}</div>
          {content.refused.length > 0 && (
            <details open={content.refused.length <= FEW} className="min-w-0 rounded-md bg-sunken px-3 py-2 text-label-sm" data-sheet-refused={content.refused.length}>
              <summary className="min-h-6 cursor-pointer font-medium pointer-coarse:min-h-11">{words.say('refused')} <span className="font-normal text-secondary tabular-nums">({content.refused.reduce((sum, { times }) => sum + times, 0)})</span></summary>
              <ul role="list" className="mt-1 list-disc ps-4">
                {content.refused.map(({ what, text, times }, at) => <li key={at} className="wrap-anywhere">{words.say(`refused.${what}`)}{text !== '' && <> <code className="font-mono text-mono-ui">{words.text(text)}</code></>}{times > 1 && ` ${words.say('times', { count: times })}`}</li>)}
              </ul>
            </details>
          )}
        </>
      )
    case 'diagram':
      return <Diagram content={content} title={title} words={words} isDark={isDark} />
    case 'picture':
      return <Picture key={version} address={host.picture(version)} shows={content.shows} words={words} />
    case 'code':
      return <Source label={title} text={content.text} words={words} />
  }
}

export const loadDocument = () => import('./DocumentText.tsx')
/** Its code comes with the first one. Whoever cannot load it reads the text as it was written. */
function Document({ text, title, words }: { text: string; title: string; words: SheetWords }) {
  const [part, setPart] = useState<{ Part: typeof DocumentPart } | 'lost' | null>(null)
  useEffect(() => {
    let isGone = false
    loadDocument().then(({ DocumentText }) => { if (!isGone) setPart({ Part: DocumentText }) }, () => { if (!isGone) setPart('lost') })
    return () => { isGone = true }
  }, [])
  return part === null ? null : part === 'lost' ? <Source label={title} text={text} words={words} /> : <part.Part text={text} words={words} />
}

function Diagram({ content: { text, drawn, problem }, title, words, isDark }: { content: Extract<SheetContent, { kind: 'diagram' }>; title: string; words: SheetWords; isDark: boolean }) {
  const address = useMemo(() => (drawn === null ? null : addressOfPicture(diagramIn(drawn, isDark ? 'dark' : 'light'))), [drawn, isDark])
  const size = drawn === null ? null : sizeOfDiagram(drawn)
  if (address === null)
    return (
      <>
        {problem !== null && <p role="note" className="rounded-md bg-sunken px-3 py-2 text-label wrap-anywhere" data-sheet-not-drawn="">{words.say('notDrawn', { problem: words.text(problem) })}</p>}
        <Source label={words.say('text')} text={text} words={words} />
      </>
    )
  return (
    <>
      <div tabIndex={0} role="group" aria-label={title} className="min-w-0 overflow-auto print:overflow-visible"><img src={address} alt={title} width={size?.width} height={size?.height} className="mx-auto h-auto max-w-full" data-sheet-diagram="" /></div>
      <details className="min-w-0 text-label-sm"><summary className="min-h-6 cursor-pointer text-secondary pointer-coarse:min-h-11">{words.say('text')}</summary><Source label={words.say('text')} text={text} words={words} /></details>
    </>
  )
}

function Picture({ address, shows, words }: { address: string; shows: string; words: SheetWords }) {
  const [isGone, setGone] = useState(address === '')
  return (
    <figure className="flex min-w-0 flex-col gap-2">
      {isGone ? <p role="note" className="rounded-md bg-sunken px-3 py-2 text-label">{words.say('pictureGone')}</p> : <img src={address} alt={words.text(shows)} onError={() => setGone(true)} className="mx-auto h-auto max-w-full rounded-md" data-sheet-picture="" />}
      <figcaption dir="auto" className="text-label-sm text-secondary wrap-anywhere">{words.text(shows)}</figcaption>
    </figure>
  )
}

const Source = ({ label, text, words }: { label: string; text: string; words: SheetWords }) => (
  <pre tabIndex={0} role="group" aria-label={label} dir="ltr" className="max-h-[60dvh] min-w-0 overflow-auto rounded-md bg-sunken p-3 text-start font-mono text-mono-ui whitespace-pre-wrap wrap-anywhere print:max-h-none" data-sheet-text="">{words.text(text)}</pre>
)

/** Where the numbers come from, and what somebody has to know of them. */
export function Sources({ data, host }: { data: SheetData; host: Pick<SheetHost, 'words' | 'sources'> }) {
  const { words, sources } = host
  const { leftOut = 0, isTyped = false } = data
  const sums = data.columns.filter((column) => isAmountColumn(column) && column.how !== undefined)
  if (data.sources.length === 0 && leftOut === 0 && !isTyped && sums.length === 0) return null
  return (
    <div className="flex min-w-0 flex-col gap-0.5 text-label-sm text-secondary" data-sheet-sources={data.sources.length}>
      {data.sources.map((source, at) => {
        const { receipt } = source
        const number = receipt === null ? null : (sources?.number(receipt) ?? null)
        const shown = <>{sentenceOf(source, words)}{number !== null && ` (${number})`}</>
        return (
          <p key={at} className="wrap-anywhere">
            {receipt === null || !sources ? shown : <button type="button" onClick={(event) => sources.open(source, event.currentTarget)} className={`${LINK} text-start font-normal`} data-sheet-source="">{shown}</button>}
          </p>
        )
      })}
      {isTyped && <p>{words.say('typed')}</p>}
      {leftOut > 0 && <p>{words.say('cut', { count: leftOut })}</p>}
    </div>
  )
}
export const sentenceOf = ({ title, place, at }: SheetData['sources'][number], words: SheetWords): string =>
  place === null ? words.say('fromAt', { title: words.text(title), at: words.moment(at) }) : words.say('from', { title: words.text(title), place: words.text(place), at: words.moment(at) })

/** The theme that the page has now. A picture has its colours in itself. */
export function useIsDark(): boolean {
  const [isDark, setDark] = useState(() => typeof document !== 'undefined' && document.documentElement.classList.contains('dark'))
  useEffect(() => {
    const look = (): void => setDark(document.documentElement.classList.contains('dark'))
    look()
    const seen = new MutationObserver(look)
    seen.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => seen.disconnect()
  }, [])
  return isDark
}
