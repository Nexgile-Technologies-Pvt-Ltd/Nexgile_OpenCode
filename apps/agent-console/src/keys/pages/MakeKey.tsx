/** An administrator makes an access key for a program: what it is called, what it may do, until when. The page shows the key once. */
import { serverNow } from '@nexgile/ui/server-clock'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useSend } from '../../inbox/use-send.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import type { Answer } from '../../api/client.ts'
import { useAnswer, useConsole, useTexts, type Shown } from '../../state/console.tsx'
import { isHeard } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Choices, Field } from '../../ui/PageField.tsx'
import { Lingers } from '../../ui/Lingers.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { ShownOnce } from '../../ui/ShownOnce.tsx'
import { momentIn } from '../../ui/time.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { Said } from '../../ui/Voice.tsx'
import { ownersText } from '../../memory/owners.ts'
import { useFound } from '../../work/useFound.tsx'
import { daysFor, emptyDraft, fieldsNamed, keyRolesOf, nameOfAgent, newKeyOf, type KeyChoices, type KeyDraft, type KeyField } from '../draft.ts'

interface Made {
  key: string
  name: string
  endsAt: string
}

type KeyList = Shown<Answer<'access_keys.list'>>

/** `onOpen`: somebody begins to make one. */
export function MakeKey({ area, list, onOpen }: { area: AreaOfMe; list: KeyList; onOpen(): void }) {
  const { t } = useTexts()
  const [shows, setShows] = useState<'button' | 'form' | Made>('button')
  /** The program that was added last without a key. */
  const [added, setAdded] = useState<string | null>(null)
  // whoever closes the form or the key goes on where they began
  const wasOpen = useRef(false)
  useEffect(() => {
    if (shows !== 'button') wasOpen.current = true
  }, [shows])
  return (
    <>
      <Lingers isShown={shows === 'button'}>
        <Button
          autoFocus={wasOpen.current}
          className="mb-3"
          onClick={() => {
            setShows('form')
            setAdded(null)
            onOpen()
          }}
        >
          {t('keys.make')}
        </Button>
      </Lingers>
      <Lingers isShown={shows === 'form'}>
        <KeyForm
          area={area}
          list={list}
          close={() => setShows('button')}
          made={setShows}
          added={(name) => {
            setShows('button')
            setAdded(name)
          }}
        />
      </Lingers>
      <Said when={added !== null} isAnswer>
        {added !== null && <Notice kind="good">{t('keys.client.made', { name: visible(added) })}</Notice>}
      </Said>
      <Lingers isShown={typeof shows === 'object'}>{typeof shows === 'object' && <MadeKey made={shows} close={() => setShows('button')} />}</Lingers>
    </>
  )
}

