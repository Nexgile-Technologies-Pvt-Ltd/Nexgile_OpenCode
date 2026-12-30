/**
 * The form for one connection, a new one or one that a page has saved: where it is, and how the Runtime signs in. The Runtime describes the fields, so this
 * is the form for a service over HTTP and for every other kind that needs nothing of its own.
 */
import { type ReactNode, useId } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import { CardHead } from '../../connections/pages/Frame.tsx'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Tick } from '../../ui/Tick.tsx'
import { type Draft, fieldsOfPlace, type Kind } from '../form.ts'
import { type FormWords, wordsOfKind } from '../words.ts'
import { Fields, FormGrid } from './Fields.tsx'
import { SignIn } from './SignIn.tsx'
import { type EditProps, useEdit } from './use-edit.tsx'

/** An agent of another platform has a form of its own, and its own route. */
type SavedKind = Exclude<Kind, 'a2a'>

export interface ConnectionFormProps extends EditProps {
  kind?: Kind
  words?: FormWords
  /** Beside the kind, what has a draft of its own, such as the system of a ready connection. */
  of?: string
  /** On the button for a new one. */
  create?: TextKey
  /** The name of a new one, until somebody types another. */
  proposed?: string
  /** Below the secret, such as until when its certificate holds. */
  children?: ReactNode
  /** What else is missing before it can be saved, by its place on the page. */
  lacks?(draft: Draft): ReadonlyMap<string, ReactNode>
  /** Why another administrator has to agree, although it leads to the same place. */
  looser?: (before: Draft, now: Draft) => TextKey | null
  /** What somebody has to do over there before they can sign in like this. */
  before?(draft: Draft): ReactNode
  /** Cards for what is none of the fields. */
  more?(draft: Draft, set: (next: Draft) => void): ReactNode
}

/** A sign-in inside of a message is in no request of a test, so nobody is asked what that one reads. What somebody has written there stays on the page. */
const hasNoUse = (field: string, { way, values }: Draft): boolean => field === 'test_path' && way === 'soap_header' && values.test_path === undefined

export function ConnectionForm({ kind = 'http', words = wordsOfKind(kind), of = '', create = 'connect.create', proposed, children, lacks, looser, before, more, ...props }: ConnectionFormProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const { form } = props
  const edit = useEdit(props, {
    kind: `${kind}${of && ` ${of}`}`,
    save: (params, body) => client('connections.save', { params, body: { kind: kind as SavedKind, ...body } }),
    create,
    words,
    ...(proposed !== undefined && { proposed }),
    ...(lacks && { lacks }),
    ...(looser && { looser }),
    isEachByItself: kind === 'worker' || kind === 'web',
    // the search does nothing without its key
    isNeeded: (part) => kind === 'web' && part === 'key',
  })
  const { draft, change, wrong, setDraft, heal } = edit
  const secrets = edit.aboutSecret(children)
  return (
    <div ref={edit.box} className="max-w-4xl space-y-4">
      <section aria-labelledby={`${id}-where`} className="space-y-4 rounded-lg border bg-paper p-4">
        <CardHead id={`${id}-where`}>{t('connect.where')}</CardHead>
        {edit.nameField}
        <Fields fields={fieldsOfPlace(form).filter(({ name }) => !hasNoUse(name, draft))} place="" draft={draft} change={change} wrong={wrong} words={words} {...(kind !== 'http' && { more: t('connect.more.few') })} />
        <Tick field="test" label={t('connect.test')} hint={t('connect.test.hint')} error={wrong.get('test') ?? null} isOn={draft.test} set={(test) => (heal('test'), setDraft({ ...draft, test }))} />
      </section>
      {form.signIn.length > 0 ? (
        <SignIn form={form} draft={draft} change={change} chooseWay={edit.chooseWay} wrong={wrong} words={words} secret={edit.secret} certificate={edit.certificate} before={before?.(draft)}>
          {secrets}
        </SignIn>
      ) : (
        edit.secret && (
          <section aria-labelledby={`${id}-secret`} className="space-y-4 rounded-lg border bg-paper p-4">
            <h2 id={`${id}-secret`} className="text-title">
              {t('connect.secret')}
            </h2>
            <FormGrid>{edit.secret}</FormGrid>
            {secrets}
          </section>
        )
      )}
      {more?.(draft, setDraft)}
      {edit.save}
    </div>
  )
}
