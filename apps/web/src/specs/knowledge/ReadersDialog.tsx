/**
 * **Who can read the files of a source** (SRC-6, #908), changed by an Owner or Admin after it was connected: for the files
 * that are here and for those that come, at once.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeReadersResult, KnowledgeSource, PlatformClient } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { settingsNow } from '../../settings/merge-settings'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsProblem } from '../specs-errors'
import { readersBody, readersFault, readersOfBoth, readersProblem, systemOf, tellsReaders, withoutSourceRule, type ReadersDraft } from './readers-model'
import { ReadersChoice } from './ReadersChoice'
import { isLetGo, type ConnectedSource } from './sources-model'

export interface ReadersDialogProps {
  source: ConnectedSource
  orgId: string
  client: Pick<PlatformClient, 'call'>
  onSaved(source: KnowledgeSource): void
  onClose(): void
}

export function ReadersDialog({ source, orgId, client, onSaved, onClose }: ReadersDialogProps) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<ReadersDraft | null>(null)
  // what the draft is made from, as the server said it
  const [before, setBefore] = useState<KnowledgeReadersResult | null>(null)
  const [changedMeanwhile, setChangedMeanwhile] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [asked, setAsked] = useState(false)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const content = useRef<HTMLDivElement>(null)
  const params = { orgId, sourceId: source.id }
  const letGo = isLetGo(source)
  const notTold = !tellsReaders(source.kind)
  const alone = useOptionalCurrentOrg()?.personal === true

  const read = useCallback(async () => {
    setProblem(null)
    try {
      const now = await client.call('specs.knowledgeConnections.readers.get', { params: { orgId, sourceId: source.id } })
      setBefore(now)
      // Nobody can be asked at the source any more: the answers that are left start with the narrower one
      const draft: ReadersDraft = { rule: now.rule, people: now.people, sure: false }
      setDraft(letGo || notTold ? withoutSourceRule(draft, alone) : draft)
    } catch (error) {
      setProblem(readersProblem(error))
    }
  }, [client, orgId, source.id, letGo, notTold, alone])
  useEffect(() => void read(), [read])
  // While the answers are read only the buttons below them are there: the focus waits above, so the answers come next
  useEffect(() => content.current?.focus(), [])

  async function save() {
    if (!draft || !before || running.current) return
    if (readersFault(draft)) {
      setAsked(true)
      content.current?.querySelector<HTMLElement>('[data-person-input], [data-readers-sure]')?.focus()
      return
    }
    running.current = true
    setBusy(true)
    setProblem(null)
    setChangedMeanwhile(false)
    try {
      onSaved((await client.call('specs.knowledgeConnections.readers.set', { params, body: { ...readersBody(draft), expected: before } })).source)
    } catch (error) {
      const now = settingsNow<KnowledgeReadersResult>(error)
      if (now) {
        setDraft(readersOfBoth(draft, before, now))
        setBefore(now)
        setChangedMeanwhile(true)
      } else setProblem(readersProblem(error))
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  return (
    <SettingsDialog
      name="source-readers"
      wide
      scrollBody
      title={t('specs.knowledge.readers.dialog.title', { source: source.name })}
      description={<p>{t('specs.knowledge.readers.dialog.help')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>
            {t('specs.knowledge.cancel')}
          </SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !draft} data-readers-save="">
            {t(busy ? 'specs.knowledge.readers.dialog.saving' : 'specs.knowledge.readers.dialog.save')}
          </PrimaryButton>
        </>
      }
    >
      <div ref={content} tabIndex={-1} className="flex min-w-0 flex-col gap-3 outline-none">
        {!draft && !problem && <SkeletonRows rows={3} label={t('specs.knowledge.loading')} />}
        {draft && (
          <ReadersChoice draft={draft} orgId={orgId} projectId={source.projectId} shared={source.shared} system={systemOf(source.kind) ?? source.name} client={client} busy={busy} asked={asked} withoutSource={letGo} notTold={notTold} onChange={setDraft} />
        )}
        {changedMeanwhile && <Notice tone="info">{t('web.settings.changedMeanwhile')}</Notice>}
        <SpecsProblemNotice problem={problem} {...(draft ? {} : { onRetry: () => void read() })} />
      </div>
    </SettingsDialog>
  )
}
