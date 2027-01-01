/**
 * RPO-10: which code a project document is about, at the top of its Links tab: the project's code as it is now, or a
 * release's. Whoever may edit the document chooses; everyone else reads the release's name. The links are checked again
 * right after, at the branch, tag or commit the release names (`specs.designDocs.setRelease`).
 *
 * Not shown for a document that can have none (a spec's), while the switch `specs.code_releases` is off for one without,
 * and in a project whose releases name no code. Somebody with a role on a part of the project (SGN-7) does not choose: the
 * releases are of no part.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DocumentLinkList } from '@nexgile/platform-client'
import { useFlag } from '../../shell/flags'
import { NotRead } from '../components/choices'
import type { SpecDocumentContext } from '../editor/registries'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { ReleaseCodeSelect } from '../releases/ReleaseCodeSelect'
import { useReleasesWithCode } from '../releases/with-code'
import { specsProblem } from '../specs-errors'
import { followCheck, loadLinks } from './links-store'

export function DocumentReleaseField({ ctx, list, client }: { ctx: Pick<SpecDocumentContext, 'orgId' | 'projectId' | 'documentId' | 'allowed' | 'shared' | 'part'>; list: Pick<DocumentLinkList, 'release' | 'check'>; client: Pick<SpecsClient, 'call'> }) {
  const { t } = useTranslation()
  const id = useId()
  const on = useFlag('specs.code_releases', ctx.orgId)
  const release = list.release ?? null
  const mayChoose = on && list.release !== undefined && !ctx.shared && !ctx.part && ctx.allowed.includes('document.edit')
  const releases = useReleasesWithCode(client, ctx.orgId, ctx.projectId, mayChoose)
  const [saving, setSaving] = useState<{ to: string | null } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  async function choose(releaseId: string | null) {
    if (saving) return
    setSaving({ to: releaseId })
    setProblem(null)
    try {
      await client.call('specs.designDocs.setRelease', { params: { orgId: ctx.orgId, documentId: ctx.documentId }, body: { releaseId } })
      const since = list.check.attemptedAt
      await loadLinks(client, ctx.orgId, ctx.documentId, true)
      // the check runs in a moment: its answer shows as soon as it is there
      void followCheck(client, ctx.orgId, ctx.documentId, since)
    } catch (error) {
      setProblem(specsProblem(error).key)
    } finally {
      setSaving(null)
    }
  }

  if (list.release === undefined) return null
  const offered = releases.items ?? []
  if (!mayChoose) return release && <p className="text-label-sm wrap-anywhere" data-document-release={release.id}>{t('specs.designDocs.release.about', { release: release.name })}</p>
  if (!release && offered.length === 0) return <NotRead choices={releases} />
  return (
    <div className="flex min-w-0 flex-col gap-1" data-document-release={release?.id ?? ''}>
      <ReleaseCodeSelect
        label={t('specs.designDocs.release.label')}
        today={t('specs.designDocs.release.today')}
        value={saving ? saving.to : (release?.id ?? null)}
        chosen={release}
        releases={offered}
        busy={saving !== null}
        describedBy={`${id}-hint`}
        onChange={(releaseId) => void choose(releaseId)}
      />
      <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{t(release ? 'specs.designDocs.release.hintRelease' : 'specs.designDocs.release.hintToday')}</p>
      <NotRead choices={releases} />
      {problem && <p className="text-label-sm" role="alert">{t(problem)}</p>}
    </div>
  )
}
