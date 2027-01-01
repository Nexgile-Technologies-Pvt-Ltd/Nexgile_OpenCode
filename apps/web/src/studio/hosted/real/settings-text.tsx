/** The customer's own part of the settings of a hosted Runtime (RDY-6): the text, and the secrets that it names. Nobody gets the value of a secret back. */
import { useCallback, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_HOSTED_LIMITS as L, StudioHostedSecretName, type StudioHosted, type StudioHostedSettings } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { LoadingRows } from '../../../shell/LoadingState'
import { Problem } from '../../changes/parts'
import { useRead } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import type { ProblemOf } from '../../meanwhile'
import { useOnce } from '../../once'
import { FIELD, LABEL, SUMMARY, useStep } from '../../release/parts'
import { isGroup, keepUnsent, unsentOf } from '../../unsent'
import { Refused } from './form'
import { hostedProblem, isChanged } from './words'

const problemOf: ProblemOf = (_, error) => hostedProblem(error)
/** By name: the new value, or null for one that goes. */
type Changes = Readonly<Record<string, string | null>>

export function SecretLines({ names, changes, busy, onChange }: { names: readonly string[]; changes: Changes; busy: boolean; onChange(next: Changes): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [name, setName] = useState('')
  const [value, setValue] = useState('')
  const [wrong, setWrong] = useState<{ name?: string; value?: string }>({})
  const all = [...new Set([...names, ...Object.keys(changes)])].sort()
  const without = (one: string): Changes => Object.fromEntries(Object.entries(changes).filter(([each]) => each !== one))
  const add = () => {
    const wanted = name.trim()
    const found = { ...(!StudioHostedSecretName.safeParse(wanted).success && { name: t('studio.hosted.settings.nameWrong') }), ...(value === '' && { value: t('studio.hosted.settings.valueMissing') }) }
    setWrong(found)
    if (found.name || found.value) return document.getElementById(`${id}-${found.name ? 'name' : 'value'}`)?.focus()
    onChange({ ...changes, [wanted]: value })
    setName('')
    setValue('')
    document.getElementById(`${id}-name`)?.focus()
  }
  return (
    <div role="group" aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-3 border-t border-border pt-3">
      <h3 id={`${id}-title`} className="text-label font-semibold">{t('studio.hosted.settings.secrets')}</h3>
      <p className="text-label-sm text-secondary">{t('studio.hosted.settings.secretsText')}</p>
      {all.length > 0 && (
        <ul role="list" aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
          {all.map((one) => {
            const change = changes[one]
            const isThere = names.includes(one)
            const says = change === null ? 'studio.hosted.settings.goes' : change === undefined ? 'studio.hosted.settings.there' : isThere ? 'studio.hosted.settings.newValue' : 'studio.hosted.settings.isNew'
            return (
              <li key={one} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-label-sm" data-hosted-secret-name={one}>
                <span className="min-w-0 flex-1 basis-40 font-mono wrap-anywhere">{one}</span>
                <span className="text-secondary">{t(says)}</span>
                {change === undefined
                  ? <SecondaryButton disabled={busy} onClick={() => onChange({ ...changes, [one]: null })} className="!px-2.5 !text-label-sm" aria-label={t('studio.hosted.settings.removeOf', { name: one })}>{t('common.remove')}</SecondaryButton>
                  : <SecondaryButton disabled={busy} onClick={() => onChange(without(one))} className="!px-2.5 !text-label-sm" aria-label={t('studio.hosted.settings.undoOf', { name: one })}>{t('studio.hosted.settings.undo')}</SecondaryButton>}
              </li>
            )
          })}
        </ul>
      )}
      <div className="flex min-w-0 flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 basis-48"><TextField id={`${id}-name`} label={t('studio.hosted.settings.name')} value={name} maxLength={64} disabled={busy} error={wrong.name} autoComplete="off" spellCheck={false} autoCapitalize="characters" className="w-full font-mono" onChange={(event) => { setName(event.target.value); setWrong({}) }} /></div>
        <div className="min-w-0 flex-1 basis-48"><TextField id={`${id}-value`} type="password" label={t('studio.hosted.settings.value')} value={value} maxLength={L.secretValue} disabled={busy} error={wrong.value} autoComplete="new-password" className="w-full" onChange={(event) => { setValue(event.target.value); setWrong({}) }} /></div>
        <SecondaryButton onClick={add} disabled={busy} className="mt-6 min-h-9" data-hosted-action="addSecret">{t('studio.hosted.settings.add')}</SecondaryButton>
      </div>
    </div>
  )
}

/** A text that was typed and not saved, and what it was written over. */
const isKept = (kept: unknown): kept is { edits: number; text: string } => isGroup(kept) && typeof kept.edits === 'number' && typeof kept.text === 'string'

function Form({ client, orgId, hosted, first, onSaved, onClose }: { client: StudioClient; orgId: string; hosted: StudioHosted; first: StudioHostedSettings; onSaved(): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  /** As they stand there now. Somebody else may change them while this form is open, or before the person has signed in again: then both texts are shown, and the next press writes over theirs knowingly. */
  const [settings, setSettings] = useState(first)
  // a text that was refused comes back to be repaired
  const before = first.refusedText ?? first.text
  const place = `hosted.settings.${hosted.id}`
  const [{ edits: since, text: typed }] = useState(() => unsentOf(place, isKept) ?? { edits: first.edits, text: before })
  const [text, setText] = useState(typed)
  const type = (next: string) => {
    keepUnsent(place, next === before ? null : { edits: since, text: next })
    setText(next)
  }
  const [changes, setChanges] = useState<Changes>({})
  const { busy, error, run } = useStep(undefined, problemOf)
  const once = useOnce()
  const close = () => { keepUnsent(place, null); onClose() }
  const send = () => void run('save', async () => {
    try {
      const body = { text, secrets: { ...changes } }
      await once(body, (idempotencyKey, was) => client.call('studio.hosted.setSettings', { params: { orgId }, body: { was, ...body } }, { idempotencyKey }), settings.edits)
    } catch (caught) {
      if (isChanged(caught)) await client.call('studio.hosted.settings', { params: { orgId } }).then(setSettings, () => {})
      throw caught
    }
    keepUnsent(place, null)
    onSaved()
    onClose()
  })
  return (
    <SettingsDialog
      name="hosted-settings" title={t('studio.hosted.settings.title')} wide="xl" scrollBody busy={busy !== null} onClose={close} onSubmit={send}
      actions={<><SecondaryButton onClick={close} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null || text.trim() === ''}>{busy ? t('studio.hosted.settings.asks') : t('common.save')}</PrimaryButton></>}
    >
      <p className="text-label-sm">{t('studio.hosted.settings.text')}</p>
      {settings.refusedText !== null && (
        <Notice>
          <span className="block font-medium" data-hosted-refused={hosted.refused.length}>{t('studio.hosted.settings.wasRefused')}</span>
          <ul role="list" className="mt-1 flex min-w-0 list-disc flex-col gap-1 ps-4">{hosted.refused.map(({ field, message }, i) => <li key={i} className="wrap-anywhere"><span className="font-mono">{field}</span> {message}</li>)}</ul>
        </Notice>
      )}
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-text`} className={LABEL}>{t('studio.hosted.settings.label')}</label>
        <textarea id={`${id}-text`} value={text} onChange={(event) => type(event.target.value)} maxLength={L.settings} rows={16} disabled={busy !== null} spellCheck={false} autoCapitalize="none" autoComplete="off" dir="ltr" className={`${FIELD} w-full py-2 font-mono !text-label-sm`} data-hosted-text="" />
      </div>
      <SecretLines names={settings.secrets} changes={changes} busy={busy !== null} onChange={setChanges} />
      {settings.edits !== since && (
        <details open className="min-w-0" data-hosted-theirs="">
          <summary className={SUMMARY}>{t('studio.hosted.settings.theirs')}</summary>
          <pre dir="ltr" tabIndex={0} className="mt-2 max-h-64 overflow-auto rounded-md border border-border bg-sunken p-3 font-mono text-label-sm whitespace-pre-wrap wrap-anywhere">{settings.text}</pre>
        </details>
      )}
      <Refused error={error} />
    </SettingsDialog>
  )
}

export function HostedSettingsDialog({ client, orgId, hosted, onSaved, onClose }: { client: StudioClient; orgId: string; hosted: StudioHosted; onSaved(): void; onClose(): void }) {
  const { t } = useTranslation()
  const read = useCallback((signal: AbortSignal) => client.call('studio.hosted.settings', { params: { orgId } }, { signal }), [client, orgId])
  const { value, error, reading, again } = useRead(read)
  if (value) return <Form client={client} orgId={orgId} hosted={hosted} first={value} onSaved={onSaved} onClose={onClose} />
  return (
    <SettingsDialog name="hosted-settings" title={t('studio.hosted.settings.title')} wide="xl" onClose={onClose} actions={<SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton>}>
      {error !== null ? <Problem error={error} onRetry={again} reading={reading} /> : <LoadingRows label={t('studio.hosted.settings.reading')} />}
    </SettingsDialog>
  )
}