function KeyForm({ area, list, close, made, added }: { area: AreaOfMe; list: KeyList; close(): void; made(key: Made): void; /** It comes with a token, and there is no key to show. */ added(name: string): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const form = useRef<HTMLFormElement>(null)
  const known = useAnswer('access_keys.choices', { params: { area: area.id } })
  const [draft, setDraft] = useState<KeyDraft>(() => emptyDraft(new Date(serverNow())))
  const [missing, setMissing] = useState<readonly KeyField[]>([])
  const { state, send } = useSend(list.refresh)
  /** What was sent last, and the keys that were there. By this the page finds it again when the answer gets lost. */
  const [sent, setSent] = useState<{ name: string; isClient: boolean; before: readonly string[] } | null>(null)
  const focusOn = useFocusAfterDrawing()
  const days = daysFor(new Date(serverNow()))
  const change = (more: Partial<KeyDraft>): void => setDraft((all) => ({ ...all, ...more }))
  useEffect(() => form.current?.querySelector('input')?.focus(), [])

  const lacks = (fields: readonly KeyField[]): void => {
    setMissing(fields)
    if (fields[0]) focusOn(() => form.current?.querySelector<HTMLElement>(`[data-field="${fields[0]}"] :is(input, select, textarea)`))
  }
  // what the Runtime says about a field stands beside it, and everything else below the form
  useEffect(() => {
    if (state.kind === 'error') lacks(fieldsNamed(state.error.fields))
  }, [state])
  const isClient = draft.role === 'caller' && draft.comesWith === 'token' && known.data?.clients === true
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    const wanted = newKeyOf(draft, known.data ?? { workers: [], agents: [], memory: null, clients: false }, new Date(serverNow()))
    if ('missing' in wanted) return lacks(wanted.missing)
    setMissing([])
    if (state.kind !== 'sends') setSent({ name: wanted.body.name, isClient, before: list.data?.keys.map((key) => key.id) ?? [] })
    void send(
      () => client('access_keys.create', { params: { area: area.id }, body: wanted.body }),
      async ({ key, endsAt }) => {
        if (key === null) added(wanted.body.name)
        else made({ key, name: wanted.body.name, endsAt })
        await list.refresh()
      },
    )
  }
  const errorOf = (field: KeyField): string | null => (missing.includes(field) ? t(`keys.missing.${field}`) : null)
  const wasMade = list.data?.keys.some((key) => key.name === sent?.name && !sent.before.includes(key.id)) === true
  // a lost answer took no key with it when there was none: the program is there, and nothing has to be done again
  const isAdded = state.kind === 'unsure' && sent?.isClient === true && wasMade
  useEffect(() => {
    if (isAdded) added(sent!.name)
  }, [isAdded])
  return (
    <form ref={form} onSubmit={submit} noValidate aria-labelledby={`${id}-title`} className="mb-4 space-y-5 rounded-lg border bg-paper px-4 py-4">
      <h3 id={`${id}-title`} className="text-label-lg font-semibold">
        {t('keys.make')}
      </h3>
      <Field field="name" label={t('keys.name')} hint={t('keys.name.more')} error={errorOf('name')}>
        {(shared) => <input {...shared} maxLength={200} autoComplete="off" value={draft.name} onChange={(event) => change({ name: event.target.value })} />}
      </Field>
      <Choices field="role" label={t('keys.role')} error={errorOf('role')}>
        {keyRolesOf(area).map((role) => (
          <label key={role} className="flex min-h-8 items-start gap-2 py-1 text-label pointer-coarse:min-h-11">
            <input type="radio" name={`${id}-role`} className="mt-1 size-4 shrink-0" checked={draft.role === role} onChange={() => change({ role })} />
            <span className="min-w-0">
              <span className="block font-medium">{t(`role.${role}`)}</span>
              <span className="block text-secondary">{t(`keys.role.${role}`)}</span>
            </span>
          </label>
        ))}
      </Choices>
      {(draft.role === 'worker' || draft.role === 'agent' || draft.role === 'caller' || draft.role === 'memory') && (
        <KnownPart known={known}>
          {known.data && draft.role === 'worker' && <ForWorker choices={known.data} draft={draft} change={change} errorOf={errorOf} />}
          {known.data && draft.role === 'agent' && <ForAgent choices={known.data} draft={draft} change={change} errorOf={errorOf} />}
          {known.data?.clients && draft.role === 'caller' && <ForCaller draft={draft} change={change} errorOf={errorOf} />}
          {known.data?.memory && draft.role === 'memory' && <ForMemory owners={known.data.memory.owners} draft={draft} change={change} errorOf={errorOf} />}
        </KnownPart>
      )}
      {draft.role === 'guard' && <ForGuard area={area.id} draft={draft} change={change} errorOf={errorOf} />}
      <Field field="lastDay" label={t('keys.lastDay')} hint={t('keys.lastDay.more')} error={errorOf('lastDay')}>
        {(shared) => <input {...shared} type="date" min={days.least} max={days.most} value={draft.lastDay} onChange={(event) => change({ lastDay: event.target.value })} />}
      </Field>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" look="main" disabled={state.kind === 'sends'}>
          {t(isClient ? 'keys.client.add' : 'keys.make.now')}
        </Button>
        <Button onClick={close}>{t('reason.back')}</Button>
      </div>
      <div role="alert" className="empty:hidden">
        {state.kind === 'unsure' && <Notice kind="bad">{t(!isHeard(list.at, state.since) ? 'keys.make.unsure' : wasMade ? 'keys.make.lost' : 'shell.notDone')}</Notice>}
      </div>
      {state.kind === 'error' && fieldsNamed(state.error.fields).length === 0 && <ErrorNotice error={state.error} />}
    </form>
  )
}

