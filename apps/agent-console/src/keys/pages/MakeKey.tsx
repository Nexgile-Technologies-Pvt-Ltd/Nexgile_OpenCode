/** An administrator makes an access key for a program: what it is called, what it may do, until when. The page shows the key once. */
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useSend } from '../../inbox/use-send.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { momentIn } from '../../ui/time.ts'
import { daysFor, emptyDraft, fieldsNamed, KEY_ROLES, nameOfAgent, newKeyOf, type KeyChoices, type KeyDraft, type KeyField } from '../draft.ts'

interface Made {
  key: string
  name: string
  endsAt: string
}

export function MakeKey({ area, refresh }: { area: string; refresh(): Promise<void> }) {
  const { t } = useTexts()
  const [shows, setShows] = useState<'button' | 'form' | Made>('button')
  // whoever closes the form or the key goes on where they began
  const wasOpen = useRef(false)
  useEffect(() => {
    if (shows !== 'button') wasOpen.current = true
  }, [shows])
  if (shows === 'button') {
    return (
      <Button autoFocus={wasOpen.current} className="mb-3" onClick={() => setShows('form')}>
        {t('keys.make')}
      </Button>
    )
  }
  if (shows === 'form') return <KeyForm area={area} refresh={refresh} close={() => setShows('button')} made={setShows} />
  return <MadeKey made={shows} close={() => setShows('button')} />
}

function KeyForm({ area, refresh, close, made }: { area: string; refresh(): Promise<void>; close(): void; made(key: Made): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const form = useRef<HTMLFormElement>(null)
  const known = useAnswer('access_keys.choices', { params: { area } })
  const [draft, setDraft] = useState<KeyDraft>(() => emptyDraft(new Date()))
  const [missing, setMissing] = useState<readonly KeyField[]>([])
  const { state, send } = useSend(refresh)
  const days = daysFor(new Date())
  const change = (more: Partial<KeyDraft>): void => setDraft((all) => ({ ...all, ...more }))
  useEffect(() => form.current?.querySelector('input')?.focus(), [])

  const lacks = (fields: readonly KeyField[]): void => {
    setMissing(fields)
    // the fields are drawn with their errors first
    if (fields[0]) setTimeout(() => form.current?.querySelector<HTMLElement>(`[data-field="${fields[0]}"] :is(input, select, textarea)`)?.focus(), 0)
  }
  // what the Runtime says about a field stands beside it, and everything else below the form
  useEffect(() => {
    if (state.kind === 'error') lacks(fieldsNamed(state.error.fields))
  }, [state])
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    const wanted = newKeyOf(draft, known.data ?? { workers: [], agents: [] }, new Date())
    if ('missing' in wanted) return lacks(wanted.missing)
    setMissing([])
    void send(
      () => client('access_keys.create', { params: { area }, body: wanted.body }),
      async ({ key, endsAt }) => {
        made({ key, name: wanted.body.name, endsAt })
        await refresh()
      },
    )
  }
  const errorOf = (field: KeyField): string | null => (missing.includes(field) ? t(`keys.missing.${field}`) : null)
  return (
    <form ref={form} onSubmit={submit} noValidate aria-labelledby={`${id}-title`} className="mb-4 space-y-5 rounded-lg border bg-paper px-4 py-4">
      <h3 id={`${id}-title`} className="text-label-lg font-semibold">
        {t('keys.make')}
      </h3>
      <Field field="name" label={t('keys.name')} hint={t('keys.name.more')} error={errorOf('name')}>
        {(shared) => <input {...shared} maxLength={200} autoComplete="off" value={draft.name} onChange={(event) => change({ name: event.target.value })} />}
      </Field>
      <Choices field="role" label={t('keys.role')} error={errorOf('role')}>
        {KEY_ROLES.map((role) => (
          <label key={role} className="flex min-h-8 items-start gap-2 py-1 text-label pointer-coarse:min-h-11">
            <input type="radio" name={`${id}-role`} className="mt-1 size-4 shrink-0" checked={draft.role === role} onChange={() => change({ role })} />
            <span className="min-w-0">
              <span className="block font-medium">{t(`role.${role}`)}</span>
              <span className="block text-secondary">{t(`keys.role.${role}`)}</span>
            </span>
          </label>
        ))}
      </Choices>
      {(draft.role === 'worker' || draft.role === 'agent') && (
        <KnownPart known={known}>
          {known.data && draft.role === 'worker' && <ForWorker choices={known.data} draft={draft} change={change} errorOf={errorOf} />}
          {known.data && draft.role === 'agent' && <ForAgent choices={known.data} draft={draft} change={change} errorOf={errorOf} />}
        </KnownPart>
      )}
      <Field field="lastDay" label={t('keys.lastDay')} hint={t('keys.lastDay.more')} error={errorOf('lastDay')}>
        {(shared) => <input {...shared} type="date" min={days.least} max={days.most} value={draft.lastDay} onChange={(event) => change({ lastDay: event.target.value })} />}
      </Field>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" look="main" disabled={state.kind === 'sends'}>
          {t('keys.make.now')}
        </Button>
        <Button onClick={close}>{t('reason.back')}</Button>
      </div>
      <div role="alert" className="empty:hidden">
        {state.kind === 'unsure' && <Notice kind="bad">{t('keys.make.unsure')}</Notice>}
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
  const { t } = useTexts()
  if (agents.length === 0) return <NothingToChoose field="agent" text={t('keys.agent.none')} isWrong={errorOf('agent') !== null} />
  const workflows = agents.find((one) => nameOfAgent(one) === draft.agent)?.workflows ?? []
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

/** The key itself. It is nowhere else, so it stays until the administrator says that they have it. */
function MadeKey({ made: { key, name, endsAt }, close }: { made: Made; close(): void }) {
  const { t, language } = useTexts()
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const text = useRef<HTMLElement>(null)
  const [copied, setCopied] = useState<'no' | 'yes' | 'failed'>('no')
  useEffect(() => heading.current?.focus(), [])
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(key)
      setCopied('yes')
    } catch {
      // the browser does not let the page do it: the key is marked, and the person copies it
      if (text.current) globalThis.getSelection()?.selectAllChildren(text.current)
      setCopied('failed')
    }
  }
  return (
    <section aria-labelledby={`${id}-title`} className="mb-4 space-y-3 rounded-lg border-2 border-success/40 bg-success-tint px-4 py-4">
      <h3 ref={heading} tabIndex={-1} id={`${id}-title`} className="text-label-lg font-semibold break-words">
        {t('keys.made', { name: visible(name) })}
      </h3>
      <p className="text-label font-medium">{t('keys.once')}</p>
      <code ref={text} className="block rounded-md border bg-paper px-3 py-2 font-mono text-mono-ui break-all select-all">
        {key}
      </code>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => void copy()}>{t('keys.copy')}</Button>
        <span role="status" className="text-label">
          {copied !== 'no' && t(copied === 'yes' ? 'keys.copied' : 'keys.copied.not')}
        </span>
      </div>
      <p className="text-label">{t('access.key.until', { at: momentIn(language, Date.parse(endsAt)) })}</p>
      <Button look="main" onClick={close}>
        {t('keys.kept')}
      </Button>
    </section>
  )
}

