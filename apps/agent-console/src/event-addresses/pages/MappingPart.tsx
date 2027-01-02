/** Which value of the run comes out of which place of the message, chosen from one that has arrived or that somebody has pasted. */
import { startOf } from '@nexgile/agent-spec/cut'
import { type ReactNode, useId } from 'react'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { InputFields } from '../../starts/pages/InputFields.tsx'
import { type Draft, fieldOf, needs } from '../../starts/input.ts'
import { useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import { type AddressDraft, canWrite, type FieldDraft, fieldDraft, type Look, type Source } from '../form.ts'
import { shortPlace } from '../words.ts'
import { PLACES } from './SignFields.tsx'

type Event = NonNullable<Look['events']>[number]
interface MappingPartProps {
  input: ObjectData
  draft: AddressDraft
  /** The message with which the form is tried, read with what stands in the form. Null: there is none. */
  event: Event | null
  /** Of each value only what kind it is: this person may not see more. */
  isShape: boolean
  /** By the place of the field, without `input.` before it. */
  wrong: ReadonlyMap<string, ReactNode>
  wrongText: ReadonlyMap<string, string>
  set(part: Partial<AddressDraft>, field: string): void
  /** What stood there as wrong belongs to rows that have other numbers now. */
  forget(place: string): void
  children?: ReactNode
}

export function MappingPart({ input, draft, event, isShape, wrong, wrongText, set, forget, children }: MappingPartProps) {
  const { t } = useTexts()
  const name = useId()
  const all = Object.entries(input.properties)
  return (
    <fieldset className="min-w-0 space-y-3 border-t border-subtle pt-4">
      <legend className="float-start mb-2 w-full text-label font-semibold">{t('addresses.map.title')}</legend>
      <div className="clear-both text-label">
        {([true, false] as const).map((isMapped) => (
          <label key={String(isMapped)} className="flex min-h-8 items-start gap-2 pointer-coarse:min-h-11">
            <input type="radio" name={name} className="mt-0.5 size-4 shrink-0" checked={draft.isMapped === isMapped} onChange={() => set({ isMapped }, 'input')} />
            <span className="min-w-0">{t(isMapped ? 'addresses.map.values' : 'addresses.map.whole')}</span>
          </label>
        ))}
      </div>
      {children}
      {draft.isMapped &&
        (all.length === 0 ? (
          <p className="text-label text-secondary">{t('starts.form.nothing')}</p>
        ) : (
          <div className="rounded-lg border">
            <div aria-hidden className="hidden gap-3 border-b border-subtle px-3 py-2 text-label text-secondary sm:grid sm:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]">
              <span>{t('addresses.map.value')}</span>
              <span>{t('addresses.map.from')}</span>
            </div>
            <ul className="divide-y divide-subtle">
              {all.map(([field]) => (
                <OneValue
                  key={field}
                  name={field}
                  input={input}
                  draft={draft.fields[field] ?? fieldDraft(field, input)}
                  event={event}
                  isShape={isShape}
                  error={wrong.get(field) ?? null}
                  wrongText={wrongText}
                  set={(next) => set({ fields: { ...draft.fields, [field]: next } }, `input.${field}`)}
                  forget={forget}
                />
              ))}
            </ul>
          </div>
        ))}
    </fieldset>
  )
}

const EXAMPLE = 'body.id'

interface OneValueProps {
  name: string
  input: ObjectData
  draft: FieldDraft
  event: Event | null
  isShape: boolean
  error: ReactNode
  wrongText: ReadonlyMap<string, string>
  set(draft: FieldDraft): void
  forget(place: string): void
}

function OneValue({ name, input, draft, event, isShape, error, wrongText, set, forget }: OneValueProps) {
  const { t } = useTexts()
  const id = useId()
  const schema = input.properties[name]!
  const isNeeded = needs(input, name) && schema.nullable !== true
  const { title, description } = fieldOf(name, schema, isNeeded)
  const mayWrite = canWrite(schema)
  const sources: Source[] = ['place', ...(mayWrite ? (['value'] as const) : []), ...(isNeeded ? [] : (['empty'] as const))]
  const written = (value: Draft | undefined, change: (value: Draft | undefined) => void): ReactNode => (
    <InputFields schema={{ ...input, properties: { [name]: schema }, required: [name] }} draft={{ [name]: value }} onWrite={(all) => change((all as Record<string, Draft | undefined>)[name])} problems={wrongText} isOff={false} forget={forget} desk={null} />
  )
  const said = [description && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined
  return (
    <li data-field={`input.${name}`} data-wrong={error ? '' : undefined} className="gap-3 px-3 py-3 sm:grid sm:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]">
      <div className="min-w-0 text-label max-sm:mb-2">
        <span id={`${id}-name`} className="font-medium break-words">
          {visible(title)}
        </span>{' '}
        {!isNeeded && <span className="text-secondary">{t('inbox.field.optional')}</span>}
        {description && (
          <p id={`${id}-hint`} className="text-secondary wrap-anywhere">
            {visible(description)}
          </p>
        )}
      </div>
      <div className="min-w-0 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          {sources.length > 1 && (
            <select id={`${id}-from`} aria-label={t('addresses.map.source', { title: visible(title) })} value={draft.from} onChange={({ target }) => set({ ...draft, from: target.value as Source })} className={`${FIELD} max-w-32`}>
              {sources.map((source) => (
                <option key={source} value={source}>
                  {t(`addresses.map.source.${source}`)}
                </option>
              ))}
            </select>
          )}
          {draft.from === 'place' && (
            <input
              type="text"
              list={PLACES}
              maxLength={500}
              autoComplete="off"
              spellCheck={false}
              placeholder={EXAMPLE}
              aria-label={t('addresses.map.place', { title: visible(title) })}
              aria-invalid={error !== null}
              aria-describedby={said}
              value={draft.place}
              onChange={({ target }) => set({ ...draft, place: target.value })}
              className={`${FIELD} min-w-42 flex-1 font-mono text-mono-ui`}
            />
          )}
        </div>
        {error && (
          <p id={`${id}-error`} className="text-label font-medium text-destructive">
            {error}
          </p>
        )}
        {draft.from === 'value' && written(draft.value, (value) => set({ ...draft, value }))}
        {event && draft.from === 'place' && draft.place.trim() !== '' && <There name={name} event={event} isShape={isShape} />}
        {draft.from === 'place' && mayWrite && (
          <label className="flex min-h-7 items-start gap-2 text-label pointer-coarse:min-h-11">
            <input type="checkbox" aria-describedby={`${id}-name`} className="mt-0.5 size-4 shrink-0" checked={draft.hasOr} onChange={({ target }) => set({ ...draft, hasOr: target.checked })} />
            <span className="min-w-0">{t('addresses.map.or')}</span>
          </label>
        )}
        {draft.from === 'place' && draft.hasOr && <div className="sm:ps-6">{written(draft.or, (or) => set({ ...draft, or }))}</div>}
      </div>
    </li>
  )
}

