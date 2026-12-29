/** What people do with the addresses of an area: add one, change it, switch it off, give it another secret, take it away, and send a test. */
import { useId, useRef, useState, type ReactNode } from 'react'
import { ApiError, type Answer } from '../../api/client.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { Choices, Field } from '../../ui/PageField.tsx'
import { type Failure, ReasonDialog, type ReasonDialogProps } from '../../ui/ReasonDialog.tsx'
import { EVENTS, type EventName, type GivenSecret, type Hook, type HooksPart, shortOf } from '../hooks.ts'
import { Refused } from './Refused.tsx'

/** Something is not filled in: the dialog stays open, and nothing was sent. */
const lacks = (reason: 'address_wrong' | 'host_wrong' | 'no_event' | 'no_workflow' | 'no_reference'): ApiError => new ApiError(400, 'bad_request', 'Nothing was changed.', [], null, reason)
const failed = (failure: Failure): ReactNode => <Refused failure={failure} />

/** The secret that only this answer has. Null: it lies in a key service. `lost`: the answer did not arrive, so nobody has it. */
export type Made = { address: string; secret: string | null } | { address: string; isLost: true }
type MadeSecret = (made: Made) => void

const Check = ({ isOn, onChange, children }: { isOn: boolean; onChange(isOn: boolean): void; children: ReactNode }) => (
  <label className="flex min-h-8 items-center gap-2 pointer-coarse:min-h-11">
    <input type="checkbox" className="size-4 shrink-0" checked={isOn} onChange={({ target }) => onChange(target.checked)} />
    <span className="min-w-0 break-words">{children}</span>
  </label>
)
const Choice = ({ name, isOn, isOff = false, onChoose, children }: { name: string; isOn: boolean; isOff?: boolean; onChoose(): void; children: ReactNode }) => (
  <label className="flex min-h-8 items-center gap-2 pointer-coarse:min-h-11">
    <input type="radio" name={name} className="size-4 shrink-0" checked={isOn} disabled={isOff} onChange={onChoose} />
    <span className="min-w-0 break-words">{children}</span>
  </label>
)
const without = <T,>(all: readonly T[], one: T, isIn: boolean): readonly T[] => (isIn ? [...all, one] : all.filter((other) => other !== one))

interface What {
  events: readonly EventName[]
  workflows: readonly string[] | null
  withOutput: boolean
}
const bodyOf = ({ events, workflows, withOutput }: What) => {
  if (events.length === 0) throw lacks('no_event')
  // none is not the same as all
  if (workflows?.length === 0) throw lacks('no_workflow')
  return { events: EVENTS.filter((one) => events.includes(one)), workflows: workflows && [...workflows].sort(), withOutput }
}

/** `before`: the workflows that it had when the dialog was opened. One of a release that is not active any more stays in the list, also when it is unchecked. */
function WhatFields({ hooks, what, before = null, change }: { hooks: HooksPart['hooks']; what: What; before?: readonly string[] | null; change(more: Partial<What>): void }) {
  const { t } = useTexts()
  const id = useId()
  const all = [...hooks.workflows, ...(before ?? []).filter((one) => !hooks.workflows.some((other) => other.id === one)).map((one) => ({ id: one, title: '' }))]
  return (
    <div className="space-y-4 text-label">
      <Choices field="events" label={t('programs.when')} error={null}>
        {EVENTS.map((one) => (
          <Check key={one} isOn={what.events.includes(one)} onChange={(isOn) => change({ events: without(what.events, one, isOn) })}>
            <code className="font-mono text-mono-ui">{one}</code> <span className="text-secondary">{t(`programs.event.${one}`)}</span>
          </Check>
        ))}
      </Choices>
      <Choices field="workflows" label={t('programs.which')} error={null}>
        <Choice name={`${id}-which`} isOn={what.workflows === null} onChoose={() => change({ workflows: null })}>
          {t('programs.which.all')}
        </Choice>
        <Choice name={`${id}-which`} isOn={what.workflows !== null} isOff={all.length === 0} onChoose={() => change({ workflows: [] })}>
          {t('programs.which.these')}
        </Choice>
        {what.workflows !== null && (
          <div className="ms-6">
            {all.map((one) => (
              <Check key={one.id} isOn={what.workflows!.includes(one.id)} onChange={(isOn) => change({ workflows: without(what.workflows!, one.id, isOn) })}>
                {one.title && `${visible(one.title)} `}
                <span className="text-secondary">{one.id}</span>
              </Check>
            ))}
          </div>
        )}
      </Choices>
      <Choices field="output" label={t('programs.output')} hint={t('programs.output.more')} error={null}>
        <Check isOn={what.withOutput} onChange={(withOutput) => change({ withOutput })}>
          {t('programs.output.with')}
        </Check>
      </Choices>
    </div>
  )
}

