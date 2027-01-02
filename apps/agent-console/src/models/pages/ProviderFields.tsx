/** The fields of a connection to models, and what is wrong with them. The same ones stand in a card beside the roles and in the dialog that adds a provider. */
import { Fragment, type ReactNode, type RefObject, useState } from 'react'
import { LongText } from '../../http-services/pages/Fields.tsx'
import type { TextKey } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { SHARED_CHOICE } from '../../secrets/shared.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { Refused } from '../../settings/pages/Refused.tsx'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { Notice } from '../../ui/Notice.tsx'
import { Field } from '../../ui/PageField.tsx'
import type { Failure } from '../../ui/ReasonDialog.tsx'
import { Tick } from '../../ui/Tick.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { type Draft, type FieldName, type FormField, isLong, moreFields, partsOf, placeFields, placeOf, problemsOf, wayFields, YES } from '../provider.ts'
import { choiceWords, fieldWords, partWords, PROBLEMS, wayWords } from '../provider-words.ts'

export type Wrong = ReadonlyMap<string, ReactNode>
export type Given = Readonly<Record<string, string>>
const NOTHING: Wrong = new Map()

/** What is wrong, by the name of the field, and the way of the keyboard to the first of it. */
export function useWrong(box: RefObject<HTMLElement>) {
  const { t } = useTexts()
  const [wrong, setWrong] = useState(NOTHING)
  const focusOn = useFocusAfterDrawing()
  const heal = (at: string): void => setWrong((before) => (before.has(at) ? new Map([...before].filter(([one]) => one !== at)) : before))
  return {
    wrong,
    heal,
    clear: () => setWrong(NOTHING),
    focusOn,
    /** Whether it can be sent. `missing`: secrets that have to be given and are not. */
    check(draft: Draft | null, missing: readonly string[], others: ReadonlyArray<[at: string, problem: TextKey]> = []): boolean {
      const found = new Map<string, ReactNode>(others.map(([at, problem]) => [at, t(problem)]))
      if (draft) for (const [at, problem] of problemsOf(draft)) found.set(at, t(PROBLEMS[problem]))
      for (const part of missing) found.set(`keys.${part}`, t('connect.problem.missing'))
      setWrong(found)
      if (found.size > 0) focusOn(() => box.current?.querySelector<HTMLElement>('[aria-invalid="true"]:is(input, select, textarea), [aria-invalid="true"] input'))
      return found.size === 0
    },
    /** What the Runtime says about a field stands at that field too. */
    say(draft: Draft | null, error: Failure['error']): void {
      const found = new Map<string, ReactNode>()
      for (const { field, message } of error?.fields ?? []) {
        const at = draft ? placeOf(draft, field) : field
        if (at !== null) found.set(at, <span lang="en">{visible(asSentence(message))}</span>)
      }
      setWrong(found)
    },
  }
}
/** The Runtime names what is wrong, "is missing", or says a whole sentence. */
const asSentence = (message: string): string => (/^[a-z]/.test(message) ? `This ${message}${/[.!?]$/.test(message) ? '' : '.'}` : message)

/** Two in a row where the card or the dialog has room for it. */
const Rows = ({ children }: { children: ReactNode }) => (
  <div className="@container">
    <div className="grid grid-cols-[minmax(0,1fr)] items-end gap-4 @lg:grid-cols-[repeat(2,minmax(0,1fr))]">{children}</div>
  </div>
)
const WHOLE_ROW = 'min-w-0 @lg:col-span-2'

export interface FieldsProps {
  draft: Draft
  set(draft: Draft): void
  wrong: Wrong
  heal(at: string): void
}

