/**
 * What the code editor and the canvas say about saving: what an earlier visit left, why the last save made no version, and the question
 * before a key or a password is kept for good.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { formatDateTime } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { reasonOf } from '../../shell/errors'
import { ShellLink } from '../../shell/ShellLink'
import { FOCUS, LINK } from '../changes/parts'
import { LINE } from '../layout'
import { LockedSave, type CopyOf } from '../locks/SaveCopy'
import { lockedOf, studioProblem } from '../studio-errors'
import type { CodeSnapshot } from './code-store'
import type { KeptDraft } from './kept-drafts'
import type { SecretLine } from './secrets'

/** A save waits this long for the check, which looks for keys and passwords. */
export const WAIT_FOR_CHECK_MS = 3_000
export const within = <T,>(promise: Promise<T>, ms: number): Promise<T | null> => new Promise((resolve) => {
  const timer = setTimeout(() => resolve(null), ms)
  void promise.then((value) => { clearTimeout(timer); resolve(value) })
})

export { LINE }

/** What was not saved in an earlier visit. */
export function KeptDrafts({ kept, onGoOn, onThrowAway }: { kept: readonly KeptDraft[]; onGoOn(draft: KeptDraft): void; onThrowAway(draft: KeptDraft): void }) {
  const { t } = useTranslation()
  const id = useId()
  return kept.map((draft, at) => (
    <div key={draft.id} className={`${LINE} bg-fill-selected`} data-kept-draft={draft.id}>
      <p id={`${id}-${at}`} className="min-w-0 flex-1 basis-72 wrap-anywhere">{t('studio.code.kept.about', { count: draft.changes.length, time: formatDateTime(new Date(draft.at).toISOString()), version: draft.base })}</p>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton aria-describedby={`${id}-${at}`} onClick={() => onGoOn(draft)}>{t('studio.code.kept.goOn')}</PrimaryButton>
        <SecondaryButton aria-describedby={`${id}-${at}`} onClick={() => onThrowAway(draft)}>{t('studio.code.kept.throwAway')}</SecondaryButton>
      </div>
    </div>
  ))
}

/** Why the last save made no version. `copy`: where a lock was the reason, the changes can become a project of their own. */
export function Refused({ code, versionsPath, copy, onOpen }: { code: CodeSnapshot; versionsPath: string; copy: CopyOf; onOpen(path: string, line?: number): void }) {
  const { t } = useTranslation()
  if (code.unreadable.length > 0) {
    return (
      <div className={`${LINE} flex-col items-stretch`} data-unreadable={code.unreadable.length}>
        <p className="font-medium text-destructive">{t('studio.code.unreadable', { count: code.unreadable.length })}</p>
        <ul role="list" className="flex min-w-0 flex-col gap-1.5">
          {code.unreadable.map(({ file, line, message }) => (
            <li key={file} className="min-w-0 wrap-anywhere">
              <button type="button" onClick={() => onOpen(file, line)} className={`max-w-full rounded-sm text-start font-mono text-accent underline-offset-2 hover:underline ${FOCUS}`}>{line === undefined ? file : t('studio.canvas.place', { file, line })}</button>
              {' '}<span dir="auto">{message}</span>
            </li>
          ))}
        </ul>
      </div>
    )
  }
  if (code.refused === null) return null
  if (reasonOf(code.refused) === 'same_place_changed') {
    return (
      <div className={LINE} data-code-conflict="">
        <p className="min-w-0 flex-1 basis-72 font-medium text-destructive">{t('studio.code.conflict')}</p>
        <ShellLink href={versionsPath} className={LINK}>{t('studio.code.compare')}</ShellLink>
      </div>
    )
  }
  // Without a change there is nothing left that a lock could hold back
  if (lockedOf(code.refused)) return code.changes.size > 0 ? <LockedSave refused={code.refused} copy={copy} /> : null
  const problem = studioProblem(code.refused)
  return problem.silent ? null : <div className={LINE} data-studio-problem={problem.key}><RequestError problem={problem} /></div>
}

/** The most lines that the question names. */
const MOST_NAMED = 10

/** A key or a password is about to be kept for good. */
export function SecretsDialog({ places, isSaving, onClose, onShow, onSave }: { places: readonly SecretLine[]; isSaving: boolean; onClose(): void; onShow(): void; onSave(): void }) {
  const { t } = useTranslation()
  return (
    <SettingsDialog
      name="save-secrets" title={t('studio.code.secrets.title')} busy={isSaving} onClose={onClose} onSubmit={onShow}
      description={<p>{t('studio.code.secrets.about', { count: places.length })}</p>}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={isSaving}>{t('studio.code.secrets.notNow')}</SecondaryButton>
          <SecondaryButton onClick={onSave} disabled={isSaving} data-save-secrets="">{t('studio.code.secrets.saveAnyway')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={isSaving}>{t('studio.code.secrets.show')}</PrimaryButton>
        </>
      }
    >
      <ul role="list" dir="ltr" className="flex min-w-0 flex-col gap-1 font-mono text-label-sm wrap-anywhere">
        {places.slice(0, MOST_NAMED).map(({ file, line }) => <li key={`${file}:${line}`} data-secret-line={line}>{t('studio.canvas.place', { file, line })}</li>)}
        {places.length > MOST_NAMED && <li>{t('studio.code.findings.more', { count: places.length - MOST_NAMED })}</li>}
      </ul>
    </SettingsDialog>
  )
}
