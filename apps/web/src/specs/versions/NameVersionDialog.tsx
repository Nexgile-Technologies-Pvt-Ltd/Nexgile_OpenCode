/**
 * Name current version (a `named` version of the document as it is now, `specs.versions.create` with an
 * Idempotency-Key, so a retry after a lost answer makes one version) and naming or renaming a version
 * (`specs.versions.rename`; an empty name removes it). 1 to 100 characters, unique in the document.
 */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { VERSION_LIMITS, type DocumentVersionSummary } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { useOpened } from '../../shell/opened'
import type { SpecsProblem } from '../specs-errors'
import { Submitter } from '../submission'
import { versionProblem, type VersionsClient } from './store'

export interface NameVersionDialogProps {
  client: VersionsClient
  orgId: string
  documentId: string
  /** The version to name or rename; absent: name the current state. */
  version?: Pick<DocumentVersionSummary, 'id' | 'name'>
  onClose(): void
  onDone(version: DocumentVersionSummary): void
}

export function NameVersionDialog({ client, orgId, documentId, version, onClose, onDone }: NameVersionDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const seen = useOpened({ name: version?.name ?? null })
  const [name, setName] = useState(version?.name ?? '')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const creating = useMemo(
    () => new Submitter<{ name: string }, DocumentVersionSummary>((body, idempotencyKey) => client.call('specs.versions.create', { params: { orgId, documentId }, body }, { idempotencyKey })),
    [client, orgId, documentId],
  )
  const trimmed = name.trim()
  const tooLong = trimmed.length > VERSION_LIMITS.nameChars
  const empty = trimmed === '' && !seen.opened.name

  async function submit() {
    if (busy || tooLong || empty) return
    setBusy(true)
    setProblem(null)
    try {
      if (version) {
        const updated = await seen.send((was) => client.call('specs.versions.rename', { params: { orgId, versionId: version.id }, body: { name: trimmed === '' ? null : trimmed, was } }))
        onDone(updated)
        return
      }
      const outcome = await creating.submit({ name: trimmed })
      if (outcome.kind === 'done') onDone(outcome.value)
      else if (outcome.kind === 'failed') setProblem(versionProblem(outcome.error))
    } catch (error) {
      setProblem(versionProblem(error))
    } finally {
      setBusy(false)
    }
  }

  const fieldError = tooLong ? t('specs.versions.name.tooLong', { max: VERSION_LIMITS.nameChars }) : problem?.field === 'name' ? t(problem.key, problem.values) : undefined
  return (
    <SettingsDialog
      name="name-version"
      title={t(!version ? 'specs.versions.name.title' : version.name ? 'specs.versions.name.renameTitle' : 'specs.versions.name.nameTitle')}
      description={version?.name ? t('specs.versions.name.renameDescription') : t('specs.versions.name.description')}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.versions.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || tooLong || empty} aria-disabled={busy || tooLong || empty} data-name-version-save="">
            {busy ? t('specs.versions.name.saving') : t('specs.versions.name.save')}
          </PrimaryButton>
        </>
      }
    >
      <TextField
        id={id}
        label={t('specs.versions.name.label')}
        hint={t('specs.versions.name.hint')}
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={VERSION_LIMITS.nameChars + 20}
        autoFocus
        error={fieldError}
        data-version-name-input=""
      />
      {problem && problem.field !== 'name' && <SpecsProblemNotice problem={problem} />}
    </SettingsDialog>
  )
}
