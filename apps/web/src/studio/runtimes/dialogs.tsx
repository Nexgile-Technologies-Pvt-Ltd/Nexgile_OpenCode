/** What Owners and Admins do with a Runtime (STU-12): connect one, make another code, rename it, take its key back, remove it. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_RUNTIME_LIMITS, type StudioPairingCode, type StudioRuntime } from '@nexgile/platform-client'
import { formatDateTime, formatList, formatNumber } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ToldValue, ToldValues } from '../../settings/components/ToldValues'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { statusOf } from '../../shell/errors'
import { useSession } from '../../shell/session'
import { Problem, Reading } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { usePress } from '../meanwhile'
import { nameOf } from '../project/name'
import { isPassing, studioProblem, untilGone } from '../studio-errors'
import { UnitField } from '../units/Belongs'
import { someWords } from '../units/Sight'
import type { UnitId } from '../units/unit-words'
import { useOpened } from '../opened'

export type RuntimeAction = 'code' | 'rename' | 'takeBack' | 'remove'

interface Common {
  client: StudioClient
  orgId: string
  /** Something is different now: the list is read again. */
  onChanged(): void
  onClose(): void
}

/** How often the open dialog looks whether the Runtime has used its code. */
const LOOK_MS = 3_000

/**
 * - `waiting`: nobody used the code yet;
 * - `connected`: a Runtime did;
 * - `over`: its time is over, somebody made another one, or took it back.
 */
export type CodeState = 'waiting' | 'connected' | 'over'
export function codeStateOf(pairing: Pick<StudioPairingCode, 'expiresAt'>, before: Pick<StudioRuntime, 'pairedAt'>, now: Pick<StudioRuntime, 'pairedAt' | 'codeExpiresAt'>): CodeState {
  if (now.codeExpiresAt !== null) return now.codeExpiresAt === pairing.expiresAt ? 'waiting' : 'over'
  return now.pairedAt !== null && now.pairedAt !== before.pairedAt ? 'connected' : 'over'
}

/** The code is only here: Studio keeps its hash. */
export function CodeSteps({ pairing, state, address }: { pairing: StudioPairingCode; state: CodeState; address: string }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-3 text-label-sm" data-pairing={state}>
      {state === 'waiting' && (
        <>
          <p>{t('studio.runtimes.code.steps')}</p>
          <ToldValues>
            <ToldValue name="code" label={t('studio.runtimes.code.label')} value={pairing.code} copy />
          </ToldValues>
          <p>{t('studio.runtimes.code.server')}</p>
          <ToldValues>
            <ToldValue name="address" label={t('studio.runtimes.code.address')} value={address} copy />
            <ToldValue name="command" label={t('studio.runtimes.code.command')} value={`studio pair --code ${pairing.code}`} copy />
          </ToldValues>
          <p>{t('studio.runtimes.code.once', { time: formatDateTime(pairing.expiresAt) })}</p>
        </>
      )}
      <p role="status" className={state === 'connected' ? 'font-medium text-success' : 'text-secondary'}>
        {state === 'waiting' ? t('studio.runtimes.code.waiting') : state === 'connected' ? t('studio.runtimes.code.connected') : t('studio.runtimes.code.over')}
      </p>
    </div>
  )
}

/** Looks every few seconds whether a Runtime used the code. A look that fails changes nothing. */
function Pairing({ client, orgId, runtime, pairing, onChanged }: Common & { runtime: StudioRuntime; pairing: StudioPairingCode }) {
  const read = useCallback((signal: AbortSignal) => client.call('studio.runtimes.get', { params: { orgId, runtimeId: runtime.id } }, { signal }), [client, orgId, runtime.id])
  const { value, error, reading, again } = useRead(read)
  const [state, setState] = useState<CodeState>('waiting')
  useEffect(() => {
    if (state !== 'waiting' || reading) return
    const next = value ? codeStateOf(pairing, runtime, value) : statusOf(error) === 404 ? 'over' : 'waiting'
    if (next === 'waiting') return
    setState(next)
    onChanged()
  }, [state, reading, value, error, pairing, runtime, onChanged])
  usePeriodicRefresh(() => {
    if (state === 'waiting' && !reading) again()
  }, LOOK_MS)
  return <CodeSteps pairing={pairing} state={state} address={window.location.origin} />
}

function NameField({ id, value, isMissing, onChange }: { id: string; value: string; isMissing: boolean; onChange(value: string): void }) {
  const { t } = useTranslation()
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (isMissing) field.current?.focus()
  }, [isMissing])
  return (
    <TextField
      ref={field} id={id} label={t('studio.runtimes.name')} hint={t('studio.runtimes.nameHint')} value={value} maxLength={STUDIO_RUNTIME_LIMITS.name} autoFocus autoComplete="off" dir="auto"
      error={isMissing ? t('studio.runtimes.nameMissing') : null} onChange={(event) => onChange(event.target.value)}
    />
  )
}

