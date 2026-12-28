/**
 * The form for one database, a new one or one that a page has saved: where it is, how the Runtime signs in, and what one question may cost. It is kept
 * only when the test finds that the account can read and that every change is refused. The Runtime tests it once more by itself before it keeps it.
 */
import { type ReactNode, useId, useState } from 'react'
import type { ApiError } from '../../api/client.ts'
import { type Draft, fieldsOfPlace, fieldsOfWay, type Form, type FormField, inOrder, leadsElsewhere, partsIn, settingsOf } from '../../http-services/form.ts'
import { Fields, type FieldsProps, OneField, Tick } from '../../http-services/pages/Fields.tsx'
import { type EditProps, type ToTry, useEdit, WhyNot } from '../../http-services/pages/use-edit.tsx'
import { fieldWords, type FormWords, partWords, wayWords } from '../../http-services/words.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Choices, Field } from '../../ui/PageField.tsx'
import { Said } from '../../ui/Voice.tsx'
import { databaseField, databasePart, databaseWay, LIMITS, TRIED_WITH_MADE_UP, USUALLY_ASKED } from '../words.ts'
import { type Tested, TestSteps } from './TestSteps.tsx'

export interface DatabaseFormProps extends EditProps {
  form: Form & { system: NonNullable<Form['system']> }
  /** The systems of the card, with their names. One of them is this one. */
  systems?: readonly { id: string; title: string }[]
  chooseSystem?(system: string): void
  /** Below the secret, such as until when its certificate holds. */
  children?: ReactNode
}
type Found = { test: Tested } | { error: ApiError | Lost }

/** The words of one system. What it has none for is called as in the form of a service. */
const wordsOf = (system: string): FormWords => ({
  way: (way) => databaseWay(system, way) ?? wayWords(way),
  field: (place) => databaseField(system, place) ?? fieldWords(place),
  part: (part) => databasePart(system, part.name) ?? partWords(part),
})
const ROWS = 'grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-[repeat(2,minmax(0,1fr))] xl:grid-cols-[repeat(3,minmax(0,1fr))]'

/** `sales`, and `sales-2` where the area has one with this name. */
function freeName(wanted: string, settings: EditProps['settings']): string {
  const taken = new Set(settings.filter(({ value, file }) => value !== null || file !== null).map(({ name }) => name))
  const isFree = (name: string): boolean => !taken.has(`connections.${name}`)
  return isFree(wanted) ? wanted : (Array.from({ length: taken.size + 1 }, (_, at) => `${wanted}-${at + 2}`).find(isFree) ?? wanted)
}

