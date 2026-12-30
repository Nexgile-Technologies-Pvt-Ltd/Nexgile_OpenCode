/**
 * "Try it" on the page of a system: the chosen action with values that a person writes, sent once with a connection that is there for tests, and what
 * came back of each try. The Runtime tries it as it tries a draft, so the limits of the connection hold, and what asks a person first asks here.
 */
import { asksFirstOf } from '@nexgile/agent-connectors/calls'
import type { ActionDescription, AppDescription } from '@nexgile/agent-connectors/schema'
import type { ShownExample, ShownExamples } from '@nexgile/agent-connectors/late'
import { type FormEvent, type RefObject, useId, useMemo, useRef, useState } from 'react'
import { namesOfRequests } from '../../api/names-of-requests.ts'
import { ApiError } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { useSend } from '../../inbox/use-send.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { draftOf, type Draft, inputOf, placeFor, placesOf, takesFiles } from '../../starts/input.ts'
import { InputFields } from '../../starts/pages/InputFields.tsx'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { fieldProblem } from '../../ui/FormField.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { Own } from '../pages/AccountState.tsx'
import type { Connected } from '../state.ts'
import { type Tried, WhatCameBack } from './WhatCameBack.tsx'
import { besideOf, numberOf, withFiles } from './words.ts'

export interface TryItProps {
  area: AreaOfMe
  app: AppDescription
  connection: Connected
  /** The action that is looked at. Null: a start is, and nobody tries one here. */
  action: { id: string; one: ActionDescription } | null
  /** The form begins with the first example of the action. */
  examples: ShownExamples | null
  heading: RefObject<HTMLHeadingElement>
  refresh(): Promise<void>
  timeZone: string | undefined
}

export function TryIt({ area, app, connection, action, examples, heading, refresh, timeZone }: TryItProps) {
  // what came back stays while somebody looks at another action
  const [all, setAll] = useState<readonly Tried[]>([])
  return (
    <>
      {action && (
        <Form
          key={`${connection.name}/${action.id}`} area={area.id} app={app} connection={connection} {...action} example={examples?.actions[action.id]} heading={heading} refresh={refresh} timeZone={timeZone}
          onTried={(one) => setAll((before) => [{ ...one, before: before.find((other) => other.action === one.action)?.input ?? null }, ...before])}
        />
      )}
      {(action !== null || all.length > 0) && <WhatCameBack area={area} app={app} all={all} timeZone={timeZone} />}
    </>
  )
}

const REFUSED: Readonly<Record<string, TextKey>> = {
  area_not_for_tests: 'connections.try.refused.area',
  connection_not_for_tests: 'connections.try.refused.connection',
  own_account_missing: 'connections.try.refused.own',
  no_files: 'connections.try.refused.files',
}

/** The first wrong field, or the first one in a list or a group that is wrong as a whole. */
const WRONG = '[aria-invalid="true"]:is(input, select, textarea), [aria-invalid="true"] :is(input, select, textarea, button)'

type FormProps = Omit<TryItProps, 'area' | 'action' | 'examples'> & NonNullable<TryItProps['action']> & { area: string; example: ShownExample | undefined; onTried(one: Omit<Tried, 'before'>): void }