const KINDS = { text: 'addresses.kind.text', number: 'addresses.kind.number', 'true or false': 'addresses.kind.boolean' } as const
export const kindKey = (kind: unknown) => (typeof kind === 'string' && Object.hasOwn(KINDS, kind) ? KINDS[kind as keyof typeof KINDS] : null)

/** What the run would get of the message that is shown. */
function There({ name, event, isShape }: { name: string; event: Event; isShape: boolean }) {
  const { t } = useTexts()
  const problem = event.problems.find(({ field }) => field === name || field.startsWith(`${name}.`))
  const value = (event.input as Record<string, unknown> | null)?.[name]
  if (problem?.code === 'missing' || (value === undefined && !problem)) return <p className="text-label text-secondary">{t('addresses.map.nothing')}</p>
  const kind = isShape ? kindKey(value) : null
  const shown = kind ? t(kind) : visible(typeof value === 'string' ? value : (JSON.stringify(value) ?? ''))
  return (
    <p className="text-label text-secondary wrap-anywhere">
      {t('addresses.map.there')} <bdi className={kind ? '' : 'font-mono text-mono-ui text-foreground'}>{shown.length > 200 ? `${startOf(shown, 200)}…` : shown === '' ? '“”' : shown}</bdi>
      {problem && <span className="block font-medium text-destructive">{t('addresses.why.value.wrong', { place: visible(shortPlace(problem.place ?? name)) })}</span>}
    </p>
  )
}