interface PartProps {
  choices: KeyChoices
  draft: KeyDraft
  change(more: Partial<KeyDraft>): void
  errorOf(field: KeyField): string | null
}

/** Which connection, and which functions: each one gets the secrets that the settings give it, so somebody has to name them. */
function ForWorker({ choices: { workers }, draft, change, errorOf }: PartProps) {
  const { t } = useTexts()
  if (workers.length === 0) return <NothingToChoose field="connection" text={t('keys.connection.none')} isWrong={errorOf('connection') !== null} />
  const functions = workers.find(({ connection }) => connection === draft.connection)?.functions ?? []
  return (
    <>
      <Field field="connection" label={t('keys.connection')} hint={t('keys.connection.more')} error={errorOf('connection')}>
        {(shared) => (
          <select {...shared} value={draft.connection} onChange={(event) => change({ connection: event.target.value, functions: [] })}>
            <option value="">{t('inbox.field.choose')}</option>
            {workers.map(({ connection }) => (
              <option key={connection} value={connection}>
                {connection}
              </option>
            ))}
          </select>
        )}
      </Field>
      {draft.connection !== '' && (
        <>
          {functions.length > 0 && (
            <Choices field="functions" label={t('keys.functions')} hint={t('keys.functions.more')} error={errorOf('functions')}>
              {functions.map(({ name, usedBy, secrets }) => (
                <label key={name} className="flex min-h-8 items-start gap-2 py-1 text-label pointer-coarse:min-h-11">
                  <input
                    type="checkbox"
                    className="mt-1 size-4 shrink-0"
                    checked={draft.functions.includes(name)}
                    onChange={(event) => change({ functions: event.target.checked ? [...draft.functions, name] : draft.functions.filter((one) => one !== name) })}
                  />
                  <span className="min-w-0">
                    <span className="block font-medium break-words">{visible(name)}</span>
                    {usedBy.length > 0 && <span className="block break-words text-secondary">{t('keys.function.usedBy', { titles: usedBy.map((one) => t('keys.function.use', { title: visible(one.title), package: one.package })).join(', ') })}</span>}
                    {secrets.length > 0 && <span className="block break-words text-secondary">{t('keys.function.secrets', { secrets: secrets.join(', ') })}</span>}
                  </span>
                </label>
              ))}
            </Choices>
          )}
          <Field field={functions.length > 0 ? 'others' : 'functions'} label={t(functions.length > 0 ? 'keys.functions.others' : 'keys.functions')} hint={t('keys.functions.others.more')} error={functions.length > 0 ? null : errorOf('functions')}>
            {(shared) => <textarea {...shared} rows={3} spellCheck={false} value={draft.others} onChange={(event) => change({ others: event.target.value })} className={`${FIELD} py-1 font-mono`} />}
          </Field>
        </>
      )}
    </>
  )
}

