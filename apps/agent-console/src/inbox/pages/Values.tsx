/**
 * Values of a case and texts that somebody wrote outside of the Runtime. They stand in a box that says where they come from. Inside of it
 * everything is text: no link, no format, no sign that nobody sees, and nothing that reaches out of the box over a part of our page. The one
 * link that can stand there is ours: to a file that a person gave with an answer.
 */
import { decimalIn, type Fields, moneyIn, type Row, rowsOf } from '@nexgile/agent-spec/values'
import { Fragment, useId, useState, type ReactNode } from 'react'
import { useMoreLines } from '@nexgile/ui/page-search'
import { lookAlikes, nameOfSign, partsOf } from '@nexgile/agent-spec/signs'
import type { Times } from '../../runs/times.ts'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { visible } from '../../ui/outside.ts'
import { Translated } from '../in-language.tsx'
import { byName, filesIn, GivenFiles } from './GivenFiles.tsx'

/** So many lines at first, and so many more with each click. */
const FIRST_ROWS = 12
const MORE_ROWS = 200
/** Characters of one text at first. */
const FIRST_SIGNS = 400

/** `captionId`: for a button inside of it that has the same words in the next box. */
export function OutsideBox({ source, note, captionId, children }: { source: string; note?: ReactNode; captionId?: string; children: ReactNode }) {
  const own = useId()
  const id = captionId ?? own
  return (
    // `contain-paint`: marks above a letter can be piled up over the whole page
    <figure aria-labelledby={id} className="min-w-0 overflow-hidden rounded-lg border border-dashed border-control bg-fill-hover contain-paint">
      <figcaption id={id} className="border-b border-dashed border-control px-3 py-1.5 text-label">
        <span className="font-semibold break-words">{source}</span>
        {note && <span className="block break-words text-secondary">{note}</span>}
      </figcaption>
      <div className="px-3 py-2 text-label">{children}</div>
    </figure>
  )
}

/** One line of a card: what it is called, and what stands there. The list around it is an `@container`. */
export function RuledRow({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="grid gap-x-3 py-2 @sm:grid-cols-[minmax(6rem,10rem)_minmax(0,1fr)]">
      <dt className="min-w-0 break-words text-secondary">
        <bdi>{name}</bdi>
      </dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  )
}

export interface ValuesProps {
  value: unknown
  /** What the package says about them. */
  fields?: Fields
  /** How the page writes a moment. */
  times: Times
  /** The lines of a card, with a rule between them. These stand behind those of the value. */
  behind?: ReactNode
}

/** The lines of a value: what each is called, and what stands in it. */
export function Values({ value, fields, times, behind }: ValuesProps) {
  const { t } = useTexts()
  const [shown, setShown] = useMoreLines(FIRST_ROWS)
  const { rows, isCut } = rowsOf(value, fields)
  if (rows.length === 0 && behind === undefined) return <p className="text-secondary">{t('runs.none')}</p>
  // two more lines need no button
  const visibleRows = rows.length <= shown + 2 ? rows : rows.slice(0, shown)
  const left = rows.length - visibleRows.length
  return (
    <>
      {/* on a page with two columns there is less room than on a phone: a number would break in its middle beside its name */}
      <dl className={`@container ${behind === undefined ? 'space-y-1' : 'divide-y divide-subtle'}`}>
        {visibleRows.map((row, index) => behind !== undefined ? (
          <RuledRow key={index} name={visible(row.name)}>
            <One row={row} times={times} />
          </RuledRow>
        ) : (
          <div key={index} className="grid gap-x-3 @sm:grid-cols-[minmax(6rem,12rem)_minmax(0,1fr)]">
            {row.name !== '' && (
              <dt className="min-w-0 break-words text-secondary">
                <bdi>{visible(row.name)}</bdi>
              </dt>
            )}
            <dd className={`min-w-0 ${row.name === '' ? '@sm:col-span-2' : ''}`}>
              <One row={row} times={times} />
            </dd>
          </div>
        ))}
        {behind}
      </dl>
      {left > 0 && (
        <Button className="mt-2" onClick={() => setShown(shown + MORE_ROWS)}>
          {t('inbox.values.more', { count: left })}
        </Button>
      )}
      {left === 0 && isCut && <p className="mt-2 text-secondary">{t('inbox.values.cut', { count: rows.length })}</p>}
    </>
  )
}