interface FieldProps {
  field: KeyField | 'others'
  label: string
  hint?: string
  error: string | null
}
interface SharedOfField {
  id: string
  'aria-describedby': string | undefined
  'aria-invalid': boolean
  className: string
}

function Field({ field, label, hint, error, children }: FieldProps & { children(shared: SharedOfField): ReactNode }) {
  const id = useId()
  return (
    <div data-field={field}>
      <label htmlFor={id} className="mb-1 block text-label font-medium">
        {label}
      </label>
      <Hint id={id} text={hint} />
      {children({ id, 'aria-describedby': saidOf(id, hint, error), 'aria-invalid': error !== null, className: FIELD })}
      <Wrong id={id} text={error} />
    </div>
  )
}

function Choices({ field, label, hint, error, children }: FieldProps & { children: ReactNode }) {
  const id = useId()
  return (
    <fieldset data-field={field} aria-describedby={saidOf(id, hint, error)} aria-invalid={error !== null}>
      <legend className="mb-1 text-label font-medium">{label}</legend>
      <Hint id={id} text={hint} />
      {children}
      <Wrong id={id} text={error} />
    </fieldset>
  )
}

/** Without something to choose, no key can be made. The text says why, and more loudly after somebody tried. */
const NothingToChoose = ({ field, text, isWrong }: { field: KeyField; text: string; isWrong: boolean }) => (
  <div data-field={field} role="status">
    <Notice kind={isWrong ? 'bad' : 'info'}>{text}</Notice>
  </div>
)

const saidOf = (id: string, hint: string | undefined, error: string | null): string | undefined => [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined
const Hint = ({ id, text }: { id: string; text: string | undefined }) =>
  text ? (
    <p id={`${id}-hint`} className="mb-1 text-label text-secondary">
      {text}
    </p>
  ) : null
const Wrong = ({ id, text }: { id: string; text: string | null }) =>
  text ? (
    <p id={`${id}-error`} className="mt-1 text-label font-medium text-destructive">
      {text}
    </p>
  ) : null
