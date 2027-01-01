/** What a thing on a page says, as people read it: a note in quotes, a formula with its sentence, the values of a chart, a table. */
import { useState } from 'react'
import { useTexts } from '../state/console.tsx'
import { Button } from '../ui/Button.tsx'
import { visible } from '../ui/outside.ts'
import { Pill } from '../ui/Pill.tsx'
import { dayIn } from '../ui/time.ts'
import { type PieceView, saysDay } from './found.ts'

/** So many rows of a table at first. */
const FIRST_ROWS = 8
/** A table of names and amounts fits into a line. */
const SHORT_ROWS = 6

type Says = Pick<PieceView, 'content' | 'inWords'>

export function PieceSays({ piece: { content, inWords } }: { piece: Says }) {
  const { t, language } = useTexts()
  switch (content.kind) {
    case 'print':
    case 'handwriting':
      return (
        <span dir="auto" className={`break-words whitespace-pre-wrap ${content.kind === 'handwriting' && content.isCrossedOut ? 'line-through' : ''}`}>
          {t('pieces.quoted', { text: visible(content.text) })}
        </span>
      )
    case 'picture':
      return content.text === '' ? <span className="text-secondary">{t('pieces.picture.none')}</span> : <span dir="auto" className="break-words whitespace-pre-wrap">{t('pieces.quoted', { text: visible(content.text) })}</span>
    case 'stamp':
      return <span className="break-words">{[visible(content.text), content.day !== null && !saysDay(content.text, content.day) && dayIn(language, content.day)].filter(Boolean).join(', ')}</span>
    case 'signature':
      return t(content.isThere ? 'pieces.signature.there' : 'pieces.signature.notThere')
    case 'tick':
      return <span className="break-words">{t(content.isOn ? 'files.piece.ticked' : 'files.piece.notTicked', { text: visible(content.text) })}</span>
    case 'formula':
      return (
        <>
          <code className="font-mono text-mono-ui wrap-anywhere">{visible(content.latex)}</code>
          {inWords && <span className="block text-secondary">{visible(inWords[language])}</span>}
        </>
      )
    case 'table':
      return content.rows.every((row) => row.length === 2) && content.rows.length <= SHORT_ROWS ? <>{content.rows.map(([name, value]) => `${visible(name!)}: ${visible(value!)}`).join(' · ')}</> : <Grid rows={content.rows} />
    case 'chart': {
      const { title, series, rows } = content.chart
      const number = (value: number | null): string => (value === null ? '?' : new Intl.NumberFormat(language, { maximumFractionDigits: 6, useGrouping: false }).format(value))
      const isShort = series.length <= 1 && rows.length <= 12
      return (
        <>
          {title !== '' && <span className="block text-secondary">{visible(title)}</span>}
          {isShort ? (
            <span className="me-2">{rows.map(({ name, values }) => [visible(name), number(values[0] ?? null)].filter(Boolean).join(' ')).join(', ')}</span>
          ) : (
            <Grid rows={rows.map(({ name, values }) => [name, ...values.map(number)])} head={['', ...series]} />
          )}
          <Pill>{t('pieces.chart.read')}</Pill>
        </>
      )
    }
  }
}

function Grid({ rows, head }: { rows: ReadonlyArray<readonly string[]>; head?: readonly string[] }) {
  const { t } = useTexts()
  const [isWhole, setWhole] = useState(false)
  const shown = isWhole ? rows : rows.slice(0, FIRST_ROWS)
  return (
    <div className="mb-1">
      <div className="overflow-x-auto">
        <table className="border-collapse text-label">
          {head?.some((name) => name !== '') && (
            <thead>
              <tr>
                {head.map((name, at) => (
                  <th key={at} scope="col" className="border px-2 py-1 text-start font-medium">
                    {visible(name)}
                  </th>
                ))}
              </tr>
            </thead>
          )}
          <tbody>
            {shown.map((row, at) => (
              <tr key={at}>
                {row.map((cell, column) => (
                  <td key={column} className="border px-2 py-1 align-top">
                    {visible(cell)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!isWhole && rows.length > FIRST_ROWS && (
        <Button className="mt-2" onClick={() => setWhole(true)}>
          {t('pieces.table.whole', { count: rows.length })}
        </Button>
      )}
    </div>
  )
}