/** What the page says where nothing stands. */
const WORDS = { nothing: 'runs.none', text: 'inbox.values.empty.text', list: 'inbox.values.empty.list', group: 'inbox.values.empty.group' } as const

/** What stands in a row. `most`: so many characters of a text, and nothing to click, for a line that holds several of them. */
export function One({ row: { name, value, empty, as, person }, times, most }: { row: Row; times: Times; most?: number }) {
  const { t, language } = useTexts()
  if (person !== undefined && typeof value === 'string')
    return (
      <span className="break-words">
        <bdi className="font-medium">
          <OutsideText text={person} />
        </bdi>
        {person !== value && (
          <>
            {' '}
            <bdi>
              (<OutsideText text={value} />)
            </bdi>
          </>
        )}
        {most === undefined && <span className="block text-secondary">{t('inbox.values.person')}</span>}
      </span>
    )
  if (value === null || value === '') return <span className="text-secondary">{t(WORDS[empty ?? (value === '' ? 'text' : 'nothing')])}</span>
  if (typeof value === 'boolean') return t(value ? 'runs.yes' : 'runs.no')
  if (typeof value === 'number') return new Intl.NumberFormat(language, { maximumFractionDigits: 20, useGrouping: false }).format(value)
  // somebody wrote the very words that the page has for nothing: “nothing” is a text, and nothing is none
  const bare = value.replace(/^“+|”+$/g, '').toLowerCase()
  const written = Object.values(WORDS).some((word) => t(word).toLowerCase() === bare) ? `“${value}”` : value
  const text = as?.format !== 'decimal' ? written : as.currency === null ? decimalIn(language, value) : moneyIn(language, { value, currency: as.currency })
  // the original stands beside it: it can have seconds, and it is what the system gets
  if (as?.format === 'date-time' && !Number.isNaN(Date.parse(value)))
    return (
      <>
        {times.moment(value)} <span className="text-secondary">({visible(value)})</span>
      </>
    )
  if (most === undefined) return <LongText text={text} label={name} />
  const isLong = text.length > most
  return (
    <bdi>
      <Signs text={isLong ? beginning(text, most) : text} isEnd={!isLong} />
      {isLong && '…'}
      {lookAlikes(text).length > 0 && ' '}
      <LookAlikes text={text} />
    </bdi>
  )
}

function LookAlikes({ text }: { text: string }) {
  const { t } = useTexts()
  const letters = lookAlikes(text)
  return letters.length > 0 && <span className="font-medium text-destructive">{t('inbox.values.lookAlike', { letters: letters.map((letter) => `${letter} (${nameOfSign(letter)})`).join(', ') })}</span>
}

/** The whole of a text from outside, for a place that has room for it. */
export const OutsideText = ({ text }: { text: string }) => (
  <>
    <Signs text={text} />
    {lookAlikes(text).length > 0 && ' '}
    <LookAlikes text={text} />
  </>
)

const MOST_MARKS = 1000
const SPACES = { ' ': ['␣', 'space'], '\n': ['↵', 'line'], '\t': ['⇥', 'tab'] } as const