/** A form with one name, whose button sends one request. */
function useNameForm(first: string, send: (name: string) => Promise<void>) {
  const [name, setName] = useState(first)
  const [isMissing, setIsMissing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const press = usePress()
  const submit = async () => {
    const wanted = nameOf(name)
    if (busy) return
    setIsMissing(wanted === '')
    if (wanted === '') return
    const now = press()
    setBusy(true)
    setError(null)
    try {
      await send(wanted)
    } catch (caught) {
      setError(caught)
      now.failed(caught)
    }
    setBusy(false)
  }
  const problem = error === null ? null : studioProblem(error)
  return {
    name, isMissing, busy, submit,
    change: (value: string) => { setName(value); setIsMissing(false) },
    problem: problem && !problem.silent ? <RequestError problem={problem} /> : null,
  }
}

/** Asks for a name, then shows the code. Closed before the code was used, the Runtime waits in the list, where another code can be made. */
export function ConnectDialog({ runtimes, ...common }: Common & { runtimes: readonly StudioRuntime[] }) {
  const { client, orgId, onChanged, onClose } = common
  const { t } = useTranslation()
  const { session } = useSession()
  /** Those that were there when the dialog opened. */
  const [before] = useState(() => new Set(runtimes.map(({ id }) => id)))
  /** A press got no answer. The Runtime may be there all the same, with a code that nobody saw: the next press makes a code for it and no second one. */
  const isUnsure = useRef(false)
  const [made, setMade] = useState<{ runtime: StudioRuntime; pairing: StudioPairingCode } | null>(null)
  const [unitId, setUnitId] = useState<UnitId | undefined>(undefined)
  const { name, isMissing, busy, submit, change, problem } = useNameForm('', async (wanted) => {
    try {
      const runtime = isUnsure.current && (await client.call('studio.runtimes.list', { params: { orgId } })).runtimes.find((one) => one.name === wanted && one.state === 'waiting' && one.createdBy?.id === session?.user.id && !before.has(one.id))
      setMade(runtime ? { runtime, pairing: await client.call('studio.runtimes.newCode', { params: { orgId, runtimeId: runtime.id } }) } : await client.call('studio.runtimes.create', { params: { orgId }, body: { name: wanted, ...(unitId !== undefined && { unitId }) } }))
    } catch (caught) {
      isUnsure.current ||= isPassing(caught)
      throw caught
    } finally {
      onChanged()
    }
  })
  return (
    <SettingsDialog
      name="studio-connect-runtime" title={made ? t('studio.runtimes.connectNamed', { name: made.runtime.name }) : t('studio.runtimes.connect')} busy={busy} onClose={onClose} wide
      onSubmit={made ? onClose : () => void submit()}
      actions={made
        ? <PrimaryButton type="submit">{t('common.close')}</PrimaryButton>
        : <><SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy}>{t('studio.runtimes.code.make')}</PrimaryButton></>}
    >
      {made ? <Pairing {...common} {...made} /> : (
        <>
          <NameField id="studio-runtime-name" value={name} isMissing={isMissing} onChange={change} />
          <UnitField client={client} value={unitId} onChange={setUnitId} disabled={busy} hint={t('studio.unit.place.text.runtime')} />
        </>
      )}
      {problem}
    </SettingsDialog>
  )
}

function RenameDialog({ client, orgId, runtime, onChanged, onClose }: Common & { runtime: StudioRuntime }) {
  const { t } = useTranslation()
  const { opened, heard } = useOpened({ name: runtime.name })
  const { name, isMissing, busy, submit, change, problem } = useNameForm(runtime.name, async (wanted) => {
    if (wanted !== opened.name) {
      await client.call('studio.runtimes.rename', { params: { orgId, runtimeId: runtime.id }, body: { name: wanted, was: opened } }).catch((caught: unknown) => {
        if (heard(caught)) onChanged()
        throw caught
      })
      onChanged()
    }
    onClose()
  })
  return (
    <SettingsDialog
      name="studio-rename-runtime" title={t('studio.runtimes.rename.title')} busy={busy} onClose={onClose} onSubmit={() => void submit()}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy}>{t('studio.runtimes.rename.save')}</PrimaryButton></>}
    >
      <NameField id="studio-runtime-name" value={name} isMissing={isMissing} onChange={change} />
      {problem}
    </SettingsDialog>
  )
}

