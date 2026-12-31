/** The fields for the input of a workflow, group in group and list in list, as its file has them. */
import { useId, useRef, useState, type ReactNode } from 'react'
import type { ListData, ObjectData } from '@nexgile/agent-spec/schema'
import type { FormField } from '@nexgile/agent-spec/answers'
import { type FileDesk, FileField } from '../../files/FileField.tsx'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Field } from '../../ui/FormField.tsx'
import { visible } from '../../ui/outside.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { fieldOf, filesIn, groupOf, keysBelow, keysOf, listOf, needs, ownOf, rowsOf, type Draft } from '../input.ts'

interface Shared {
  /** What is wrong, by the place of the field. */
  problems: ReadonlyMap<string, string>
  isOff: boolean
  /** The rows of the list at this place have changed, so nobody knows any more which of them was wrong. */
  forget(place: string): void
  /** Null: the area takes no files, and a field for one is a text. */
  desk: FileDesk | null
}
interface PartProps<Schema> extends Shared {
  schema: Schema
  draft: Draft | undefined
  onWrite(draft: Draft): void
}

/** The fields of a group. `place`: that of the group, or nothing for the input itself. */
export function InputFields({ schema, draft, onWrite, place = '', ...shared }: PartProps<ObjectData> & { place?: string }) {
  return Object.entries(schema.properties).map(([name, one]) => (
    <Part
      key={name} {...shared} schema={one} field={fieldOf(name, one, needs(schema, name))} place={place === '' ? name : `${place}.${name}`} isRequired={needs(schema, name)}
      draft={ownOf(draft, name)} onWrite={(value) => onWrite({ ...groupOf(draft), [name]: value })}
    />
  ))
}

/** So many empty fields that nobody needs hide the few that count, in a list with several rows above all. */
const HIDES = 4

/**
 * A row with several fields: first those that it needs and those with something in them. The others come with one press, and a field stays once somebody
 * wrote in it. A new row begins with the fields that the rows before it use.
 */
function RowFields({ schema, draft, place, usual = [], onWrite, ...rest }: PartProps<ObjectData> & { place: string; usual?: readonly string[] }) {
  const { t } = useTexts()
  const [isWhole, setWhole] = useState(false)
  const filled = filledIn(schema, draft)
  const [written, setWritten] = useState<ReadonlySet<string>>(() => new Set(filled.length === 0 ? usual : []))
  const beside = Object.keys(schema.properties).filter((name) => !needs(schema, name) && !filled.includes(name) && !written.has(name))
  const isWrong = [...rest.problems.keys()].some((at) => beside.some((name) => at === `${place}.${name}` || at.startsWith(`${place}.${name}.`)))
  const isShort = beside.length >= HIDES && !isWhole && !isWrong
  const shown = isShort ? { ...schema, properties: Object.fromEntries(Object.entries(schema.properties).filter(([name]) => !beside.includes(name))) } : schema
  return (
    <>
      <InputFields
        schema={shown} draft={draft} place={place} {...rest}
        onWrite={(value) => {
          if (!filled.every((name) => written.has(name))) setWritten(new Set([...written, ...filled]))
          onWrite(value)
        }}
      />
      {beside.length >= HIDES && !isWrong && (
        <Button type="button" aria-expanded={isWhole} disabled={rest.isOff} onClick={() => setWhole(!isWhole)}>
          {t('starts.form.beside', { count: beside.length })}
        </Button>
      )}
    </>
  )
}
const filledIn = (schema: ObjectData, draft: Draft | undefined): string[] => Object.keys(schema.properties).filter((name) => isFilled(ownOf(draft, name)))
const isFilled = (draft: Draft | undefined): boolean => draft !== undefined && draft !== '' && !(Array.isArray(draft) && draft.length === 0)

type OnePart = PartProps<ObjectData['properties'][string]> & { field: FormField; place: string; /** The workflow wants it to be there. */ isRequired: boolean; /** It is one of a list, and these are the fields that the others use. */ usual?: readonly string[] }

