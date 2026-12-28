/** The form for a connection over HTTP, a new one or one that a page has saved. */
import { type ReactNode, useId } from 'react'
import { CardHead } from '../../connections/pages/Frame.tsx'
import { useConsole, useTexts } from '../../state/console.tsx'
import { fieldsOfPlace } from '../form.ts'
import { Fields, Tick } from './Fields.tsx'
import { SignIn } from './SignIn.tsx'
import { type EditProps, useEdit } from './use-edit.tsx'

export interface ConnectionFormProps extends EditProps {
  /** Below the secret, such as until when its certificate holds. */
  children?: ReactNode
}

export function ConnectionForm({ children, ...props }: ConnectionFormProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const { form } = props
  const edit = useEdit(props, {
    kind: 'http',
    save: (params, body) => client('connections.save', { params, body: { kind: 'http', ...body } }),
    create: 'connect.create',
  })
  const { draft, change, wrong } = edit
  return (
    <div ref={edit.box} className="max-w-4xl space-y-4">
      <section aria-labelledby={`${id}-where`} className="space-y-4 rounded-lg border bg-paper p-4">
        <CardHead id={`${id}-where`}>{t('connect.where')}</CardHead>
        {edit.nameField}
        <Fields fields={fieldsOfPlace(form)} place="" draft={draft} change={change} wrong={wrong} />
        <Tick field="test" label={t('connect.test')} hint={t('connect.test.hint')} error={wrong.get('test') ?? null} isOn={draft.test} set={(test) => edit.setDraft({ ...draft, test })} />
      </section>
      <SignIn form={form} draft={draft} change={change} chooseWay={edit.chooseWay} wrong={wrong} secret={edit.secret} certificate={edit.certificate}>
        {edit.aboutSecret(children)}
      </SignIn>
      {edit.save}
    </div>
  )
}
