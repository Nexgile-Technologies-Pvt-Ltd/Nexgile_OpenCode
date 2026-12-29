/** The text of a document in its parts, as an agent gets it: each with the page or the chapter where it stands, and its tables as tables. */
import { useLayoutEffect, useRef, useState } from 'react'
import { wordOfType } from '@nexgile/agent-spec/file-kinds'
import { changedWords } from '@nexgile/agent-spec/words'
import { OutsideText } from '../../inbox/pages/Values.tsx'
import type { Texts } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { visible } from '../../ui/outside.ts'
import { shownIn } from '../blocks.ts'

/** A part has at most a page of text, so this is a long document already. */
const FIRST_PARTS = 40
interface PartOfText {
  place: string
  text: string
}

/** `Page 4` and `Line 12` are words of the Runtime, and a chapter has its own. */
export function placeText({ t }: Pick<Texts, 't'>, place: string): string {
  const [, what, number] = /^(Page|Line) (\d+)$/.exec(place) ?? []
  return what === undefined ? visible(place) : t(what === 'Page' ? 'bases.place.page' : 'bases.place.line', { number: number! })
}

/** `part`: the one that somebody has come for, from 1. The page begins there and marks it. */
export function DocumentText({ texts, type, part = null }: { texts: readonly PartOfText[]; type: string; part?: number | null }) {
  const all = useTexts()
  const { t } = all
  const [most, setMost] = useState(Math.max(FIRST_PARTS, part ?? 0))
  const marked = useRef<HTMLLIElement>(null)
  useLayoutEffect(() => {
    marked.current?.focus({ preventScroll: true })
    marked.current?.scrollIntoView({ block: 'center' })
  }, [])
  const isRows = wordOfType(type) === 'csv'
  if (texts.length === 0) return <p className="text-secondary">{t('documents.empty')}</p>
  return (
    <>
      <ol className="divide-y divide-dashed divide-control">
        {texts.slice(0, most).map(({ place, text }, index) => (
          <li key={index} data-part={index} {...(index + 1 === part && { ref: marked, tabIndex: -1, 'data-marked': '' })} className="py-3 first:pt-1 last:pb-1 data-marked:-mx-2 data-marked:rounded-lg data-marked:bg-info-tint data-marked:px-2">
            {index + 1 === part && <p className="mb-1 font-medium">{t('bases.document.here')}</p>}
            {/* several parts of one chapter need its name once */}
            {place !== '' && place !== texts[index - 1]?.place && <h3 className="mb-1 font-semibold wrap-anywhere">{placeText(all, place)}</h3>}
            <div className="space-y-2">
              {shownIn(text, isRows).map((shown, at) =>
                shown.kind === 'text' ? (
                  <p key={at} dir="auto" className="break-words whitespace-pre-wrap">
                    <OutsideText text={shown.text} />
                  </p>
                ) : (
                  <TableOf key={at} {...shown} />
                ),
              )}
            </div>
          </li>
        ))}
      </ol>
      {texts.length > most && (
        <Button className="mt-2" onClick={() => setMost(most + 200)}>
          {t('bases.document.moreParts', { count: texts.length - most })}
        </Button>
      )}
    </>
  )
}

function TableOf({ head, rows }: { head: readonly string[]; rows: ReadonlyArray<readonly string[]> }) {
  const { t } = useTexts()
  return (
    // a wide one scrolls in its own place, so the keyboard has to reach it
    <div tabIndex={0} role="region" aria-label={t('bases.document.table')} className="max-w-full overflow-x-auto">
      <table className="border-collapse text-start">
        <thead>
          <tr>
            {head.map((cell, at) => (
              <th key={at} scope="col" dir="auto" className="border border-subtle bg-fill-selected px-2 py-1 text-start align-top font-semibold">
                {visible(cell)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, at) => (
            <tr key={at}>
              {row.map((cell, column) => (
                <td key={column} dir="auto" className="border border-subtle bg-paper px-2 py-1 align-top whitespace-pre-wrap">
                  {visible(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** So much of what is the same stands before and behind each difference. */
const AROUND = 160
const joined = (texts: readonly PartOfText[]): string => texts.map(({ text }) => text).join('\n\n')

/** What is different between two texts: the words that went and those that came, with a little of what stands around them. */
export function Differences({ before, after }: { before: readonly PartOfText[]; after: readonly PartOfText[] }) {
  const { t } = useTexts()
  const pieces = changedWords(visible(joined(before)), visible(joined(after)))
  if (pieces.every(({ kind }) => kind === 'same')) return <p className="text-secondary">{t('bases.document.sameText')}</p>
  const shortened = (text: string, isFirst: boolean, isLast: boolean): string => {
    if (isFirst) return text.length > AROUND ? `… ${text.slice(-AROUND)}` : text
    if (isLast) return text.length > AROUND ? `${text.slice(0, AROUND)} …` : text
    return text.length > 2 * AROUND ? `${text.slice(0, AROUND)} …\n\n… ${text.slice(-AROUND)}` : text
  }
  return (
    <p dir="auto" className="break-words whitespace-pre-wrap">
      {pieces.map(({ kind, text }, at) =>
        kind === 'same' ? (
          shortened(text, at === 0, at === pieces.length - 1).toWellFormed()
        ) : kind === 'removed' ? (
          <del key={at} className="bg-destructive-tint">
            {text}
          </del>
        ) : (
          <ins key={at} className="bg-success-tint font-semibold">
            {text}
          </ins>
        ),
      )}
    </p>
  )
}
