/**
 * Values of a case and texts that somebody wrote outside of the Runtime. They stand in a box that says where they come from. Inside of it
 * everything is text: no link, no format, no sign that nobody sees, and nothing that reaches out of the box over a part of our page.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { visible } from '../../ui/outside.ts'
import { rowsOf } from '../rows.ts'

/** So many lines at first, and so many more with each click. */
const FIRST_ROWS = 12
const MORE_ROWS = 200
/** Characters of one text at first. */
const FIRST_SIGNS = 400

export function OutsideBox({ source, note, children }: { source: string; note?: ReactNode; children: ReactNode }) {
  const id = useId()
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

/** The lines of a value: what each is called, and what stands in it. `titles`: how the package calls the fields, by their place. */
export function Values({ value, titles }: { value: unknown; titles?: Record<string, string> }) {
  const { t, language } = useTexts()
  const [shown, setShown] = useState(FIRST_ROWS)
  const { rows, isCut } = rowsOf(value, titles)
  if (rows.length === 0) return <p className="text-secondary">{t('runs.none')}</p>
  // two more lines need no button
  const visibleRows = rows.length <= shown + 2 ? rows : rows.slice(0, shown)
  const left = rows.length - visibleRows.length
  return (
    <>
      <dl className="space-y-1">
        {visibleRows.map(({ name, value: one }, index) => (
          <div key={index} className="grid gap-x-3 sm:grid-cols-[minmax(6rem,12rem)_minmax(0,1fr)]">
            {name !== '' && (
              <dt className="min-w-0 break-words text-secondary">
                <bdi>{visible(name)}</bdi>
              </dt>
            )}
            <dd className={`min-w-0 ${name === '' ? 'sm:col-span-2' : ''}`}>
              {typeof one === 'string' && one !== '' ? <LongText text={one} label={name} /> : one === null || one === '' ? <span className="text-secondary">{t('runs.none')}</span> : typeof one === 'boolean' ? t(one ? 'runs.yes' : 'runs.no') : new Intl.NumberFormat(language, { maximumFractionDigits: 20, useGrouping: false }).format(one as number)}
            </dd>
          </div>
        ))}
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

/** Half of a sign of two would be shown as a sign that nobody wrote. */
const beginning = (text: string): string => text.slice(0, FIRST_SIGNS).replace(/[\ud800-\udbff]$/, '')

export function LongText({ text, label = '' }: { text: string; label?: string }) {
  const { t } = useTexts()
  const [isWhole, setWhole] = useState(false)
  const isLong = text.length > FIRST_SIGNS * 1.5
  return (
    <>
      {isLong && isWhole ? (
        // it scrolls, so the keyboard has to reach it
        <div tabIndex={0} role="region" aria-label={visible(label) || t('inbox.values.text')} dir="auto" className="max-h-96 overflow-auto break-words whitespace-pre-wrap">
          {visible(text)}
        </div>
      ) : (
        <p dir="auto" className="break-words whitespace-pre-wrap">
          {visible(isLong ? beginning(text) : text)}
          {isLong && '…'}
        </p>
      )}
      {isLong && (
        <Button className="mt-1" aria-expanded={isWhole} onClick={() => setWhole(!isWhole)}>
          {isWhole ? t('inbox.values.less') : t('inbox.values.whole', { count: text.length })}
        </Button>
      )}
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