function Form({ area, app, connection: { name: connection, ready }, id, one, example, heading, refresh, timeZone, onTried }: FormProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { client, voice } = useConsole()
  const { state, send } = useSend(refresh)
  const [titleId, saysId] = [useId(), useId()]
  const form = useRef<HTMLFormElement>(null)
  const schema = one.input
  const [draft, setDraft] = useState<Draft>(() => (example && draftOf(schema, example.input)) ?? {})
  const [problems, setProblems] = useState<ReadonlyMap<string, string>>(new Map())
  const beside = useMemo(() => new Set(besideOf(schema, example?.input)), [schema, example])
  const [isWhole, setWhole] = useState(beside.size === Object.keys(schema.properties).length)
  const shown = isWhole ? schema : { ...schema, properties: Object.fromEntries(Object.entries(schema.properties).filter(([name]) => !beside.has(name))) }
  const nameOf = useMemo(namesOfRequests, [])
  /** The same values once more are another try, but only after the first one has begun. */
  const [round, setRound] = useState(0)
  const focusOn = useFocusAfterDrawing()
  const isOff = state.kind === 'sends'
  const refusal = state.kind === 'error' ? state.error : null
  const refused = refusal?.reason ? REFUSED[refusal.reason] : undefined

  const show = (found: ReadonlyMap<string, string>): void => {
    setProblems(found)
    if ([...found.keys()].some((place) => beside.has(place.split('.')[0]!))) setWhole(true)
    if (found.size > 0) focusOn(() => form.current?.querySelector<HTMLElement>(WRONG))
  }
  const problemsIn = (fields: ApiError['fields']): Map<string, string> => {
    const places = placesOf(schema, draft)
    const found = new Map<string, string>()
    for (const { field, code = 'not_possible', message } of fields) {
      const place = placeFor(places, { field: field.replace(/^input\./, ''), code })
      if (place !== null && !found.has(place)) found.set(place, code === 'missing' ? t('starts.field.missing') : fieldProblem(texts, code, places.get(place), message))
    }
    return found
  }
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    const { input: written, unclear } = inputOf(schema, draft)
    if (unclear.length > 0) return show(new Map(unclear.map((place) => [place, t('inbox.field.unclear')])))
    const { input, files } = withFiles(schema, written, t('connections.try.file.text'))
    const body = { action: id, input, ...(files.length > 0 && { files }) }
    void send(
      async () => {
        show(new Map())
        try {
          return await client('connections.tries.start', { params: { area, connection }, body: { id: numberOf(nameOf({ ...body, round })), ...body } })
        } catch (error) {
          if (error instanceof ApiError) show(problemsIn(error.fields))
          throw error
        }
      },
      ({ id: number }) => {
        setRound(round + 1)
        voice.say(t('connections.try.began', { action: one.title[language] }))
        onTried({ id: number, action: id, title: one.title, schema, output: one.output, connection, input: written, asksFirst: asksFirstOf(one, written) })
      },
    )
  }
  return (
    <section aria-labelledby={titleId} className="space-y-4 rounded-lg border bg-paper px-4 py-4 text-label" data-try={id}>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <h2 ref={heading} id={titleId} tabIndex={-1} className="min-w-0 text-title break-words">
          {t('connections.try.title', { action: one.title[language] })}
        </h2>
        <Pill>{t(ready.isMadeUp ? 'connections.try.madeUp' : 'connections.try.forTests')}</Pill>
      </div>
      <form ref={form} onSubmit={submit} noValidate className="space-y-4">
        {Object.keys(schema.properties).length === 0 && <p>{t('connections.actions.needs.nothing')}</p>}
        <InputFields
          schema={shown} draft={draft} onWrite={setDraft} problems={problems} isOff={isOff} desk={null}
          forget={(place) => setProblems((all) => new Map([...all].filter(([key]) => !key.startsWith(`${place}.`))))}
        />
        {beside.size > 0 && beside.size < Object.keys(schema.properties).length && (
          <Button type="button" aria-expanded={isWhole} onClick={() => setWhole(!isWhole)}>
            {t('connections.try.beside', { count: beside.size })}
          </Button>
        )}
        {takesFiles(shown) && <p className="text-secondary">{t('connections.try.file')}</p>}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button type="submit" look="main" disabled={isOff} aria-describedby={saysId}>
            {t('connections.try.go')}
          </Button>
          <p id={saysId} className="min-w-0 flex-1 basis-40 text-secondary">
            {t(one.changes ? 'connections.try.changes' : 'connections.try.reads', { system: app.name })}
          </p>
        </div>
        <div role="alert" className="empty:hidden">
          {state.kind === 'unsure' && <Notice kind="bad">{t('connections.try.unsure')}</Notice>}
          {refused && <Notice kind="bad">{t(refused, { connection })}</Notice>}
          {refusal?.reason === 'input_refused' && <Notice kind="bad">{problems.size > 0 ? t('connections.try.refused.fields') : <span className="break-words">{visible(refusal.message)}</span>}</Notice>}
        </div>
        {refusal && !refused && refusal.reason !== 'input_refused' && <ErrorNotice error={refusal} />}
      </form>
      {refusal?.reason === 'own_account_missing' && <Own area={area} system={app.name} connection={connection} refreshList={refresh} timeZone={timeZone} />}
    </section>
  )
}