function OneField({ field: { name, choices, isYes, usual, isRequired }, draft, set, wrong, heal }: FieldsProps & { field: FormField }) {
  const { t } = useTexts()
  const { label, hint } = fieldWords(draft, name)
  const error = wrong.get(name) ?? null
  const value = draft.fields[name] ?? ''
  const write = (text: string): void => {
    heal(name)
    set({ ...draft, fields: { ...draft.fields, [name]: text } })
  }
  if (isYes) return <Tick field={name} label={t(label)} hint={hint && t(hint)} error={error} isOn={value === YES} set={(isOn) => write(isOn ? YES : '')} />
  const isNumber = name === 'firstAnswerWithin' || name === 'nextPieceWithin'
  return (
    <Field field={name} label={t(label)} hint={hint && t(hint)} error={error}>
      {(shared) =>
        choices ? (
          <select {...shared} value={value === '' ? choices[0] : value} onChange={(event) => write(event.target.value === choices[0] ? '' : event.target.value)}>
            {choices.map((one) => (
              <option key={one} value={one}>
                {t(choiceWords(draft, one))}
              </option>
            ))}
          </select>
        ) : (
          <input {...shared} value={value} aria-required={isRequired} maxLength={isNumber ? 5 : 2000} inputMode={isNumber ? 'numeric' : undefined} placeholder={usual && t('connect.asUsual', { what: usual })} spellCheck={false} autoComplete="off" autoCapitalize="none" dir="ltr" onChange={(event) => write(event.target.value)} />
        )
      }
    </Field>
  )
}

/** One that is alone in its row, because it is long. */
const isWide = (name: FieldName): boolean => ['address', 'labels', 'isLocked', 'isTemporary', 'api', 'signInAddress', 'audience'].includes(name)
const list = (fields: readonly FormField[], props: FieldsProps): ReactNode[] =>
  fields.map((field) => (
    <div key={field.name} className={isWide(field.name) || fields.length === 1 ? WHOLE_ROW : 'min-w-0'}>
      <OneField field={field} {...props} />
    </div>
  ))

/** Where it leads, and what holds for the texts that go there. */
export const PlaceFields = (props: FieldsProps) => <Rows>{list([...placeFields(props.draft), { name: 'labels' }], props)}</Rows>

/** What the way to sign in asks for. `parts`: the secrets that have to be given now. */
export function SignInFields({ parts, given, give, area, choose, ...props }: FieldsProps & KeyFieldsProps & Sharing) {
  const { t } = useTexts()
  const { draft, wrong } = props
  const { hint } = wayWords(draft.kind, draft.way)
  const fields = wayFields(draft)
  // one that is kept is not asked for, and nothing about it stands here
  const shown = partsOf(draft).filter((part) => parts.includes(part) || draft.named?.[part] !== undefined)
  return (
    <div className="space-y-4">
      {hint && (
        <p className="text-label text-secondary">
          {t(hint)} {draft.kind === 'azure-openai' && draft.way !== 'key' && t('models.provider.tried')}
        </p>
      )}
      {wrong.has('way') && <p className="text-label font-medium text-destructive wrap-anywhere">{wrong.get('way')}</p>}
      {(fields.length > 0 || shown.length > 0) && (
        <Rows>
          {list(fields, props)}
          {shown.map((part) => (
            <Fragment key={part}>
              <div className="min-w-0 empty:hidden @lg:col-span-2">
                <OpenPage page={SHARED_CHOICE} area={area} of={shown.length > 1 ? t(partWords(part)!.label) : null} chosen={draft.named?.[part] ?? null} choose={(name) => choose(part, name)} />
              </div>
              {parts.includes(part) && <KeyCells parts={[part]} isAlone={shown.length === 1} given={given} give={give} wrong={wrong} />}
            </Fragment>
          ))}
        </Rows>
      )}
    </div>
  )
}