/** Which agent of another kit, and the workflow whose cases it works on. */
function ForAgent({ choices: { agents }, draft, change, errorOf }: PartProps) {
  const { t, language } = useTexts()
  if (agents.length === 0) return <NothingToChoose field="agent" text={t('keys.agent.none')} isWrong={errorOf('agent') !== null} />
  const { workflows, forPerson } = agents.find((one) => nameOfAgent(one) === draft.agent) ?? { workflows: [], forPerson: [] }
  const left = new Intl.ListFormat(language).format(forPerson.map(({ title }) => t('runs.quoted', { text: visible(title) })))
  const choose = (name: string): void => {
    const found = agents.find((one) => nameOfAgent(one) === name)?.workflows ?? []
    change({ agent: name, workflow: found.length === 1 ? found[0]!.id : '' })
  }
  return (
    <>
      <Field field="agent" label={t('keys.agent')} hint={t('keys.agent.more')} error={errorOf('agent')}>
        {(shared) => (
          <select {...shared} value={draft.agent} onChange={(event) => choose(event.target.value)}>
            <option value="">{t('inbox.field.choose')}</option>
            {agents.map((one) => (
              <option key={nameOfAgent(one)} value={nameOfAgent(one)}>
                {t('keys.agent.of', { agent: visible(one.title), package: visible(one.packageTitle) })}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Said className="empty:hidden">
        {left !== '' && (
          <Notice>
            <p className="break-words">{t('keys.agent.forPerson', { titles: left })}</p>
          </Notice>
        )}
      </Said>
      {workflows.length > 0 && (
        <Field field="workflow" label={t('keys.workflow')} hint={t('keys.workflow.more')} error={errorOf('workflow')}>
          {(shared) => (
            <select {...shared} value={draft.workflow} onChange={(event) => change({ workflow: event.target.value })}>
              <option value="">{t('inbox.field.choose')}</option>
              {workflows.map(({ id, title }) => (
                <option key={id} value={id}>
                  {visible(title)}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
    </>
  )
}

/** With which policies a program with a model of its own asks, and how often. */
function ForGuard({ area, draft: { guard }, change, errorOf }: Omit<PartProps, 'choices'> & { area: string }) {
  const { t } = useTexts()
  const id = useId()
  const known = useAnswer('guard.policies', { params: { area } })
  const { policies, perMinute } = guard
  const { found, field } = useFound(known.data?.policies ?? [], { textsOf: ({ name, title }) => [name, title] })
  return (
    <>
      <Choices field="policies" label={t('keys.guard')} hint={t('keys.guard.more')} error={errorOf('policies')}>
        {([null, []] as const).map((way) => (
          <label key={String(way === null)} className="flex min-h-8 items-start gap-2 py-1 text-label pointer-coarse:min-h-11">
            <input type="radio" name={`${id}-policies`} className="mt-1 size-4 shrink-0" checked={(policies === null) === (way === null)} onChange={() => change({ guard: { ...guard, policies: way } })} />
            <span className="min-w-0 font-medium">{t(way === null ? 'keys.guard.all' : 'keys.guard.some')}</span>
          </label>
        ))}
        {policies !== null && (
          <KnownPart known={known} isSecond>
            {known.data?.policies.length === 0 && <p className="ps-6 text-label text-secondary">{t('keys.guard.none')}</p>}
            {field && <div className="mb-1 ps-6">{field}</div>}
            {known.data !== undefined && known.data.policies.length > 0 && found.length === 0 && <p className="ps-6 text-label">{t('shell.list.found', { count: 0 })}</p>}
            <div className="max-h-72 overflow-y-auto ps-6">
              {found.map(({ name, title }) => (
                <label key={name} className="flex min-h-8 items-start gap-2 py-1 text-label pointer-coarse:min-h-11">
                  <input
                    type="checkbox"
                    className="mt-1 size-4 shrink-0"
                    checked={policies.includes(name)}
                    onChange={(event) => change({ guard: { ...guard, policies: event.target.checked ? [...policies, name] : policies.filter((one) => one !== name) } })}
                  />
                  <span className="min-w-0 wrap-anywhere">
                    <span className="font-medium">{name}</span> {title !== null && <span className="text-secondary">{visible(title)}</span>}
                  </span>
                </label>
              ))}
            </div>
          </KnownPart>
        )}
      </Choices>
      <Field field="perMinute" label={t('keys.guard.perMinute')} hint={t('keys.guard.perMinute.more')} error={errorOf('perMinute')}>
        {(shared) => <input {...shared} inputMode="numeric" maxLength={6} autoComplete="off" value={perMinute} onChange={(event) => change({ guard: { ...guard, perMinute: event.target.value } })} />}
      </Field>
    </>
  )
}

/** Whether a program that asks our agents gets a key, or comes with a token of the sign-in service that the company has. */
function ForCaller({ draft, change, errorOf }: Omit<PartProps, 'choices'>) {
  const { t } = useTexts()
  const id = useId()
  return (
    <>
      <Choices field="comesWith" label={t('keys.comesWith')} error={null}>
        {(['key', 'token'] as const).map((way) => (
          <label key={way} className="flex min-h-8 items-start gap-2 py-1 text-label pointer-coarse:min-h-11">
            <input type="radio" name={`${id}-way`} className="mt-1 size-4 shrink-0" checked={draft.comesWith === way} onChange={() => change({ comesWith: way })} />
            <span className="min-w-0">
              <span className="block font-medium">{t(`keys.comesWith.${way}`)}</span>
              <span className="block text-secondary">{t(`keys.comesWith.${way}.more`)}</span>
            </span>
          </label>
        ))}
      </Choices>
      {draft.comesWith === 'token' && (
        <Field field="clientId" label={t('keys.clientId')} hint={t('keys.clientId.more')} error={errorOf('clientId')}>
          {(shared) => <input {...shared} maxLength={300} autoComplete="off" spellCheck={false} value={draft.clientId} onChange={(event) => change({ clientId: event.target.value })} />}
        </Field>
      )}
    </>
  )
}

/** About whom a program writes what agents remember, and about whom it reads it. */
function ForMemory({ owners, draft: { memory }, change, errorOf }: Omit<PartProps, 'choices'> & { owners: NonNullable<KeyChoices['memory']>['owners'] }) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const tick = (does: 'read' | 'write', name: string, isOn: boolean): void => change({ memory: { ...memory, [does]: isOn ? [...memory[does], name] : memory[does].filter((one) => one !== name) } })
  return (
    <Choices field="memory" label={t('keys.memory')} hint={t('keys.memory.more')} error={errorOf('memory')}>
      <ul className="divide-y divide-subtle rounded-md border">
        {owners.map(({ name, isPeople }) => (
          <li key={name} className="flex flex-wrap items-center gap-x-6 gap-y-1 px-3 py-1.5">
            <span className="min-w-0 flex-1 basis-48">
              <span className="block text-label font-medium wrap-anywhere">{ownersText(texts, name)}</span>
              {isPeople && (
                <span id={`${id}-${name}`} className="block text-label text-secondary">
                  {t('keys.memory.people')}
                </span>
              )}
            </span>
            {(['write', 'read'] as const).map((does) => (
              <label key={does} className="flex min-h-8 items-center gap-2 text-label pointer-coarse:min-h-11">
                <input
                  type="checkbox"
                  className="size-4 shrink-0"
                  aria-label={t('keys.memory.of', { name: ownersText(texts, name), does: t(`keys.memory.${does}`) })}
                  aria-describedby={isPeople ? `${id}-${name}` : undefined}
                  checked={memory[does].includes(name)}
                  onChange={(event) => tick(does, name, event.target.checked)}
                />
                {t(`keys.memory.${does}`)}
              </label>
            ))}
          </li>
        ))}
      </ul>
    </Choices>
  )
}

/** The key itself. It is nowhere else, so it stays until the administrator says that they have it. */
function MadeKey({ made: { key, name, endsAt }, close }: { made: Made; close(): void }) {
  const { t, language } = useTexts()
  return (
    <ShownOnce title={t('keys.made', { name: visible(name) })} once={t('keys.once')} value={key} copy={t('keys.copy')} kept={t('keys.kept')} close={close}>
      <p className="text-label">{t('access.key.until', { at: momentIn(language, Date.parse(endsAt)) })}</p>
    </ShownOnce>
  )
}

/** Without something to choose, no key can be made. The text says why, and more loudly after somebody tried. */
const NothingToChoose = ({ field, text, isWrong }: { field: KeyField; text: string; isWrong: boolean }) => (
  <div data-field={field}>
    <Said when={isWrong} isAnswer>
      <Notice kind={isWrong ? 'bad' : 'info'}>{text}</Notice>
    </Said>
  </div>
)
