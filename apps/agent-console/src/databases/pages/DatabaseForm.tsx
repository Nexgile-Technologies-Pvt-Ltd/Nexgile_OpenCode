/**
 * The form for one database, a new one or one that a page has saved: where it is, how the Runtime signs in, and what one question may cost. It is kept
 * only when the test finds that the account can read and that every change is refused. The Runtime tests it once more by itself before it keeps it.
 */
import { type ReactNode, useId, useState } from 'react'
import type { ApiError } from '../../api/client.ts'
import { CardHead } from '../../connections/pages/Frame.tsx'
import { LastGood, TEST_TAKES, type Tested, TestFrame, TestLines, TRY_TAKES } from '../../connections/pages/TestCard.tsx'
import { fieldsOfWay, type Form, type FormField, inOrder, leadsElsewhere } from '../../http-services/form.ts'
import { Fields, type FieldsProps, FormGrid, OneField } from '../../http-services/pages/Fields.tsx'
import { type EditProps, type ToTry, useEdit, WhyNot } from '../../http-services/pages/use-edit.tsx'
import { freeName } from '../../connections/names.ts'
import { fieldWords, type FormWords, partWords, wayWords } from '../../http-services/words.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Choices, Field } from '../../ui/PageField.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { Tick } from '../../ui/Tick.tsx'
import { Said } from '../../ui/Voice.tsx'
import { aboutTest, databaseField, databasePart, databaseWay, isTriedWithMadeUp, LIMITS, USUALLY_ASKED } from '../words.ts'