interface Sharing {
  area: AreaOfMe
  /** A secret of the area stands for this part. Null: it gets its own. */
  choose(part: string, name: string | null): void
}
export interface KeyFieldsProps {
  parts: readonly string[]
  given: Given
  give(part: string, value: string): void
}
/** The secrets alone. */
export const KeyFields = (props: KeyFieldsProps & { wrong: Wrong }) => (
  <Rows>
    <KeyCells {...props} isAlone={props.parts.length === 1} />
  </Rows>
)
function KeyCells({ parts, given, give, wrong, isAlone }: KeyFieldsProps & { wrong: Wrong; isAlone: boolean }) {
  const { t } = useTexts()
  return (
    <>
      {parts.map((part) => {
        const words = partWords(part)
        const value = given[part] ?? ''
        return (
          <div key={part} className={isLong(part) || isAlone ? WHOLE_ROW : 'min-w-0'}>
            <Field field={`keys.${part}`} label={t('connect.part.label', { part: words ? t(words.label) : visible(part) })} hint={words?.hint && t(words.hint)} error={wrong.get(`keys.${part}`) ?? null}>
              {(shared) =>
                isLong(part) ? (
                  <LongText given={shared} value={value} set={(text) => give(part, text)} hasFile isSecret />
                ) : (
                  <input {...shared} type="password" autoComplete="new-password" spellCheck={false} maxLength={10_000} value={value} onChange={(event) => give(part, event.target.value)} />
                )
              }
            </Field>
          </div>
        )
      })}
    </>
  )
}

/** What most leave as it is. It opens by itself where somebody has filled in something, or where something is wrong. */
export function MoreFields(props: FieldsProps) {
  const { t } = useTexts()
  const { draft, wrong } = props
  const fields = moreFields(draft)
  const [isOpen, setOpen] = useState(fields.some(({ name }) => (draft.fields[name] ?? '') !== ''))
  return (
    <details open={isOpen || fields.some(({ name }) => wrong.has(name))} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="flex min-h-9 items-center gap-1 text-label font-medium underline underline-offset-2 pointer-coarse:min-h-11">{t('models.provider.special')}</summary>
      <div className="pt-3">
        <Rows>{list(fields, props)}</Rows>
      </div>
    </details>
  )
}

/** `reason` of the answer. */
const REASONS: Readonly<Record<string, TextKey>> = {
  behind: 'changes.refused.behind', waits_already: 'changes.refused.waits', locked: 'changes.refused.locked', only_in_file: 'changes.refused.locked', not_usable: 'connect.refused.notUsable', wrong_key: 'models.provider.refused.key', too_large: 'changes.refused.tooLarge', unchanged: 'changes.refused.unchanged', not_stored: 'changes.refused.gone',
}

/** Why it was not saved. `isKey`: nothing but a key was sent, and sending it twice does no harm. */
export function WhyNot({ draft, failure: { error, isHeard }, isKey = false }: { draft: Draft | null; failure: Failure; isKey?: boolean }) {
  const { t } = useTexts()
  if (error === null) return <Notice kind="bad">{t(isKey && isHeard ? 'models.provider.key.unsure' : isHeard ? 'shell.notDone' : 'changes.unsure')}</Notice>
  const words = REASONS[error.reason ?? (error.code === 'too_large' ? 'too_large' : '')]
  if (!words) return <Refused failure={{ error, isHeard }} />
  const labelOf = (field: string): TextKey | null => {
    const at = draft ? placeOf(draft, field) : field
    if (at === null) return null
    if (at.startsWith('keys.')) return partWords(at.slice('keys.'.length))?.label ?? null
    return at === 'way' ? 'models.provider.way' : at === 'kind' ? 'models.provider.kind' : fieldWords(draft!, at as FieldName).label
  }
  return (
    <Notice kind="bad" title={t(words)}>
      {error.fields.length > 0 && (
        <ul className="mt-1 list-disc space-y-1 ps-5">
          {error.fields.map(({ field, message }, index) => {
            const label = labelOf(field)
            return (
              <li key={index} className="wrap-anywhere">
                {label && `${t(label)}: `}
                {/* the Runtime says what is wrong with a value, and it speaks English */}
                <span lang="en">{visible(message)}</span>
              </li>
            )
          })}
        </ul>
      )}
    </Notice>
  )
}
