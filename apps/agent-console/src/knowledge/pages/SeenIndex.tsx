/** What somebody sees of an index before they connect it (KNW-1, #2155): those that are there, and of the chosen one its size, a few examples, and what works otherwise. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { useId, useState } from 'react'
import { useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { type Found, noteText, ofText, rightsText, sizeText, type There } from '../index-form.ts'
import { placeText } from '../place-text.ts'

/** From so many on somebody looks for a name in place of reading all of them. */
const MANY = 8

export function IndexesThere({ there: { there, isWhole }, chosen, isBusy, choose }: { there: There; chosen: string; isBusy: boolean; choose(index: string): void }) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const [words, setWords] = useState('')
  if (there.length === 0) return <p className="text-label text-secondary">{t('bases.index.there.none')}</p>
  const wanted = lookedFor(words.trim())
  const shown = there.filter(({ index, title }) => lookedFor(index).includes(wanted) || lookedFor(title).includes(wanted))
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h3 id={id} className="text-label font-semibold">
        {t('bases.index.there', { count: there.length })}
      </h3>
      {there.length > MANY && <input type="search" value={words} aria-label={t('bases.index.there.find')} placeholder={t('bases.index.there.find')} onChange={(event) => setWords(event.target.value)} className={FIELD} />}
      {shown.length === 0 && <p className="text-label text-secondary">{t('bases.index.there.notFound')}</p>}
      <ul className="max-h-72 divide-y overflow-y-auto rounded-lg border empty:hidden">
        {shown.map((one) => {
          const about = [...(one.of === null ? [] : [ofText(texts, one.of)]), sizeText(texts, one)].filter(Boolean).join(', ')
          return (
            <li key={one.index}>
              <button type="button" aria-pressed={one.index === chosen} disabled={isBusy} onClick={() => choose(one.index)} className="flex min-h-9 w-full flex-wrap items-baseline gap-x-3 px-3 py-1.5 text-start text-label hover:bg-fill-hover aria-pressed:bg-accent-tint pointer-coarse:min-h-11">
                <span className="min-w-0 font-medium wrap-anywhere">{visible(one.title)}</span>
                {one.title !== one.index && <span className="min-w-0 text-secondary wrap-anywhere">{visible(one.index)}</span>}
                {about !== '' && <span className="text-secondary">{about}</span>}
              </button>
            </li>
          )
        })}
      </ul>
      {!isWhole && <p className="text-label text-secondary">{t('bases.index.there.more')}</p>}
    </section>
  )
}

export function SeenIndex({ index, found }: { index: string; found: Found }) {
  const texts = useTexts()
  const { t } = texts
  const size = sizeText(texts, found)
  const rights = rightsText(texts, found)
  const { of, examples, notes, can } = found
  return (
    <div data-seen className="space-y-2">
      <p className="text-label">
        <strong className="wrap-anywhere">{visible(index)}</strong>
        {size !== null && ` · ${size}`}
      </p>
      {examples.length > 0 && (
        <Table label={t('bases.index.seen.examples')} columns={[{ id: 'example', name: t('bases.index.seen.example') }, ...(of === null ? [] : [{ id: 'of', name: t('bases.index.seen.kind'), className: 'sm:w-[35%]' }])]}>
          {examples.map(({ title, place }) => (
            <Row key={title}>
              <RowName className="wrap-anywhere">
                {visible(title)}
                {place !== null && `, ${placeText(texts, place)}`}
              </RowName>
              {of !== null && <Cell of="of">{ofText(texts, of)}</Cell>}
            </Row>
          ))}
        </Table>
      )}
      <p className="flex flex-wrap gap-2">
        <Pill tone={can.question ? 'good' : 'none'}>{t(can.question ? 'bases.index.seen.order.its' : 'bases.index.seen.order.ours')}</Pill>
        <Pill tone={rights.tone}>{rights.text}</Pill>
      </p>
      {notes.length > 0 && (
        <details className="text-label">
          <summary className="min-h-8 cursor-pointer content-center font-medium pointer-coarse:min-h-11">{t('bases.index.seen.notes')}</summary>
          <ul className="list-disc space-y-1 ps-5">
            {notes.map(({ code, text }) => {
              const own = noteText(texts, code)
              return (
                <li key={code} lang={own === null ? 'en' : undefined}>
                  {own ?? visible(text)}
                </li>
              )
            })}
          </ul>
        </details>
      )}
    </div>
  )
}