export interface DatabaseFormProps extends EditProps {
  form: Form & { system: NonNullable<Form['system']> }
  /** The systems of the card, with their names. One of them is this one. */
  systems?: readonly { id: string; title: string }[]
  /** The name of a new one. Without it, that of its system. */
  proposed?: string
  chooseSystem?(system: string): void
  /** The Runtime has asked the database that is saved, so there is more to hear about it. */
  heard?(): Promise<void>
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

export function DatabaseForm({ systems = [], proposed, chooseSystem, heard, children, ...props }: DatabaseFormProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const { form, area, held, taken = [], start } = props
  const { id: system, title, port } = form.system
  const [words] = useState(() => wordsOf(system))
  const [found, setFound] = useState<{ of: string; is: Found } | 'asks' | null>(null)

  /** Another limit alone needs no test: the account and its rights are those that were tested. */
  const needsTest = ({ settings, secret, named }: ToTry): boolean => {
    if (held === null || secret !== null || named !== undefined) return true
    return held.parts.length === 0 && leadsElsewhere(held.settings, settings)
  }
  const last = (now: ToTry): Found | null => (found !== null && found !== 'asks' && found.of === whatOf(now) ? found.is : null)
  const isRight = (now: ToTry): boolean => {
    const is = last(now)
    return is !== null && 'test' in is && is.test.ok
  }
  const edit = useEdit(props, {
    kind: `sql ${system}`,
    save: (params, body) => client('connections.save', { params, body: { kind: 'sql', ...body } }, TRY_TAKES),
    create: 'database.keep',
    proposed: start?.name ?? proposed ?? freeName(system, taken),
    words,
    heldBack: (now) => (needsTest(now) && !isRight(now) ? `${id}-test` : null),
  })
  const { draft, change, wrong, toTry } = edit
  const shown = last(toTry)
  const isTested = isRight(toTry)
  /** Nothing is typed, so the one that is saved is asked, and everybody hears what became of it. */
  const isSaved = held !== null && !edit.isChanged && (area.features?.includes('connections') ?? false)

  const test = async (): Promise<void> => {
    if (!isSaved && !edit.isReady()) return
    const { name, ...body } = toTry
    const of = whatOf(toTry)
    const params = { area: area.id, connection: name }
    setFound('asks')
    try {
      setFound({ of, is: { test: isSaved ? await client('connections.test', { params }, TEST_TAKES) : await client('connections.try', { params, body: { kind: 'sql', ...body } }, TRY_TAKES) } })
    } catch (error) {
      const failure = failureOf(error)
      if (!(failure instanceof Lost)) edit.sayAt(failure)
      setFound({ of, is: { error: failure } })
    } finally {
      if (isSaved) void heard?.()
    }
  }

  const ways = form.signIn.map(({ way }) => way)
  const first = USUALLY_ASKED[system] ?? []
  // whoever looks at one that is there wants to see where it leads, and how
  const isFirst = ({ name, isRequired }: FormField): boolean => isRequired || first.includes(name) || (held !== null && ['port', 'tls'].includes(name))
  const place = form.fields.filter(({ name }) => !Object.hasOwn(LIMITS, name)).map((field) => (field.name === 'port' && port !== null ? { ...field, usual: port } : field))
  const limits = form.fields.filter(({ name }) => Object.hasOwn(LIMITS, name))
  const ofWay = [...form.account, ...fieldsOfWay(form, draft.way)]
  const shared: Omit<FieldsProps, 'fields'> = { place: '', draft, change, wrong, words }
  const about = words.way(draft.way).hint
  const madeUp = isTriedWithMadeUp(system, draft.way)
  const wrongWay = wrong.get('way') ?? null
  const nameOf = (way: string): string => {
    const { label } = words.way(way)
    return label ? t(label) : visible(way)
  }
  return (
    <div ref={edit.box} className="max-w-4xl space-y-4">
      <section aria-labelledby={id} className="space-y-4 rounded-lg border bg-paper p-4">
        <div className="space-y-1">
          <CardHead id={id}>{visible(title)}</CardHead>
          {madeUp === 'system' && <p className="text-label text-secondary">{t('database.madeUp')}</p>}
        </div>
        <FormGrid>
          {edit.nameField}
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
          <Limits fields={limits} {...shared} />
        </FormGrid>
        <Fields {...shared} fields={place.filter((field) => !isFirst(field))} more={t(held === null ? 'database.more' : 'connect.more.few')} />
        <Tick field="test" label={t('connect.test')} hint={t('connect.test.hint')} error={wrong.get('test') ?? null} isOn={draft.test} set={(isOn) => edit.setDraft({ ...draft, test: isOn })} />
      </section>
      <section aria-labelledby={`${id}-signs`} className="space-y-4 rounded-lg border bg-paper p-4">
        <h2 id={`${id}-signs`} className="text-title">
          {t('connect.signIn')}
        </h2>
        {ways.length > 1 ? (
          <Segments label={t('connect.signIn')} field="way" options={ways.map((way) => ({ id: way, name: nameOf(way) }))} chosen={draft.way} onChoose={edit.chooseWay} isWrong={wrongWay !== null} describedBy={`${id}-way`} />
        ) : (
          <p data-field="way" className="font-medium">
            {nameOf(draft.way)}
          </p>
        )}
        <div id={`${id}-way`} className="text-label empty:hidden">
          {about && <p className="max-w-prose text-secondary">{t(about)}</p>}
          {madeUp === 'way' && <p className="mt-1 max-w-prose text-secondary">{t('database.madeUp')}</p>}
          {wrongWay !== null && <p className="mt-1 font-medium text-destructive">{wrongWay}</p>}
        </div>
        <Fields key={draft.way} {...shared} fields={ofWay} beside={edit.secret} more={t('connect.more.few')} />
        {edit.aboutSecret(children)}
      </section>
      <TestFrame
        button={
          <Button look={isTested && edit.isChanged ? 'usual' : 'main'} disabled={found === 'asks'} onClick={() => void test()}>
            {t('connect.check.now')}
          </Button>
        }
      >
        <p id={`${id}-test`} className="max-w-prose text-label text-secondary">
          {t(aboutTest(system, !edit.isChanged && held !== null))}
        </p>
        {shown && 'test' in shown ? <TestLines kind="sql" tested={shown.test} timeZone={held?.timeZone} oldUntil={held?.oldUntil} /> : isSaved && held.lastTest && <TestLines kind="sql" tested={held.lastTest} timeZone={held.timeZone} oldUntil={held.oldUntil} />}
        {held && <LastGood {...held} />}
        <Said isResult when={found} className="text-label font-medium empty:hidden">
          {found === 'asks' ? t('database.test.asks', { system: visible(title) }) : isTested ? t(edit.isChanged ? 'database.test.right' : 'database.test.holds') : null}
        </Said>
        <div role="alert" className="empty:hidden">
          {shown && 'test' in shown && !shown.test.ok && <p className="text-label font-medium text-destructive">{t(edit.isChanged ? 'database.test.wrong' : 'database.test.wrong.saved')}</p>}
          {shown && 'error' in shown && (shown.error instanceof Lost ? <Notice kind="bad">{t('connections.test.unsure')}</Notice> : <WhyNot form={form} words={words} way={draft.way} failure={{ error: shown.error, isHeard: true }} isOnlySecret={false} />)}
        </div>
      </TestFrame>
      {(held !== null || isTested) && edit.save}
    </div>
  )
}

/** What was tested: another name for it, or that tests may use it, changes nothing about that. */
const whatOf = ({ settings, secret, named = {} }: ToTry): string => inOrder([settings, secret, named])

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
