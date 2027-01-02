/**
 * The address that starts a scheduled task (AUT-1), below **When** on the task's page: it is made here, shown once, and a new one ends the
 * old. Under it stands what a run gets of a message, how a repeated message is told, and whether messages are signed.
 *
 * Who may only read or run sees what there is, without the address itself (nobody sees it again) and without the buttons.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Copy, Link2 } from 'lucide-react'
import type { TaskAddress, TaskOverview, UpdateTaskAddressBody } from '@nexgile/platform-client'
import { Info_Section } from '@/components/info'
import { Button, IconButton } from '@/components/ui/button'
import { formatDate, formatRelative } from '../../format'
import { codeOf } from '../../shell/errors'
import { FieldsDialog, RepeatedDialog, SignatureDialog } from './AddressDialogs'
import { FormDialog, Problem, StateChip, useChange, useCopy } from './parts'
import { useTaskPage, type TaskPageStore, type TaskPlace, type TasksClient } from './task-page'
import { curlOf, fieldsToShow, taskProblem } from './task-words'
import { useDrawnEachMinute } from '../../shell/use-now'

/** Where the card stands on the page: a search of starts leads to it (AUT-2). */
export const addressPartId = (taskId: string): string => `task-address-${taskId}`

/** More of them would hide what stands below; the dialog has them all. */
const FIELDS_SHOWN = 8

export interface TaskPartProps {
  client: TasksClient
  place: TaskPlace
  store: TaskPageStore
}

export function AddressPart({ client, place, store }: TaskPartProps) {
  const { t } = useTranslation()
  const page = useTaskPage(store)
  const { overview } = page
  return (
    <Info_Section title={t('cloud.taskStarts.address.title')} description={t('cloud.taskStarts.address.hint')}>
      <div id={addressPartId(place.taskId)} className="flex min-w-0 flex-col gap-3 px-3.5 py-3" data-task-address={overview?.address ? 'there' : 'none'}>
        {overview ? <Address client={client} place={place} store={store} overview={overview} /> : <NotYet page={page} onAgain={() => void store.refresh()} />}
      </div>
    </Info_Section>
  )
}

/** While there is no answer: that it comes, that the workspace has yet to tell of the task, or what went wrong. */
export function NotYet({ page, onAgain }: { page: ReturnType<TaskPageStore['get']>; onAgain(): void }) {
  const { t } = useTranslation()
  if (page.state !== 'failed') return <p role="status" className="text-label-sm text-secondary">{t(page.state === 'unknown' ? 'cloud.taskStarts.unknown' : 'cloud.taskStarts.loading')}</p>
  return (
    <div className="flex flex-col items-start gap-2">
      <Problem problem={taskProblem(page.error)} />
      <Button size="sm" variant="secondary" onClick={onAgain}>{t('cloud.taskStarts.tryAgain')}</Button>
    </div>
  )
}

type Asks = 'new' | 'remove' | 'fields' | 'repeated' | 'signature'

