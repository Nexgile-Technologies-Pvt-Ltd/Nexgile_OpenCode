/**
 * The dialogs about a release that is there (SCP-4): **Freeze** a planned one (with what is open in it now), **Delete**
 * with a reason (Owners), and **What stops a freeze**, the project's own rule for each warning.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, RELEASE_LIMITS, RELEASE_WARNINGS, type Release, type ReleaseAnswer, type ReleaseCheck, type ReleasePolicy } from '@nexgile/platform-client'
import { unlessGone } from '../specs-errors'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { saveSettings } from '../../settings/merge-settings'
import { SpecsProblemNotice } from '../components/parts'
import { useOneAction } from '../hooks/useOneAction'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { POLICY_KEYS, releaseProblem, type ReleaseProblem } from './model'
import { CheckResult, REF_KEYS } from './ReleaseForm'

const useAction = () => useOneAction(releaseProblem)

/** What the Git hosts do not have of the code that is named: a frozen release keeps a typing mistake for good. It stops nothing. */
export function CodeMissing({ missing }: { missing: NonNullable<ReleaseCheck['codeMissing']> }) {
  const { t } = useTranslation()
  if (missing.length === 0) return null
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border bg-sunken p-3 text-label-sm" role="status" data-release-code-missing={missing.length}>
      <p className="font-medium">{t('specs.releases.check.codeMissing')}</p>
      <ul className="flex list-disc flex-col gap-1 pl-5">
        {missing.map((m) => <li key={m.repositoryId} className="wrap-anywhere">{t('specs.releases.check.codePlace', { repository: m.fullName, kind: t(REF_KEYS[m.refType]), ref: m.ref })}</li>)}
      </ul>
    </div>
  )
}

export function FreezeDialog({ orgId, projectId, client, release, onClose, onFrozen }: { orgId: string; projectId: string; client: SpecsClient; release: Release; onClose(): void; onFrozen(answer: ReleaseAnswer): void }) {
  const { t } = useTranslation()
  const { busy, problem, run } = useAction()
  const [check, setCheck] = useState<{ value: ReleaseCheck | null; problem: ReleaseProblem | null }>({ value: null, problem: null })
  // the same key for a retry of this dialog: an answer that got lost froze it once
  const [key] = useState(createIdempotencyKey)
  useEffect(() => {
    let live = true
    const code = release.repositories.flatMap(({ repositoryId, refType, ref }) => (repositoryId ? [{ repositoryId, refType, ref }] : []))
    client.call('specs.releases.check', { params: { orgId, projectId }, body: { scope: release.scope, ...(code.length > 0 && { repositories: code }) } }).then(
      (value) => live && setCheck({ value, problem: null }),
      (error) => live && setCheck({ value: null, problem: releaseProblem(error) }),
    )
    return () => {
      live = false
    }
  }, [client, orgId, projectId, release.repositories, release.scope])
  const checking = check.value === null && check.problem === null
  // a freeze cannot be taken back: first what is open in it
  const stopped = checking || (check.value?.blockedBy.length ?? 0) > 0 || check.value?.documents === 0
  return (
    <SettingsDialog
      name="freeze-release"
      title={t('specs.releases.freeze.title', { name: release.name })}
      description={<p>{t('specs.releases.freeze.intro')}</p>}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={() => {
        if (!stopped) void run(async () => onFrozen(await client.call('specs.releases.freeze', { params: { orgId, releaseId: release.id }, body: { version: release.version } }, { idempotencyKey: key })))
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || stopped} aria-disabled={busy || stopped} data-release-freeze-confirm="">{busy ? t('specs.releases.freeze.busy') : t('specs.releases.freeze.confirm')}</PrimaryButton>
        </>
      }
    >
      <CheckResult check={check.value} problem={check.problem} checking={checking} />
      <CodeMissing missing={check.value?.codeMissing ?? []} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** `onStale`: the release is not as this dialog says any more; the page reads it again, and the dialog then says what goes now. */
export function DeleteReleaseDialog({ orgId, client, release, onStale, onClose, onDeleted }: { orgId: string; client: SpecsClient; release: Release; onStale?(): void; onClose(): void; onDeleted(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useAction()
  const [reason, setReason] = useState('')
  const [touched, setTouched] = useState(false)
  const text = reason.trim()
  const fault = text === '' ? t('specs.releases.delete.reasonMissing') : text.length > RELEASE_LIMITS.reasonChars ? t('specs.releases.delete.reasonTooLong', { max: RELEASE_LIMITS.reasonChars }) : null
  return (
    <SettingsDialog
      name="delete-release"
      title={t('specs.releases.delete.title', { name: release.name })}
      description={<p>{t(release.state === 'frozen' ? 'specs.releases.delete.frozenIntro' : 'specs.releases.delete.plannedIntro')}</p>}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (fault) {
          document.getElementById(id)?.focus()
          return
        }
        void run(async () => {
          await unlessGone(client.call('specs.releases.delete', { params: { orgId, releaseId: release.id }, body: { reason: text, state: release.state } })).catch((error: unknown) => {
            if (releaseProblem(error).stale) onStale?.()
            throw error
          })
          onDeleted()
        })
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <DangerButton type="submit" disabled={busy} aria-disabled={busy} data-release-delete-confirm="">{busy ? t('specs.releases.delete.busy') : t('specs.releases.delete.confirm')}</DangerButton>
        </>
      }
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-label-sm font-medium">{t('specs.releases.delete.reason')}</label>
        <textarea id={id} rows={3} autoFocus value={reason} disabled={busy} aria-invalid={touched && fault ? true : undefined} aria-describedby={touched && fault ? `${id}-fault` : undefined} onChange={(event) => setReason(event.target.value)} className={`rounded-md border bg-background px-2 py-1.5 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${touched && fault ? 'border-destructive' : 'border-[color:var(--border-control)]'}`} data-release-delete-reason="" />
        {touched && fault && <p id={`${id}-fault`} className="text-label-sm text-destructive">{fault}</p>}
      </div>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function PolicyDialog({ orgId, projectId, client, policy, onClose, onSaved }: { orgId: string; projectId: string; client: SpecsClient; policy: ReleasePolicy; onClose(): void; onSaved(policy: ReleasePolicy): void }) {
  const { t } = useTranslation()
  const { busy, problem, run } = useAction()
  // what the changes are made from: the page behind may read newer ones meanwhile
  const [before] = useState(policy)
  const [values, setValues] = useState(policy)
  return (
    <SettingsDialog
      name="release-policy"
      title={t('specs.releases.policy.title')}
      description={<p>{t('specs.releases.policy.intro')}</p>}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={() => void run(async () => onSaved(await saveSettings(values, before, (next, expected) => client.call('specs.releases.setPolicy', { params: { orgId, projectId }, body: { ...next, expected } }))))}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-release-policy-save="">{busy ? t('specs.releases.form.saving') : t('specs.releases.form.save')}</PrimaryButton>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {RELEASE_WARNINGS.map((w) => (
          <label key={w} className="flex min-w-0 items-start gap-2 text-label-sm">
            <input type="checkbox" className="mt-1 size-4 shrink-0" checked={values[w] === 'stop'} disabled={busy} onChange={(event) => setValues((v) => ({ ...v, [w]: event.target.checked ? 'stop' : 'warn' }))} data-release-policy={w} />
            <span className="min-w-0">{t(POLICY_KEYS[w])}</span>
          </label>
        ))}
      </div>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