/** Another code. A Runtime that is connected goes on until another one uses it, so the person hears that before the code is made. */
function CodeDialog(common: Common & { runtime: StudioRuntime }) {
  const { client, orgId, runtime, onChanged, onClose } = common
  const { t } = useTranslation()
  const [pairing, setPairing] = useState<StudioPairingCode | null>(null)
  if (pairing) {
    return (
      <SettingsDialog name="studio-runtime-code" title={t('studio.runtimes.connectNamed', { name: runtime.name })} onClose={onClose} onSubmit={onClose} wide actions={<PrimaryButton type="submit">{t('common.close')}</PrimaryButton>}>
        <Pairing {...common} pairing={pairing} />
      </SettingsDialog>
    )
  }
  return (
    <Ask
      name="studio-runtime-new-code" title={t('studio.runtimes.code.title', { name: runtime.name })} text={runtime.pairedAt ? t('studio.runtimes.code.replaces') : t('studio.runtimes.code.another')} button={t('studio.runtimes.code.make')} onClose={onClose}
      onConfirm={async () => {
        setPairing(await client.call('studio.runtimes.newCode', { params: { orgId, runtimeId: runtime.id } }))
        onChanged()
      }}
    />
  )
}

function Ask({ name, title, text, button, danger, onConfirm, onClose }: { name: string; title: string; text: ReactNode; button: string; danger?: boolean; onConfirm(): Promise<void>; onClose(): void }) {
  const { t } = useTranslation()
  const press = usePress()
  return <ConfirmDialog name={name} title={title} description={text} confirmLabel={button} busyLabel={t('studio.runtimes.busy')} danger={danger} onConfirm={() => press().watch(onConfirm())} onClose={onClose} describe={studioProblem} />
}

const GOES = ['findings', 'tries', 'rounds', 'improvements'] as const

/** What goes with a Runtime, before it is removed. The button waits for nobody: who knows it already goes on, and an answer that does not come holds nothing up. */
function Removing({ client, orgId, runtimeId }: { client: StudioClient; orgId: string; runtimeId: string }) {
  const { t } = useTranslation()
  const look = useCallback((signal: AbortSignal) => client.call('studio.runtimes.lookAtDelete', { params: { orgId, runtimeId } }, { signal }), [client, orgId, runtimeId])
  const { value, error, reading, again } = useRead(look)
  return (
    <>
      <p>{t('studio.runtimes.remove.key')}</p>
      {error !== null ? <Problem error={error} reading={reading} onRetry={again} /> : value === null ? <Reading text={t('studio.runtimes.remove.reading')} /> : (
        <>
          <p data-runtime-goes="">{t('studio.runtimes.remove.goes', { what: formatList([t('studio.runtimes.remove.numbers'), ...GOES.filter((what) => value[what] > 0).map((what) => t(`studio.runtimes.remove.has.${what}`, { count: value[what], number: formatNumber(value[what]) }))]) })}</p>
          {value.ways.total > 0 && <p dir="auto" data-runtime-ways={value.ways.total}>{t('studio.runtimes.remove.ways', { count: value.ways.total, number: formatNumber(value.ways.total), names: someWords(t, { ...value.ways, names: value.ways.names.map((name) => `“${name}”`) }) })}</p>}
        </>
      )}
    </>
  )
}

export function RuntimeDialog({ action, ...common }: Common & { action: RuntimeAction; runtime: StudioRuntime }) {
  const { t } = useTranslation()
  const { client, orgId, runtime, onChanged, onClose } = common
  const params = { orgId, runtimeId: runtime.id }
  const { name } = runtime
  switch (action) {
    case 'code': return <CodeDialog {...common} />
    case 'rename': return <RenameDialog {...common} />
    case 'takeBack':
      return (
        <Ask
          name="studio-runtime-take-back" title={t('studio.runtimes.takeBack.title', { name })} text={runtime.pairedAt ? t('studio.runtimes.takeBack.text') : t('studio.runtimes.takeBack.textCode')}
          button={runtime.pairedAt ? t('studio.runtimes.takeBack.button') : t('studio.runtimes.takeBack.buttonCode')} danger onClose={onClose}
          onConfirm={async () => {
            await client.call('studio.runtimes.takeBack', { params })
            onChanged()
            onClose()
          }}
        />
      )
    case 'remove':
      return (
        <Ask
          name="studio-runtime-remove" title={t('studio.runtimes.remove.title', { name })} text={<Removing client={client} orgId={orgId} runtimeId={runtime.id} />} button={t('studio.runtimes.remove.button')} danger onClose={onClose}
          onConfirm={async () => {
            await untilGone(client.call('studio.runtimes.delete', { params }))
            onChanged()
            onClose()
          }}
        />
      )
  }
}