function Part({ schema, field, place, isRequired, usual, draft, onWrite, ...shared }: OnePart) {
  const { problems, isOff, desk } = shared
  const error = problems.get(place) ?? null
  const files = desk && filesIn(schema)
  if (files) {
    const { types, maxBytes } = fieldOf(field.name, files.file, true)
    const write = (keys: readonly string[]): void => onWrite(schema.type === 'array' ? keys : (keys[0] ?? ''))
    return <FileField desk={desk} field={{ ...field, types, maxBytes }} place={place} count={files.count} keys={keysOf(draft)} error={error} isOff={isOff} onKeys={write} />
  }
  if (schema.type === 'object') {
    return (
      <Frame field={field} place={place} error={error} isGroup>
        {usual ? <RowFields schema={schema} draft={draft} onWrite={onWrite} place={place} usual={usual} {...shared} /> : <InputFields schema={schema} draft={draft} onWrite={onWrite} place={place} {...shared} />}
      </Frame>
    )
  }
  const list = listOf(schema)
  if (list) {
    return (
      <Frame field={field} place={place} error={error}>
        <Rows schema={list} field={field} place={place} isRequired={isRequired} draft={draft} onWrite={onWrite} {...shared} />
      </Frame>
    )
  }
  // a file has to be there already: the text is its number
  return <Field field={field.kind === 'file' ? { ...field, kind: 'text' } : field} place={place} value={(draft ?? (field.kind === 'many' ? [] : '')) as string | readonly string[]} error={error} isOff={isOff} onWrite={onWrite} />
}

/** What holds several fields together. */
function Frame({ field: { title, description, isRequired }, place, error, isGroup = false, children }: { field: FormField; place: string; error: string | null; isGroup?: boolean; children: ReactNode }) {
  const { t } = useTexts()
  const id = useId()
  const hint = [description && visible(description), !isRequired && isGroup && t('starts.form.group')].filter(Boolean).join(' ')
  return (
    <fieldset data-field={place} aria-describedby={[hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined} aria-invalid={error !== null} className="min-w-0 border-s-2 border-subtle ps-4">
      <legend className="mb-1 text-label font-semibold break-words">
        {visible(title)} {!isRequired && <span className="font-normal text-secondary">{t('inbox.field.optional')}</span>}
      </legend>
      {hint && (
        <p id={`${id}-hint`} className="mb-2 text-label break-words text-secondary">
          {hint}
        </p>
      )}
      <div className="space-y-4">{children}</div>
      {error && (
        <p id={`${id}-error`} className="mt-1 text-label font-medium text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  )
}

function Rows({ schema, field, place, isRequired, draft, onWrite, ...shared }: OnePart & { schema: ListData }) {
  const { t } = useTexts()
  const { isOff, forget, desk } = shared
  const list = useRef<HTMLDivElement>(null)
  const rows = rowsOf(schema, isRequired, draft)
  const { items } = schema
  const usual = items.type === 'object' ? [...new Set(rows.flatMap((row) => filledIn(items, row)))] : []
  const nameOf = (index: number): string => t('starts.form.row', { title: schema.items.title ?? field.title, number: index + 1 })
  /** The keyboard goes on where the person is: in the new row, or at the button that is still there. */
  const focusOn = useFocusAfterDrawing()
  const focus = (what: string): void => focusOn(() => list.current?.querySelector<HTMLElement>(what))
  const add = (): void => {
    onWrite([...rows, undefined])
    focus(`[data-field="${CSS.escape(`${place}.${rows.length}`)}"] :is(input, select, textarea, button)`)
  }
  const takeOut = (index: number): void => {
    for (const key of keysBelow(schema.items, rows[index])) desk?.files.remove(key)
    onWrite(rows.filter((_, other) => other !== index))
    forget(place)
    focus(':scope > button')
  }
  return (
    <div ref={list} className="space-y-4">
      {rows.length === 0 && <p className="text-label text-secondary">{t('starts.form.noRows')}</p>}
      {rows.map((row, index) => (
        // a row has no name of its own, and what stands in it comes from `rows` alone
        <div key={index} className="space-y-2">
          <Part
            schema={schema.items} field={{ ...fieldOf(field.name, schema.items, true), title: nameOf(index) }} place={`${place}.${index}`} isRequired usual={usual} {...shared}
            draft={row} onWrite={(value) => onWrite(rows.map((other, at) => (at === index ? value : other)))}
          />
          <Button aria-label={t('starts.form.takeOut.of', { title: visible(nameOf(index)) })} disabled={isOff} onClick={() => takeOut(index)}>
            {t('starts.form.takeOut')}
          </Button>
        </div>
      ))}
      <Button aria-label={t('starts.form.add.to', { title: visible(field.title) })} disabled={isOff || rows.length >= (schema.maxItems ?? Infinity)} onClick={add}>
        {t('starts.form.add')}
      </Button>
    </div>
  )
}
