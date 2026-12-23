/**
 * **For whom is a source** (SRC-8, #911), changed by an Owner or Admin after it was connected: its files are there at once
 * for a project that is ticked, and gone at once from one that is not any more. Only the difference is sent.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeSource, KnowledgeSourceSharing, PlatformClient } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { projectsStore } from '../hooks/useSpecsProject'
import type { SpecsProblem } from '../specs-errors'
import { ProjectsChoice } from './ProjectsChoice'
import { sharingBody, sharingProblem, type SharingDraft } from './sharing-model'

export interface SharingDialogProps {
  source: Pick<KnowledgeSource, 'id' | 'name'>
  orgId: string
  client: Pick<PlatformClient, 'call'>
  /** `source` is null when nothing was changed. */
  onSaved(source: KnowledgeSource | null): void
  onClose(): void
}

export function SharingDialog({ source, orgId, client, onSaved, onClose }: SharingDialogProps) {
  const { t } = useTranslation()
  const [now, setNow] = useState<KnowledgeSourceSharing | null>(null)
  const [draft, setDraft] = useState<SharingDraft | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const content = useRef<HTMLDivElement>(null)
  const sourceId = source.id

  const read = useCallback(async () => {
    setProblem(null)
    try {
      const sharing = await client.call('specs.knowledgeShared.projects.get', { params: { orgId, sourceId } })
      setNow(sharing)
      setDraft({ only: sharing.only, projects: sharing.projects.map((p) => p.id) })
    } catch (error) {
      setProblem(sharingProblem(error))
    }
  }, [client, orgId, sourceId])
  useEffect(() => void read(), [read])
  // While it is read only the buttons below are there: the focus waits above, so the answers come next
  useEffect(() => content.current?.focus(), [])

  async function save() {
    if (!draft || !now || running.current) return
    const body = sharingBody(now, draft)
    if (!body) return onSaved(null)
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      onSaved((await client.call('specs.knowledgeShared.projects.change', { params: { orgId, sourceId }, body })).source)
    } catch (error) {
      setProblem(sharingProblem(error))
      setBusy(false)
      // it may be about a project that is not there any more
      void projectsStore(orgId, client).refresh()
    } finally {
      running.current = false
    }
  }

  const taken = now?.only === true && draft?.only === true && now.projects.some((p) => !draft.projects.includes(p.id))
  return (
    <SettingsDialog
      name="source-sharing"
      wide
      scrollBody
      title={t('specs.knowledge.sharing.dialog.title', { source: source.name })}
      description={<p>{t('specs.knowledge.sharing.dialog.help')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>
            {t('specs.knowledge.cancel')}
          </SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !draft} data-sharing-save="">
            {t(busy ? 'specs.knowledge.readers.dialog.saving' : 'specs.knowledge.readers.dialog.save')}
          </PrimaryButton>
        </>
      }
    >
      <div ref={content} tabIndex={-1} className="flex min-w-0 flex-col gap-3 outline-none">
        {!draft && !problem && <SkeletonRows rows={3} label={t('specs.knowledge.loading')} />}
        {draft && now && <ProjectsChoice draft={draft} orgId={orgId} client={client} busy={busy} shared={now.projects} onChange={setDraft} />}
        {now?.only === true && draft?.only === false && (
          <div data-sharing-opens="">
            <Notice>{t('specs.knowledge.sharing.dialog.opens')}</Notice>
          </div>
        )}
        {taken && (
          <p className="text-label-sm" data-sharing-takes="">
            {t('specs.knowledge.sharing.dialog.takes')}
          </p>
        )}
        <SpecsProblemNotice problem={problem} {...(draft ? {} : { onRetry: () => void read() })} />
      </div>
    </SettingsDialog>
  )
}