function Address({ client, place, store, overview }: TaskPartProps & { overview: TaskOverview }) {
  const { t } = useTranslation()
  const { address, may } = overview
  /** Both are shown once: they are in no answer after this one, and go with the page. */
  const [url, setUrl] = useState<{ value: string; ends: string } | null>(null)
  const [secret, setSecret] = useState<string | null>(null)
  const [asks, setAsks] = useState<Asks | null>(null)
  const change = useChange()
  const { copied, copy } = useCopy()

  const make = async () => {
    const made = await client.call('tasks.address.make', { params: place, body: { madeAt: address?.madeAt ?? null } })
    setUrl({ value: made.url, ends: made.address.ends })
    setAsks(null)
    store.setAddress(made.address)
  }
  /** Somebody else changed it: the page shows what there is now. */
  const lookAgain = (error: unknown) => {
    if (['stale', 'not_found'].includes(codeOf(error) ?? '')) void store.refresh()
  }
  const save = (body: Omit<UpdateTaskAddressBody, 'version'>) => async () => {
    const { address: next, signingSecret } = await client.call('tasks.address.update', { params: place, body: { ...body, version: address!.version } })
    if (body.signature !== undefined) setSecret(signingSecret)
    setAsks(null)
    store.setAddress(next)
  }
  const open = (what: Asks) => {
    change.clear()
    setAsks(what)
  }

  if (!address) {
    return (
      <>
        <p className="text-label text-secondary">{t(may.manage ? 'cloud.taskStarts.address.none' : 'cloud.taskStarts.address.noneToRead')}</p>
        {may.manage && (
          <Button variant="secondary" className="self-start" disabled={change.busy} aria-busy={change.busy || undefined} onClick={() => void change.run(make, lookAgain)} data-task-address-make="">
            <Link2 aria-hidden />
            {t(change.busy ? 'cloud.taskStarts.address.making' : 'cloud.taskStarts.address.make')}
          </Button>
        )}
        <Problem problem={change.problem} />
      </>
    )
  }

  // an address that was made somewhere else since is not the one that is shown here
  const shown = url && url.ends === address.ends ? url.value : null
  const fields = fieldsToShow(overview)
  const said = (name: string, done: string, not: string) => <span role="status" className="text-label-sm text-secondary">{copied?.name === name ? t(copied.ok ? done : not) : ''}</span>
  return (
    <>
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <Link2 aria-hidden className="size-4 shrink-0 text-accent" />
          <h4 className="min-w-0 flex-1 text-label font-medium text-foreground">{t('cloud.taskStarts.address.title')}</h4>
          {shown ? <StateChip tone="warning" data-task-address-once="">{t('cloud.taskStarts.address.once')}</StateChip> : <StateChip tone={overview.task.enabled ? 'success' : 'default'}>{t(overview.task.enabled ? 'cloud.taskStarts.address.on' : 'cloud.taskStarts.address.off')}</StateChip>}
        </div>
        <Told label={t('cloud.taskStarts.address.value')} value={shown ?? hiddenAddress(address)} onCopy={shown ? () => copy('url', shown) : undefined} isCopied={copied?.name === 'url' && copied.ok} />
        <p className="text-label-sm text-secondary">
          {shown ? t('cloud.taskStarts.address.onceHint') : <MadeBy address={address} />}
        </p>
        {!overview.task.enabled && <p className="text-label-sm text-secondary">{t('cloud.taskStarts.address.offHint')}</p>}
        {shown && said('url', 'cloud.taskStarts.copy.address', 'cloud.taskStarts.copy.not')}
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1.5 text-label text-foreground" data-task-fields={address.fields ? 'chosen' : 'all'}>
        <span>{t('cloud.taskStarts.fields.gets')}</span>
        {fields.slice(0, FIELDS_SHOWN).map((field) => (
          <code key={field.name} className="max-w-full rounded-xs bg-accent-tint px-1.5 py-0.5 font-mono text-mono-ui text-accent [overflow-wrap:anywhere]">{`{{event.${field.name}}}`}</code>
        ))}
        {fields.length > FIELDS_SHOWN && <span className="text-secondary">{t('cloud.taskStarts.fields.more', { count: fields.length - FIELDS_SHOWN })}</span>}
        {address.fields === null && <span className="text-secondary">{t(fields.length > 0 ? 'cloud.taskStarts.fields.andAll' : 'cloud.taskStarts.fields.all')}</span>}
        {address.fields !== null && fields.length === 0 && <span className="text-secondary">{t('cloud.taskStarts.fields.nothing')}</span>}
        {may.manage && <Button variant="link" className="min-h-6 pointer-coarse:min-h-8" onClick={() => open('fields')} data-task-fields-choose="">{t('cloud.taskStarts.fields.choose')}</Button>}
      </div>

      <dl className="grid min-w-0 gap-x-4 gap-y-1.5 text-label @md:grid-cols-[auto_minmax(0,1fr)]">
        <Setting name="repeated" label={t('cloud.taskStarts.repeated.label')} onChange={may.manage ? () => open('repeated') : undefined}>
          {address.idFrom === null ? t('cloud.taskStarts.repeated.usual') : t(address.idFrom.in === 'header' ? 'cloud.taskStarts.repeated.byHeader' : 'cloud.taskStarts.repeated.byField', { name: address.idFrom.name })}
        </Setting>
        <Setting name="signature" label={t('cloud.taskStarts.signature.label')} onChange={may.manage ? () => open('signature') : undefined}>
          {address.signature ? t('cloud.taskStarts.signature.on', { ends: address.signature.ends }) : t('cloud.taskStarts.signature.none')}
        </Setting>
      </dl>
      {secret && address.signature && (
        <div className="flex min-w-0 flex-col gap-1.5" data-task-secret="">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 text-label font-medium">{t('cloud.taskStarts.signature.secret')}</span>
            <StateChip tone="warning">{t('cloud.taskStarts.address.once')}</StateChip>
          </div>
          <Told label={t('cloud.taskStarts.signature.secret')} value={secret} onCopy={() => copy('secret', secret)} isCopied={copied?.name === 'secret' && copied.ok} />
          <p className="text-label-sm text-secondary">{t('cloud.taskStarts.signature.secretHint')}</p>
          {said('secret', 'cloud.taskStarts.copy.secret', 'cloud.taskStarts.copy.not')}
        </div>
      )}

      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" onClick={() => copy('curl', curlOf({ url: shown, address, fields }))} data-task-curl="">{t('cloud.taskStarts.copy.curl')}</Button>
        {may.manage && (
          <>
            <Button size="sm" variant="secondary" onClick={() => open('new')} data-task-address-new="">{t('cloud.taskStarts.address.new')}</Button>
            <span className="text-label-sm text-secondary">{t('cloud.taskStarts.address.newHint')}</span>
            <Button size="sm" variant="danger" className="@md:ml-auto" onClick={() => open('remove')} data-task-address-remove="">{t('cloud.taskStarts.address.remove')}</Button>
          </>
        )}
      </div>
      {said('curl', shown ? 'cloud.taskStarts.copy.curlDone' : 'cloud.taskStarts.copy.curlHow', 'cloud.taskStarts.copy.not')}

      {asks === 'new' && (
        <FormDialog
          name="new"
          title={t('cloud.taskStarts.address.newTitle')}
          description={t('cloud.taskStarts.address.newText')}
          saveLabel={t('cloud.taskStarts.address.new')}
          busyLabel={t('cloud.taskStarts.address.making')}
          busy={change.busy}
          problem={change.problem}
          onSave={() => void change.run(make, lookAgain)}
          onClose={() => setAsks(null)}
        />
      )}
      {asks === 'remove' && (
        <FormDialog
          name="remove"
          danger
          title={t('cloud.taskStarts.address.removeTitle')}
          description={t('cloud.taskStarts.address.removeText')}
          saveLabel={t('cloud.taskStarts.address.remove')}
          busyLabel={t('cloud.taskStarts.address.removing')}
          busy={change.busy}
          problem={change.problem}
          onSave={() =>
            void change.run(async () => {
              await client.call('tasks.address.remove', { params: place })
              setUrl(null)
              setSecret(null)
              setAsks(null)
              store.setAddress(null)
            }, lookAgain)
          }
          onClose={() => setAsks(null)}
        />
      )}
      {asks === 'fields' && <FieldsDialog overview={overview} address={address} busy={change.busy} problem={change.problem} onSave={(chosen) => void change.run(save({ fields: chosen }), lookAgain)} onClose={() => setAsks(null)} />}
      {asks === 'repeated' && <RepeatedDialog address={address} busy={change.busy} problem={change.problem} onSave={(idFrom) => void change.run(save({ idFrom }), lookAgain)} onClose={() => setAsks(null)} />}
      {asks === 'signature' && <SignatureDialog address={address} busy={change.busy} problem={change.problem} onSave={(signature) => void change.run(save({ signature }), lookAgain)} onClose={() => setAsks(null)} />}
    </>
  )
}

