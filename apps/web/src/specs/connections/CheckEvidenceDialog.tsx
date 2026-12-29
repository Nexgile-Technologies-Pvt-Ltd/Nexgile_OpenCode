/**
 * **Check a file** (LNK-4): whether a file of evidence is still the one that was made. Its sum is worked out in the browser, and only
 * that is sent. A member asks it from the connections, a guest from the page of what is shared with them.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { EvidenceMade } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { hashInWorker } from '../../host/files/hash'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { useOneAction } from '../hooks/useOneAction'
import { evidenceProblem } from './evidence'

export interface CheckEvidenceDialogProps {
  /** Of what a file can be checked here. */
  intro: string
  /** What is said of a file that is none of them. */
  otherWords(name: string): string
  /** The file with this SHA-256, or null when none was made with it. */
  ask(sha256: string): Promise<EvidenceMade | null>
  locale: string
  onClose(): void
}

export function CheckEvidenceDialog({ intro, otherWords, ask, locale, onClose }: CheckEvidenceDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, setProblem, run } = useOneAction(evidenceProblem)
  const [found, setFound] = useState<{ name: string; made: EvidenceMade | null } | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const check = (file: File) =>
    run(async () => {
      let sha256: string
      try {
        sha256 = await hashInWorker(file)
      } catch {
        return setProblem({ key: 'specs.connections.evidence.check.unreadable' })
      }
      setFound({ name: file.name, made: await ask(sha256) })
    })
  return (
    <SettingsDialog
      name="evidence-check"
      title={t('specs.connections.evidence.check.title')}
      description={<p>{intro}</p>}
      busy={busy}
      onClose={onClose}
      actions={
        <>
          <SecondaryButton type="button" onClick={onClose} disabled={busy}>{t('specs.connections.evidence.check.close')}</SecondaryButton>
          <PrimaryButton type="button" onClick={() => input.current?.click()} disabled={busy} aria-busy={busy} data-evidence-choose="">
            {t(busy ? 'specs.connections.evidence.check.busy' : found ? 'specs.connections.evidence.check.another' : 'specs.connections.evidence.check.choose')}
          </PrimaryButton>
        </>
      }
    >
      <input
        ref={input}
        id={`${id}-file`}
        type="file"
        accept="application/pdf,.pdf"
        className="sr-only"
        tabIndex={-1}
        aria-label={t('specs.connections.evidence.check.choose')}
        onChange={(event) => {
          const file = event.target.files?.[0]
          // the same file can be chosen again, after somebody saved it anew
          event.target.value = ''
          if (!file) return
          setFound(null)
          void check(file)
        }}
        data-evidence-file=""
      />
      <div role="status" className="flex flex-col gap-2 text-label-sm" data-evidence-found={found ? (found.made ? 'same' : 'other') : ''}>
        {found && (found.made ? (
          <>
            <p><strong className="wrap-anywhere">{found.name}</strong></p>
            <p>{t('specs.connections.evidence.check.same', { name: found.made.madeBy ?? t('specs.comments.deletedUser'), at: formatDateTime(found.made.madeAt, { locale }) })}</p>
            <p>{t('specs.connections.evidence.check.number', { number: found.made.number })}</p>
          </>
        ) : (
          <Notice>
            <span className="wrap-anywhere">{otherWords(found.name)}</span>
          </Notice>
        ))}
      </div>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
