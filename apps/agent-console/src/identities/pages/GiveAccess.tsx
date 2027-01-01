/** An administrator says who answers for an agent or a workflow, until when, and which systems it may use. It holds from its next call on. */
import { serverNow } from '@nexgile/ui/server-clock'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { isBlocked, useSend } from '../../inbox/use-send.ts'
import { daysFor } from '../../keys/draft.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import type { Answer } from '../../api/client.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Choices, Field } from '../../ui/PageField.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { accessFieldsNamed, bodyOf, draftOf, isAsSent, type AccessDraft, type AccessField, type Entry, type NewIdentity } from '../draft.ts'

interface GiveAccessProps {
  area: string
  entry: Entry
  /** The person who looks at the page. */
  me: string
  /** When `entry` came. */
  at: number | null
  refresh(): Promise<void>
  /** `isNew`: what stands in the list now came from this form. */
  close(isNew: boolean): void
}

export function GiveAccess(props: GiveAccessProps) {
  const connections = useAnswer('connections.list', { params: { area: props.area } })
  // the form begins with what the area has, so it waits for that
  return <KnownPart known={connections}>{connections.data && <AccessForm {...props} known={connections.data.connections.map(({ name }) => name).sort()} />}</KnownPart>
}

function AccessForm({ area, entry, me, at, refresh, close, known }: GiveAccessProps & { known: readonly string[] }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const { kind, package: name, id, identity } = entry
  const form = useRef<HTMLFormElement>(null)
  const own = useId()
  const [draft, setDraft] = useState<AccessDraft>(() => draftOf(entry, known, new Date(serverNow())))
  const [seen, setSeen] = useState(identity?.changedAt ?? null)
  const [missing, setMissing] = useState<readonly AccessField[]>([])
  const { state, send } = useSend(refresh)
  /** What was sent last. */
  const [sent, setSent] = useState<NewIdentity | null>(null)
  const focusOn = useFocusAfterDrawing()
  const days = daysFor(new Date(serverNow()))
  const change = (more: Partial<AccessDraft>): void => setDraft((all) => ({ ...all, ...more }))
  useEffect(() => form.current?.querySelector('select')?.focus(), [])

  const lacks = (fields: readonly AccessField[]): void => {
    setMissing(fields)
    if (fields[0]) focusOn(() => form.current?.querySelector<HTMLElement>(`[data-field="${fields[0]}"] :is(input, select)`))
  }
  const isChanged = state.kind === 'error' && state.error.reason === 'changed'
  useEffect(() => {
    if (state.kind === 'error') lacks(accessFieldsNamed(state.error.fields))
  }, [state])
  // Somebody else was faster: the list above shows what they wrote. Whoever sends once more has seen it
  useEffect(() => {
    if (isChanged) setSeen(identity?.changedAt ?? null)
  }, [isChanged, identity?.changedAt])

  // the answer to it was lost, and perhaps the person sent it once more: it holds, and nobody else was faster
  const isMine = (state.kind === 'unsure' || isChanged) && sent !== null && identity?.changedBy.id === me && isAsSent(identity, sent)
  useEffect(() => {
    if (isMine) close(true)
  }, [isMine])

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    const wanted = bodyOf(draft, seen, new Date(serverNow()))
    if ('missing' in wanted) return lacks(wanted.missing)
    setMissing([])
    if (state.kind !== 'sends') setSent(wanted.body)
    void send(
      () => client('identities.put', { params: { area, kind, package: name, id }, body: wanted.body }),
      async () => {
        await refresh()
        close(true)
      },
    )
  }
  const errorOf = (field: AccessField): string | null => (missing.includes(field) ? t(`identities.missing.${field}`) : null)
  const systems = Object.keys(draft.accounts)
  return (
    <form ref={form} onSubmit={submit} noValidate aria-labelledby={`${own}-title`} className="mt-3 space-y-5 rounded-lg border bg-paper px-4 py-4">
      <h4 id={`${own}-title`} className="text-label-lg font-semibold break-words">
        {t('identities.form', { name: visible(entry.title ?? id) })}
      </h4>
      <Sponsor area={area} entry={entry} sponsor={draft.sponsor} choose={(sponsor) => change({ sponsor })} error={errorOf('sponsor')} />
      <Field field="until" label={t('keys.lastDay')} hint={t('identities.until.more')} error={errorOf('until')}>
        {(shared) => <input {...shared} type="date" min={days.least} max={days.most} value={draft.until} onChange={(event) => change({ until: event.target.value })} />}
      </Field>
      {systems.length > 0 && (
        <Choices field="connections" label={t('identities.systems')} hint={t('identities.systems.more')} error={errorOf('connections')}>
          <div className="space-y-3">
            {systems.map((system) => (
              <Field key={system} field="account" label={system} error={null}>
                {(shared) => (
                  <select {...shared} value={draft.accounts[system]} onChange={(event) => change({ accounts: { ...draft.accounts, [system]: event.target.value } })}>
                    <option value="">{t('identities.systems.none')}</option>
                    {[...new Set([...known, ...(draft.accounts[system] ? [draft.accounts[system]] : [])])].map((account) => (
                      <option key={account} value={account}>
                        {account}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            ))}
          </div>
        </Choices>
      )}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" look="main" disabled={isBlocked(state, at)}>
          {t('identities.save')}
        </Button>
        <Button onClick={() => close(false)}>{t('reason.back')}</Button>
      </div>
      <div role="alert" className="empty:hidden">
        {state.kind === 'unsure' && <NoAnswer text="identities.unsure" at={at} lost={state} />}
        {isChanged && !isMine && <Notice kind="bad">{t('identities.changedMeanwhile')}</Notice>}
      </div>
      {state.kind === 'error' && !isChanged && accessFieldsNamed(state.error.fields).length === 0 && <ErrorNotice error={state.error} />}
    </form>
  )
}

type Person = Pick<Answer<'people.find'>['people'][number], 'id' | 'name' | 'email'>

/** One of the people of the area. When they are more than one answer holds, everybody can still be found by their address. */
function Sponsor({ area, entry: { identity }, sponsor, choose, error }: { area: string; entry: Entry; sponsor: string; choose(id: string): void; error: string | null }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const people = useAnswer('people.list', { params: { area } })
  const [found, setFound] = useState<readonly Person[]>([])
  const [email, setEmail] = useState('')
  const [search, setSearch] = useState<'idle' | 'asks' | 'nobody' | 'failed'>('idle')
  const find = async (): Promise<void> => {
    if (email.trim() === '' || search === 'asks') return
    setSearch('asks')
    try {
      const { people: more } = await client('people.find', { params: { area }, query: { email: email.trim() } })
      setFound((all) => [...all, ...more])
      if (more[0]) choose(more[0].id)
      setSearch(more[0] ? 'idle' : 'nobody')
    } catch {
      setSearch('failed')
    }
  }
  const known: Person[] = [...(people.data?.people ?? []), ...(identity?.sponsor.isHere ? [{ ...identity.sponsor, email: null }] : []), ...found]
  const choices = [...new Map(known.toReversed().map((one) => [one.id, one])).values()].toReversed()
  return (
    <div className="space-y-3">
      <Field field="sponsor" label={t('identities.sponsor')} hint={t('identities.sponsor.more')} error={error}>
        {(shared) => (
          <select {...shared} value={sponsor} onChange={(event) => choose(event.target.value)}>
            <option value="">{t('inbox.field.choose')}</option>
            {choices.map((one) => (
              <option key={one.id} value={one.id}>
                {visible(one.name) + (one.email ? ` (${visible(one.email)})` : '')}
              </option>
            ))}
          </select>
        )}
      </Field>
      {people.data?.more && (
        <Field field="email" label={t('identities.find')} hint={t('identities.find.more')} error={search === 'nobody' ? t('identities.find.nobody') : search === 'failed' ? t('identities.find.failed') : null}>
          {({ className, ...shared }) => (
            <span className="flex gap-3">
              <input
                {...shared}
                type="email"
                enterKeyHint="search"
                className={className}
                autoComplete="off"
                maxLength={320}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return
                  // it looks for the person and does not send the form
                  event.preventDefault()
                  void find()
                }}
              />
              <Button className="shrink-0" disabled={search === 'asks'} onClick={() => void find()}>
                {t('runs.list.find')}
              </Button>
            </span>
          )}
        </Field>
      )}
    </div>
  )
}