function SecretFields({ services, secret, change }: { services: HooksPart['hooks']['services']; secret: GivenSecret; change(secret: GivenSecret): void }) {
  const { t } = useTexts()
  const id = useId()
  if (services.length === 0) return <p className="text-label text-secondary">{t('programs.secret.ours.only')}</p>
  return (
    <div className="space-y-3 text-label">
      <Choices field="secret" label={t('programs.secret')} error={null}>
        <Choice name={`${id}-secret`} isOn={secret === null} onChoose={() => change(null)}>
          {t('programs.secret.ours')}
        </Choice>
        <Choice name={`${id}-secret`} isOn={secret !== null} onChoose={() => change({ service: services[0]!, reference: '' })}>
          {t('programs.secret.theirs')}
        </Choice>
      </Choices>
      {secret && (
        <div className="ms-6 space-y-3">
          <Field field="service" label={t('programs.secret.service')} error={null}>
            {(shared) => (
              <select {...shared} value={secret.service} onChange={({ target }) => change({ ...secret, service: target.value as typeof secret.service })}>
                {services.map((one) => (
                  <option key={one} value={one}>
                    {t(`programs.service.${one}`)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field field="reference" label={t('programs.secret.reference')} hint={t('programs.secret.reference.more')} error={null}>
            {(shared) => <input {...shared} maxLength={1000} autoComplete="off" autoCapitalize="none" spellCheck={false} value={secret.reference} onChange={({ target }) => change({ ...secret, reference: target.value })} />}
          </Field>
        </div>
      )}
    </div>
  )
}
const secretOf = (secret: GivenSecret): GivenSecret => {
  if (secret?.reference.trim() === '') throw lacks('no_reference')
  return secret && { ...secret, reference: secret.reference.trim() }
}

/** The parts that every one of these dialogs has. */
type Shared = Pick<ReasonDialogProps, 'reasonLabel' | 'failed' | 'refresh' | 'at'>
function useShared({ known }: Pick<HooksPart, 'known'>): Shared {
  const { t } = useTexts()
  return { reasonLabel: t('box.reason'), failed, refresh: () => void known.refresh(), at: known.at }
}
/** Without an answer the page sees the entry, and nobody has its secret. */
function useMade(known: HooksPart['known'], made: MadeSecret) {
  const answer = useRef<Answer<'webhooks.add'> | null>(null)
  return {
    forget: (): void => void (answer.current = null),
    keep: async (work: Promise<Answer<'webhooks.add'>>): Promise<void> => void (answer.current = await work),
    tell(address: string, isOurs: boolean): void {
      void known.refresh()
      if (answer.current) made({ address, secret: answer.current.secret })
      else if (isOurs) made({ address, isLost: true })
    },
  }
}

export function AddAddress({ area, hooks, known, made }: HooksPart & { made: MadeSecret }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const shared = useShared({ known })
  const answer = useMade(known, made)
  const [address, setAddress] = useState('')
  const [what, setWhat] = useState<What>({ events: ['run.done', 'run.failed'], workflows: null, withOutput: false })
  const [secret, setSecret] = useState<GivenSecret>(null)
  const written = address.trim()
  return (
    <ReasonDialog
      {...shared}
      isForm
      label={t('programs.add')}
      confirmLook="main"
      title={t('programs.add.title')}
      confirm={t('programs.add.now')}
      onOpen={() => {
        answer.forget()
        setAddress('')
        setWhat({ events: ['run.done', 'run.failed'], workflows: null, withOutput: false })
        setSecret(null)
      }}
      send={async (reason) => {
        if (written === '') throw lacks('address_wrong')
        await answer.keep(client('webhooks.add', { params: { area }, body: { address: written, ...bodyOf(what), secret: secretOf(secret), reason } }))
      }}
      hasArrived={() => known.data?.webhooks.some((one) => one.kind === 'address' && sameAddress(one.address, written)) ?? false}
      said={() => t('programs.add.done', { address: shortOf(written) })}
      onDone={() => answer.tell(shortOf(written), secret === null)}
    >
      <Field field="address" label={t('programs.address')} hint={t('programs.address.more')} error={null}>
        {(field) => <input {...field} name="address" type="url" autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={2000} value={address} onChange={({ target }) => setAddress(target.value)} />}
      </Field>
      <WhatFields hooks={hooks} what={what} change={(more) => setWhat((all) => ({ ...all, ...more }))} />
      <SecretFields services={hooks.services} secret={secret} change={setSecret} />
    </ReasonDialog>
  )
}
/** The Runtime writes an address in one way: with a slash behind a bare host, and the host in small letters. */
const sameAddress = (kept: string, written: string): boolean => {
  try {
    return new URL(written).href === kept
  } catch {
    return false
  }
}

export function AllowHost({ area, hooks, known, made }: HooksPart & { made: MadeSecret }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const shared = useShared({ known })
  const answer = useMade(known, made)
  const [host, setHost] = useState('')
  const [secret, setSecret] = useState<GivenSecret>(null)
  const name = host.trim().toLowerCase()
  return (
    <ReasonDialog
      {...shared}
      isForm
      label={t('programs.host')}
      confirmLook="main"
      title={t('programs.host.title')}
      confirm={t('programs.host.now')}
      onOpen={() => {
        answer.forget()
        setHost('')
        setSecret(null)
      }}
      send={async (reason) => {
        if (name === '') throw lacks('host_wrong')
        await answer.keep(client('webhooks.allow_host', { params: { area }, body: { host: name, secret: secretOf(secret), reason } }))
      }}
      hasArrived={() => known.data?.webhooks.some((one) => one.kind === 'host' && one.address === name) ?? false}
      said={() => t('programs.host.done', { host: name })}
      onDone={() => answer.tell(name, secret === null)}
    >
      <p className="text-label">{t('programs.host.more')}</p>
      <Field field="host" label={t('programs.host.name')} hint={t('programs.host.name.more')} error={null}>
        {(field) => <input {...field} name="host" type="text" inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={300} value={host} onChange={({ target }) => setHost(target.value)} />}
      </Field>
      <SecretFields services={hooks.services} secret={secret} change={setSecret} />
    </ReasonDialog>
  )
}

type OfOne = HooksPart & { hook: Hook }

export function Change({ area, hooks, known, hook }: OfOne) {
  const { t } = useTexts()
  const { client } = useConsole()
  const shared = useShared({ known })
  const before = (): What => ({ events: hook.events as EventName[], workflows: hook.workflows, withOutput: hook.withOutput })
  const [what, setWhat] = useState(before)
  /** What stood there when the person began: a change by somebody else since then is not overwritten. */
  const [{ seen, workflows }, setSeen] = useState({ seen: hook.version, workflows: hook.workflows })
  return (
    <ReasonDialog
      {...shared}
      label={t('programs.change')}
      confirmLook="main"
      title={t('programs.change.title', { address: shortOf(hook.address) })}
      confirm={t('outside.change.now')}
      isForm
      onOpen={() => {
        setWhat(before())
        setSeen({ seen: hook.version, workflows: hook.workflows })
      }}
      send={(reason) => Promise.resolve().then(() => client('webhooks.change', { params: { area, webhook: hook.id }, body: { ...bodyOf(what), seen, reason } }))}
      hasArrived={() => hook.version > seen && JSON.stringify([hook.workflows, hook.withOutput, [...hook.events].sort()]) === JSON.stringify([what.workflows && [...what.workflows].sort(), what.withOutput, [...what.events].sort()])}
      said={() => t('programs.change.done')}
      onDone={() => void known.refresh()}
    >
      <WhatFields hooks={hooks} what={what} before={workflows} change={(more) => setWhat((all) => ({ ...all, ...more }))} />
    </ReasonDialog>
  )
}

export function Switch({ area, known, hook }: OfOne) {
  const { t } = useTexts()
  const { client } = useConsole()
  const shared = useShared({ known })
  const isOff = hook.off !== null
  const [asked, setAsked] = useState({ on: isOff, seen: hook.version })
  const address = shortOf(hook.address)
  const way = asked.on ? 'on' : 'off'
  return (
    <ReasonDialog
      {...shared}
      label={t(isOff ? 'programs.on' : 'programs.off')}
      confirmLook="main"
      title={t(`programs.${way}.title`, { address })}
      confirm={t(`programs.${way}.now`)}
      onOpen={() => setAsked({ on: isOff, seen: hook.version })}
      send={(reason) => client('webhooks.switch', { params: { area, webhook: hook.id }, body: { ...asked, reason } })}
      hasArrived={() => hook.version > asked.seen && isOff !== asked.on}
      said={() => t(`programs.${way}.done`, { address })}
      onDone={() => void known.refresh()}
    >
      <p className="text-label">{t(`programs.${way}.more`)}</p>
    </ReasonDialog>
  )
}

export function NewSecret({ area, hooks, known, hook, made }: OfOne & { made: MadeSecret }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const shared = useShared({ known })
  const answer = useMade(known, made)
  const [secret, setSecret] = useState<GivenSecret>(null)
  const [seen, setSeen] = useState({ version: hook.version, since: hook.secret.since })
  const address = shortOf(hook.address)
  return (
    <ReasonDialog
      {...shared}
      label={t('programs.renew')}
      confirmLook="main"
      title={t('programs.renew.title', { address })}
      confirm={t('programs.renew.now')}
      isForm
      onOpen={() => {
        answer.forget()
        setSecret(null)
        setSeen({ version: hook.version, since: hook.secret.since })
      }}
      send={async (reason) => await answer.keep(client('webhooks.renew_secret', { params: { area, webhook: hook.id }, body: { secret: secretOf(secret), seen: seen.version, reason } }))}
      hasArrived={() => hook.secret.since !== seen.since}
      said={() => t('programs.renew.done', { address })}
      onDone={() => answer.tell(address, secret === null)}
    >
      <p className="text-label">{t('programs.renew.more')}</p>
      <SecretFields services={hooks.services} secret={secret} change={setSecret} />
    </ReasonDialog>
  )
}

export function Remove({ area, known, hook, gone }: OfOne & { gone(): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const shared = useShared({ known })
  const address = shortOf(hook.address)
  return (
    <ReasonDialog
      {...shared}
      label={t('programs.remove')}
      confirmLook="danger"
      title={t('programs.remove.title', { address })}
      confirm={t('programs.remove.now')}
      send={(reason) =>
        client('webhooks.remove', { params: { area, webhook: hook.id }, body: { reason } }).catch((error: unknown) => {
          // somebody else was faster
          if (!(error instanceof ApiError && error.code === 'not_found')) throw error
        })
      }
      hasArrived={() => known.data !== undefined && !known.data.webhooks.some(({ id }) => id === hook.id)}
      said={() => t('programs.remove.done', { address })}
      onDone={() => {
        void known.refresh()
        gone()
      }}
      goesAway
    >
      <p className="text-label">{t('programs.remove.more')}</p>
    </ReasonDialog>
  )
}

export type TestAnswer = Answer<'webhooks.test'> & { address: string }
/** `hook` null: the person chooses one. */
export function SendTest({ area, hooks, known, hook = null, answered }: HooksPart & { hook?: Hook | null; answered(answer: TestAnswer): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const shared = useShared({ known })
  const those = hook ? [hook] : hooks.webhooks
  const [chosen, setChosen] = useState('')
  const [address, setAddress] = useState('')
  const came = useRef<TestAnswer | null>(null)
  const one = those.find(({ id }) => id === chosen) ?? those[0]
  if (!one) return null
  const at = one.kind === 'host' ? address.trim() : one.address
  const choose = ({ id, kind, address: of }: Hook): void => {
    setChosen(id)
    setAddress(kind === 'host' ? `https://${of}/` : '')
  }
  return (
    <ReasonDialog
      {...shared}
      // the test is not a change, and says itself in the record who sent it
      reasonLabel={null}
      label={t('programs.test')}
      confirmLook="main"
      title={t('programs.test.title')}
      confirm={t('programs.test.now')}
      onOpen={() => {
        came.current = null
        choose(those[0]!)
      }}
      send={async () => {
        if (at === '') throw lacks('address_wrong')
        // the receiver has 20 seconds
        const answer = await client('webhooks.test', { params: { area, webhook: one.id }, body: one.kind === 'host' ? { address: at } : {} }, { timeoutMs: 40_000 })
        came.current = { ...answer, address: at }
      }}
      said={() => null}
      onDone={() => {
        void known.refresh()
        if (came.current) answered(came.current)
      }}
    >
      <p className="text-label">{t('programs.test.more')}</p>
      {those.length > 1 && (
        <Field field="webhook" label={t('programs.address')} error={null}>
          {(field) => (
            <select {...field} value={one.id} onChange={({ target }) => choose(those.find(({ id }) => id === target.value)!)}>
              {those.map(({ id, kind, address: of }) => (
                <option key={id} value={id}>
                  {kind === 'host' ? t('programs.host.any', { host: of }) : shortOf(of)}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      {one.kind === 'host' && (
        <Field field="address" label={t('programs.test.address', { host: one.address })} error={null}>
          {(field) => <input {...field} type="url" autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={2000} value={address} onChange={({ target }) => setAddress(target.value)} />}
        </Field>
      )}
      {those.length === 1 && one.kind === 'address' && <p className="text-label font-medium break-all">{shortOf(one.address)}</p>}
    </ReasonDialog>
  )
}