/** The address without its secret, with the last letters to tell two of them apart. */
const hiddenAddress = (address: TaskAddress): string => `${window.location.origin}/api/v1/starts/nxs_…${address.ends}`

function MadeBy({ address }: { address: TaskAddress }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const day = formatDate(address.madeAt)
  const made = address.madeBy ? t('cloud.taskStarts.address.madeBy', { day, name: address.madeBy.name }) : t('cloud.taskStarts.address.madeOn', { day })
  const used = address.lastUsedAt ? t('cloud.taskStarts.address.lastUsed', { when: formatRelative(address.lastUsedAt) }) : t('cloud.taskStarts.address.neverUsed')
  return <>{made} {used}</>
}

/** A value to carry somewhere else: one press selects it, the button copies it. */
function Told({ label, value, onCopy, isCopied }: { label: string; value: string; onCopy?: () => void; isCopied: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 items-start gap-2 rounded-md bg-fill-hover px-2.5 py-1.5">
      <span id={id} className="sr-only">{label}</span>
      <code aria-labelledby={id} className={`min-w-0 flex-1 py-0.5 font-mono text-mono-ui [overflow-wrap:anywhere] ${onCopy ? 'select-all text-foreground' : 'text-secondary'}`} data-task-told="">{value}</code>
      {onCopy && (
        <IconButton size="sm" icon={isCopied ? <Check aria-hidden /> : <Copy aria-hidden />} aria-label={t('cloud.taskStarts.copy.of', { name: label })} onClick={onCopy} />
      )}
    </div>
  )
}

function Setting({ name, label, onChange, children }: { name: string; label: string; onChange?: () => void; children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div className="contents" data-task-setting={name}>
      <dt className="text-secondary">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-foreground @max-md:pb-1">
        <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
        {onChange && <Button variant="link" className="min-h-6 text-label-sm pointer-coarse:min-h-8" aria-label={t('cloud.taskStarts.changeOf', { name: label })} onClick={onChange} data-task-change={name}>{t('cloud.taskStarts.change')}</Button>}
      </dd>
    </div>
  )
}