export function DatabaseForm({ systems = [], chooseSystem, children, ...props }: DatabaseFormProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const { form, area, held, settings: known } = props
  const { id: system, title } = form.system
  const [words] = useState(() => wordsOf(system))
  const [found, setFound] = useState<{ of: string; is: Found } | 'asks' | null>(null)

  /** Another limit alone needs no test: the account and its rights are those that were tested. */
  const needsTest = ({ settings, secret }: ToTry): boolean => {
    if (held === null || secret !== null) return true
    return held.parts.length === 0 && leadsElsewhere(held.settings, settings)
  }
  const last = (now: ToTry): Found | null => (found !== null && found !== 'asks' && found.of === whatOf(now) ? found.is : null)
  const isRight = (now: ToTry): boolean => {
    const is = last(now)
    return is !== null && 'test' in is && is.test.ok
  }
  const edit = useEdit(props, {
    kind: `sql ${system}`,
    save: (params, body) => client('connections.save', { params, body: { kind: 'sql', ...body } }),
    create: 'database.keep',
    proposed: freeName(system, known),
    words,
    heldBack: (now) => (needsTest(now) && !isRight(now) ? `${id}-test` : null),
  })
  const { draft, change, wrong, toTry } = edit
  const shown = last(toTry)
  const isTested = isRight(toTry)

  const test = async (): Promise<void> => {
    if (!edit.isReady()) return
    const { name, ...body } = toTry
    const of = whatOf(toTry)
    setFound('asks')
    try {
      setFound({ of, is: { test: await client('connections.try', { params: { area: area.id, connection: name }, body: { kind: 'sql', ...body } }) } })
    } catch (error) {
      const failure = failureOf(error)
      if (!(failure instanceof Lost)) edit.sayAt(failure)
      setFound({ of, is: { error: failure } })
    }
  }

  const ways = form.signIn.map(({ way }) => way)
  const first = USUALLY_ASKED[system] ?? []
  const isFirst = ({ name, isRequired }: FormField): boolean => isRequired || first.includes(name)
  const place = fieldsOfPlace(form).filter(({ name }) => !Object.hasOwn(LIMITS, name))
  const limits = fieldsOfPlace(form).filter(({ name }) => Object.hasOwn(LIMITS, name))
  const ofWay = fieldsOfWay(form, draft.way)
  const shared: Omit<FieldsProps, 'fields'> = { place: '', draft, change, wrong, words }
  const about = words.way(draft.way).hint
  const wrongWay = wrong.get('way') ?? null
  return (
    <div ref={edit.box} className="space-y-4">
      <section aria-labelledby={id} className="space-y-4 rounded-lg border bg-paper p-4">
        <div className="space-y-1">
          <h2 id={id} className="text-title">
            {visible(title)}
          </h2>
          {TRIED_WITH_MADE_UP.includes(system) && <p className="text-label text-secondary">{t('database.madeUp')}</p>}
        </div>
        <div className={`${ROWS} items-end`}>
          {systems.length > 1 && (
            <Field field="system" label={t('database.field.system')} error={null}>
              {(given) => (
                <select {...given} value={system} onChange={(event) => chooseSystem?.(event.target.value)}>
                  {systems.map((one) => (
                    <option key={one.id} value={one.id}>
                      {visible(one.title)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
          {place.filter(isFirst).map((field) => (
            <OneField key={field.name} field={field} {...shared} />
          ))}
          {ways.length > 1 && (
            <Field field="way" label={t('database.signIn')} error={wrongWay}>
              {(given) => (
                <select {...given} aria-describedby={[given['aria-describedby'], about && `${id}-way`].filter(Boolean).join(' ') || undefined} value={draft.way} onChange={(event) => edit.chooseWay(event.target.value)}>
                  {ways.map((way) => {
                    const { label } = words.way(way)
                    return (
                      <option key={way} value={way}>
                        {label ? t(label) : visible(way)}
                      </option>
                    )
                  })}
                </select>
              )}
            </Field>
          )}
          <Limits fields={limits} {...shared} />
        </div>
        <div className="space-y-3">
          {about && (
            <p id={`${id}-way`} className="max-w-prose text-label text-secondary">
              {t(about)}
            </p>
          )}
          {/* with one way there is no field for it, and the Runtime can have something to say about it all the same */}
          {ways.length < 2 && wrongWay !== null && (
            <p data-field="way" className="text-label font-medium text-destructive">
              {wrongWay}
            </p>
          )}
          <div className={`${ROWS} items-start`}>
            {ofWay.filter(({ isRequired }) => isRequired).map((field) => (
              <OneField key={field.name} field={field} {...shared} />
            ))}
            {edit.secret}
            {edit.nameField}
          </div>
          {edit.aboutSecret(children)}
        </div>
        <Fields key={draft.way} {...shared} fields={[...place.filter((field) => !isFirst(field)), ...ofWay.filter(({ isRequired }) => !isRequired)]} more={t('database.more')} />
        <Tick field="test" label={t('connect.test')} hint={t('connect.test.hint')} error={wrong.get('test') ?? null} isOn={draft.test} set={(isOn) => edit.setDraft({ ...draft, test: isOn })} />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button look={isTested ? 'usual' : 'main'} disabled={found === 'asks'} onClick={() => void test()}>
            {t('database.test')}
          </Button>
          <p id={`${id}-test`} className="min-w-0 flex-1 basis-72 text-label text-secondary">
            {t('database.test.about')}
          </p>
        </div>
        <Said when={found} className="text-label font-medium empty:hidden">
          {found === 'asks' ? t('database.test.asks', { system: visible(title) }) : isTested ? t(edit.isChanged ? 'database.test.right' : 'database.test.holds') : null}
        </Said>
        <div role="alert" className="empty:hidden">
          {shown && 'test' in shown && !shown.test.ok && <Notice kind="bad" title={t('database.test.wrong')} />}
          {shown && 'error' in shown && (shown.error instanceof Lost ? <Notice kind="bad">{t('connections.test.unsure')}</Notice> : <WhyNot form={form} words={words} way={draft.way} failure={{ error: shown.error, isHeard: true }} isOnlySecret={false} />)}
        </div>
        {shown && 'test' in shown && <TestSteps test={shown.test} />}
      </section>
      {(held !== null || isTested) && edit.save}
    </div>
  )
}

/** What was tested: another name for it, or that tests may use it, changes nothing about that. */
const whatOf = ({ settings, secret }: ToTry): string => inOrder([settings, secret])

/** The most that one question may cost, together in one place: `20 s`, `500 MB read`, `1,000 rows`. */
function Limits({ fields, draft, change, wrong, words }: Omit<FieldsProps, 'place' | 'words'> & { words?: FormWords | undefined }) {
  const { t } = useTexts()
  const id = useId()
  if (fields.length === 0) return null
  const errors = fields.flatMap(({ name }) => (wrong.has(name) ? [{ name, words: wrong.get(name) }] : []))
  return (
    <Choices field="limits" label={t('database.limits')} hint={undefined} error={errors.length === 0 ? null : <span id={`${id}-wrong`}>{errors.map(({ name, words: said }) => <span key={name} className="block">{said}</span>)}</span>}>
      <div className="flex flex-wrap gap-2">
        {fields.map(({ name, usual }) => {
          const label = words?.field(name).label
          return (
            <label key={name} data-field={name} className="flex flex-1 basis-28 items-center gap-1.5 text-label">
              <span className="sr-only">{label ? t(label) : visible(name)}</span>
              <input
                className={`${FIELD} min-w-16!`}
                value={draft.values[name] ?? ''}
                maxLength={9}
                inputMode="numeric"
                placeholder={usual === undefined ? undefined : String(usual)}
                autoComplete="off"
                aria-invalid={wrong.has(name)}
                aria-describedby={wrong.has(name) ? `${id}-wrong` : undefined}
                onChange={(event) => change(name, { values: { ...draft.values, [name]: event.target.value } })}
              />
              <span aria-hidden className="whitespace-nowrap text-secondary">
                {t(LIMITS[name]!)}
              </span>
            </label>
          )
        })}
      </div>
    </Choices>
  )
}
