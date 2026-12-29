/**
 * The form for an account with which knowledge bases read a document system, a new one or one that a page has saved: what is done over there first, which sites or
 * which address, and how the Runtime signs in. It is saved first and tested on its page, where the test says in one go what can be read and what is missing so that
 * the rights of the documents are known (KBS-8, #2001).
 */
import { type ReactNode, useId, useMemo, useState } from 'react'
import { fieldsOfWay, type Form, waysOf } from '../../http-services/form.ts'
import { Fields, type FieldsProps } from '../../http-services/pages/Fields.tsx'
import { type EditProps, useEdit } from '../../http-services/pages/use-edit.tsx'
import { nameOfWay } from '../../http-services/pages/SignIn.tsx'
import { hintIn } from '../../http-services/words.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { Segments } from '../../ui/Segments.tsx'
import { formOfDocuments, hasMoreSites, stepsOf, wordsOfDocuments } from '../document-systems.ts'
import { freeName } from '../names.ts'
import { CardHead } from './Frame.tsx'

export interface DocumentSystemFormProps extends EditProps {
  form: Form & { system: NonNullable<Form['system']> }
  /** Below the secret, such as until when its certificate holds. */
  children?: ReactNode
}

export function DocumentSystemForm({ children, ...props }: DocumentSystemFormProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const { held, taken = [], start } = props
  const { id: system, title } = props.form.system
  const form = useMemo(() => formOfDocuments(props.form), [props.form])
  const [words] = useState(() => wordsOfDocuments(system))
  const edit = useEdit({ ...props, form }, {
    kind: `document_system ${system}`,
    save: (params, body) => client('connections.save', { params, body: { kind: 'document_system', ...body } }),
    create: 'connect.create',
    proposed: start?.name ?? freeName(system.replaceAll('_', '-'), taken),
    words,
    nameHint: 'connect.documents.name.hint',
    looser: (before, now) => (hasMoreSites(before.values.sites, now.values.sites) ? 'connect.documents.moreSites' : null),
  })
  const { draft, change, wrong } = edit
  const ways = waysOf(form)
  const shared: Omit<FieldsProps, 'fields'> = { place: '', draft, change, wrong, words }
  const wrongWay = wrong.get('way') ?? null
  const about = hintIn(t, words.way(draft.way))
  const steps = stepsOf(system, draft.way)
  const signIn = (
    <section aria-labelledby={`${id}-signs`} className="space-y-4 rounded-lg border bg-paper p-4">
      <h2 id={`${id}-signs`} className="text-title">
        {t('connect.signIn')}
      </h2>
      {ways.length > 1 ? (
        <Segments label={t('connect.signIn')} field="way" options={ways.map((way) => ({ id: way, name: nameOfWay(t, way, words) }))} chosen={draft.way} onChoose={edit.chooseWay} isWrong={wrongWay !== null} describedBy={`${id}-way`} />
      ) : (
        <p data-field="way" className="font-medium">
          {nameOfWay(t, draft.way, words)}
        </p>
      )}
      <div id={`${id}-way`} className="text-label empty:hidden">
        {about && <p className="max-w-prose text-secondary">{about}</p>}
        {wrongWay !== null && <p className="mt-1 font-medium text-destructive">{wrongWay}</p>}
      </div>
      <Fields key={draft.way} {...shared} fields={fieldsOfWay(form, draft.way)} beside={edit.secret} />
      {edit.aboutSecret(children)}
    </section>
  )
  return (
    <div ref={edit.box} className="max-w-4xl space-y-4">
      {held === null && <First system={visible(title)} steps={steps} />}
      <section aria-labelledby={id} className="space-y-4 rounded-lg border bg-paper p-4">
        <CardHead id={id}>{visible(title)}</CardHead>
        {edit.nameField}
        {form.fields.length > 0 && <Fields {...shared} fields={form.fields} />}
        {held !== null && form.fields.length === 0 && <p className="text-label text-secondary">{t('connect.documents.nothingElse')}</p>}
      </section>
      {signIn}
      {edit.save}
      {held !== null && (
        <details className="rounded-lg border bg-paper px-4 py-2">
          <summary className="flex min-h-9 items-center text-label font-medium underline underline-offset-2 pointer-coarse:min-h-11">{t('connect.documents.first', { system: visible(title) })}</summary>
          <Steps steps={steps} />
        </details>
      )}
      <p className="text-label text-secondary">{t('connections.tried.made_up_service')}. {t('connections.tried.made_up_service.more')}</p>
    </div>
  )
}

/** Before there is an account, somebody makes one in the system, and gives it the rights to read. */
function First({ system, steps }: { system: string; steps: ReturnType<typeof stepsOf> }) {
  const { t } = useTexts()
  const id = useId()
  if (steps.length === 0) return null
  return (
    <section aria-labelledby={id} className="rounded-lg border bg-paper p-4">
      <h2 id={id} className="text-title">
        {t('connect.documents.first', { system })}
      </h2>
      <Steps steps={steps} />
    </section>
  )
}

function Steps({ steps }: { steps: ReturnType<typeof stepsOf> }) {
  const { t } = useTexts()
  return (
    <ol className="mt-2 max-w-prose list-decimal space-y-1.5 ps-5 pb-2 text-label wrap-anywhere">
      {steps.map((step) => (
        <li key={step}>{t(step)}</li>
      ))}
    </ol>
  )
}