/** The text, with a mark for what nobody sees: a sign without a picture, and a space or a line break at its beginning and end. */
function Signs({ text, isEnd = true, nameFile }: { text: string; isEnd?: boolean; nameFile?: ((id: string) => ReactNode) | undefined }) {
  const { t } = useTexts()
  const start = /^\s*/.exec(text)![0].length
  const end = isEnd ? Math.max(start, text.trimEnd().length) : text.length
  const mark = (sign: string, key: string): ReactNode => {
    const [picture, word] = Object.hasOwn(SPACES, sign) ? SPACES[sign as keyof typeof SPACES] : [`[${nameOfSign(sign)}]`, 'unseen' as const]
    return (
      <span key={key} role="img" aria-label={t(`inbox.values.sign.${word}`, { sign: nameOfSign(sign) })} className="mx-px rounded-sm bg-info-tint px-0.5 font-mono text-mono-ui">
        {picture}
      </span>
    )
  }
  const parts = partsOf(text.slice(start, end))
  // thousands of such signs are an attack or a broken file, and no page has to draw a mark for each of them
  if (start + parts.length + text.length - end > MOST_MARKS) return `${visible(text.slice(0, end))}${text.slice(end).replace(/\s/g, (sign) => `[${nameOfSign(sign)}]`)}`
  const edge = (part: string, at: string): ReactNode[] => [...part].map((sign, index) => mark(sign, `${at}${index}`))
  return (
    <>
      {edge(text.slice(0, start), 'start')}
      {parts.map((part, index) => (part.isUnseen ? mark(part.text, String(index)) : nameFile ? byName(part.text, (id, at) => <Fragment key={`${index} ${at}`}>{nameFile(id)}</Fragment>) : part.text))}
      {edge(text.slice(end), 'end')}
    </>
  )
}

/** Half of a sign of two would be shown as a sign that nobody wrote. */
const beginning = (text: string, most: number): string => text.slice(0, most).replace(/[\ud800-\udbff]$/, '')

interface LongTextProps {
  text: string
  label?: string
  /** Of a text for people: what stands in the place of the number of a file. Without it, the number, which is what a system gets. */
  nameFile?: (id: string) => ReactNode
  /** So many characters at first. */
  first?: number
}

export function LongText({ text: given, label = '', nameFile, first = FIRST_SIGNS }: LongTextProps) {
  // a question over several lines ends with a line break in its package, and that says nothing to a person
  const text = nameFile ? given.replace(/\n$/, '') : given
  const { t } = useTexts()
  const [isWhole, setWhole] = useState(false)
  const isLong = text.length > first * 1.5
  // where nothing but the number of a file stands, people look for the file
  const files = filesIn(text)
  const isFile = files[0] === text
  const named = nameFile && ((id: string) => (files.includes(id) ? nameFile(id) : id))
  return (
    <>
      {isFile && <GivenFiles text={text} hasPages={nameFile !== undefined} />}
      {isLong && isWhole ? (
        // it scrolls, so the keyboard has to reach it
        <div tabIndex={0} role="group" aria-label={visible(label) || t('inbox.values.text')} dir="auto" className="max-h-96 overflow-auto wrap-anywhere whitespace-pre-wrap">
          <Signs text={text} nameFile={named} />
        </div>
      ) : (
        <p dir="auto" className="wrap-anywhere whitespace-pre-wrap">
          <Signs text={isLong ? beginning(text, first) : text} isEnd={!isLong} nameFile={named} />
          {isLong && '…'}
        </p>
      )}
      <LookAlikes text={text} />
      {!isFile && <GivenFiles text={text} hasPages={nameFile !== undefined} />}
      {isLong && (
        <Button className="mt-1" aria-expanded={isWhole} onClick={() => setWhole(!isWhole)}>
          {isWhole ? t('inbox.values.less') : t('inbox.values.whole', { count: text.length })}
        </Button>
      )}
      <Translated text={given} />
    </>
  )
}

/** The words of a person, never those of the page. */
export function Quote({ text }: { text: string }) {
  return (
    <blockquote className="my-1 overflow-hidden border-l-2 border-control pl-3 contain-paint">
      <LongText text={text} />
    </blockquote>
  )
}
