/** The fields of a table or of a collection in words, with what is worth knowing about each. */
import { Fragment, type ReactNode } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import type { Texts } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import type { Line, Note } from '../fields.ts'

const KINDS: readonly string[] = ['amount', 'day', 'list', 'moment', 'number', 'text', 'whole', 'yesNo']
/** What a document can hold in a field, as the program that looks at it calls it, by the words that the page has for it. */
const OTHERS: Readonly<Record<string, string>> = { text: 'text', integer: 'whole', decimal: 'number', boolean: 'yesNo', date: 'day', moment: 'moment', list: 'list' }

const kindWords = ({ t }: Pick<Texts, 't'>, kind: string): string => t(`asking.kind.${KINDS.includes(kind) ? kind : 'other'}` as TextKey)

export function noteWords(texts: Pick<Texts, 't'>, note: Note): string {
  const { t } = texts
  if (note.is === 'missing') return t('asking.note.missing', { count: note.count })
  if (note.is === 'other') return t('asking.note.other', { kind: kindWords(texts, OTHERS[note.kind] ?? 'other'), count: note.count })
  return t(note.is === 'never' ? 'asking.note.never' : 'asking.note.personal')
}

/** A long name such as `lines[].parts[].name` goes on in the next line after a point, and not in the middle of a word. */
const Breaks = ({ name }: { name: string }) => name.split(/(?<=\.)/).map((part, nth) => <Fragment key={nth}>{nth > 0 && <wbr />}{part}</Fragment>)

/** `wordsOf`: what stands in place of the words of a field, such as the inputs of somebody who repairs them. */
export function FieldTable({ label, lines, wordsOf }: { label: string; lines: readonly Line[]; wordsOf?(line: Line): ReactNode }) {
  const texts = useTexts()
  const { t } = texts
  const columns = [{ id: 'field', name: t('asking.field'), className: 'w-[31%]' }, { id: 'words', name: t('asking.words') }, { id: 'note', name: t('asking.note'), className: 'w-[31%]' }]
  return (
    <Table label={label} columns={columns} look="short" isInCard>
      {lines.map((line) => (
        <Row key={`${line.table} ${line.column} ${line.isList}`} data-field-of-table={line.column}>
          <RowName>
            <bdi className={`wrap-anywhere ${line.isList ? 'font-semibold' : ''}`}><Breaks name={visible(line.column)} /></bdi>
            <span className="block text-secondary">{kindWords(texts, line.kind)}</span>
          </RowName>
          <Cell of="words">{wordsOf ? wordsOf(line) : <InWords line={line} />}</Cell>
          <Cell of="note">
            {line.notes.length > 0 && (
              <span className="inline-flex flex-wrap gap-1 align-top">
                {line.notes.map((note) => (
                  <Pill key={`${note.is} ${'kind' in note ? note.kind : ''}`} tone={note.is === 'missing' || note.is === 'other' ? 'info' : 'none'}>
                    {noteWords(texts, note)}
                  </Pill>
                ))}
              </span>
            )}
          </Cell>
        </Row>
      ))}
    </Table>
  )
}

function InWords({ line: { title, description, currency } }: { line: Line }) {
  const { t } = useTexts()
  if (title === null && description === null) return <span className="text-secondary">{t('asking.words.none')}</span>
  return (
    <>
      {title !== null && <span className="break-words">{visible(title)}{currency !== null && `, ${visible(currency)}`}</span>}
      {description !== null && <span className="block break-words whitespace-pre-line text-secondary">{visible(description)}</span>}
    </>
  )
}
