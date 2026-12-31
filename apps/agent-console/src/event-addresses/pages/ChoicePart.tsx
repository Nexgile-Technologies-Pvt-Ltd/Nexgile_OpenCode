/** Which of several connections of the area the run of an event works with: always the same one, or the one that belongs to a word in the message (TOL-2, #2151). */
import { type ReactNode, useId } from 'react'
import { type FormChoices, nameOfChoices, usualOf } from '../../choices/chosen.ts'
import { fieldOfChoice, lostNames } from '../../choices/later.ts'
import { ChooseConnections } from '../../choices/pages/ChooseConnections.tsx'
import { Lost } from '../../choices/pages/Lost.tsx'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import type { AddressDraft, ChoiceDraft, Look } from '../form.ts'
import type { PartProps } from './SignFields.tsx'

type Event = NonNullable<Look['events']>[number]
interface ChoicePartProps extends PartProps {
  all: readonly FormChoices[]
  /** The message with which the form is tried, read with what stands in the form. Null: there is none. */
  event: Event | null
  /** The id of the list of the places in the message, which the form around it draws. */
  places: string
}

export function ChoicePart({ all, draft, event, places, wrongOf, set }: ChoicePartProps) {
  const change = (name: string, at: string, choice: ChoiceDraft | null): void =>
    set(at, { connections: Object.fromEntries([...Object.entries(draft.connections).filter(([one]) => one !== name), ...(choice ? [[name, choice] as const] : [])]) } satisfies Partial<AddressDraft>)
  return (
    <>
      {all.map((one) => (
        <OneName key={one.name} of={one} said={draft.connections[one.name] ?? null} event={event} places={places} wrongOf={wrongOf} set={(at, choice) => change(one.name, at, choice)} />
      ))}
      {lostNames(all, draft.connections).map((name) => (
        <Lost key={name} name={name} takeOut={() => change(name, fieldOfChoice(name), null)} />
      ))}
    </>
  )
}

// what it needs of the form is only a type: it is loaded alone
const NO_WORD = { word: '', key: '' }
const EMPTY: ChoiceDraft = { by: 'key', key: '', place: '', words: [NO_WORD] }
const EXAMPLE = 'body.branch'

function OneName({ of, said, event, places, wrongOf, set }: { of: FormChoices; said: ChoiceDraft | null; event: Event | null; places: string; wrongOf(field: string): ReactNode; set(at: string, choice: ChoiceDraft): void }) {
  const { t } = useTexts()
  const id = useId()
  const at = fieldOfChoice(of.name)
  const draft = said ?? EMPTY
  const name = nameOfChoices(of)
  const { place, words } = draft
  const wrong = wrongOf(at)
  const chosen = event?.connections?.[of.name]
  const change = (words: ChoiceDraft['words']): void => set(`${at}.keys`, { ...draft, words })
  return (
    <fieldset className="min-w-0 space-y-3 border-t border-subtle pt-4">
      <legend className="float-start mb-2 w-full text-label font-semibold wrap-anywhere">{t('addresses.choice.title', { name })}</legend>
      <div className="clear-both text-label">
        {(['key', 'word'] as const).map((by) => (
          <label key={by} className="flex min-h-8 items-start gap-2 pointer-coarse:min-h-11">
            <input type="radio" name={id} className="mt-0.5 size-4 shrink-0" checked={draft.by === by} onChange={() => set(at, { ...draft, by })} />
            <span className="min-w-0">{t(`addresses.choice.by.${by}`)}</span>
          </label>
        ))}
      </div>
      {draft.by === 'key' ? (
        <ChooseConnections all={[of]} chosen={said && said.key !== '' ? { [of.name]: said.key } : usualOf([of])} onChoose={(next) => set(at, { ...draft, key: next[of.name]! })} problems={new Map(wrong === null ? [] : [[of.name, wrong]])} hint={t('chosen.later.address')} />
      ) : (
        <>
          <Field field={`${at}.from`} label={t('addresses.choice.from', { name })} hint={t('addresses.choice.from.hint')} error={wrongOf(`${at}.from`)}>
            {(shared) => <input {...shared} type="text" list={places} maxLength={500} autoComplete="off" spellCheck={false} placeholder={EXAMPLE} value={place} onChange={({ target }) => set(`${at}.from`, { ...draft, place: target.value })} className={`${FIELD} font-mono text-mono-ui`} />}
          </Field>
          <Words of={of} words={words} change={change} error={wrongOf(`${at}.keys`)} />
          {event && place.trim() !== '' && chosen !== undefined && <p className="text-label text-secondary wrap-anywhere">{t('addresses.choice.there', { choice: of.choices.find(({ key }) => key === chosen)?.title ?? visible(chosen) })}</p>}
        </>
      )}
    </fieldset>
  )
}

/** Which word means which connection. */
function Words({ of, words, change, error }: { of: FormChoices; words: ChoiceDraft['words']; change(words: ChoiceDraft['words']): void; error: ReactNode }) {
  const { t } = useTexts()
  const id = useId()
  const put = (at: number, part: Partial<(typeof words)[number]>): void => change(words.map((one, n) => (n === at ? { ...one, ...part } : one)))
  return (
    <fieldset data-field={`${fieldOfChoice(of.name)}.keys`} aria-describedby={[`${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ')} className="min-w-0">
      <legend className="mb-1 text-label font-medium">{t('addresses.choice.words')}</legend>
      <p id={`${id}-hint`} className="mb-2 text-label text-secondary">
        {t('addresses.choice.words.hint')}
      </p>
      <ul className="space-y-2">
        {words.map(({ word, key }, at) => (
          <li key={at} className="flex flex-wrap items-center gap-2 rounded-md max-sm:border max-sm:p-2">
            <input type="text" maxLength={200} autoComplete="off" spellCheck={false} aria-label={t('addresses.choice.word', { number: at + 1 })} aria-invalid={error !== null} value={word} onChange={({ target }) => put(at, { word: target.value })} className={`${FIELD} min-w-32 flex-1`} />
            <span aria-hidden className="text-secondary max-sm:hidden">
              →
            </span>
            <select aria-label={t('addresses.choice.word.for', { number: at + 1, name: nameOfChoices(of) })} aria-invalid={error !== null} value={key} onChange={({ target }) => put(at, { key: target.value })} className={`${FIELD} min-w-32 flex-1`}>
              <option value="">{t('addresses.choice.word.choose')}</option>
              {key !== '' && !of.choices.some((one) => one.key === key) && <option value={key}>{t('addresses.choice.word.gone', { key: visible(key) })}</option>}
              {of.choices.map((one) => (
                <option key={one.key} value={one.key}>
                  {one.title}
                </option>
              ))}
            </select>
            <Button aria-label={t('addresses.choice.word.takeOut.named', { word: word.trim() === '' ? String(at + 1) : visible(word.trim()) })} onClick={() => change(words.length === 1 ? [NO_WORD] : words.filter((_, n) => n !== at))}>
              {t('addresses.choice.word.takeOut')}
            </Button>
          </li>
        ))}
      </ul>
      {error && (
        <p id={`${id}-error`} className="mt-1 text-label font-medium text-destructive">
          {error}
        </p>
      )}
      <div className="mt-2">
        <Button onClick={() => change([...words, NO_WORD])}>{t('addresses.choice.word.add')}</Button>
      </div>
    </fieldset>
  )
}
