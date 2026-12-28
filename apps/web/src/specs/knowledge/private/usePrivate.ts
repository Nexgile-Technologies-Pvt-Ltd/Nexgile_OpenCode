/**
 * KNW-3: what a person does with what only they see: takes a file that they just added for themselves, makes a private copy of one of the
 * project, and goes on after they published something. One at a time: a second press while the first is on its way does nothing.
 */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeFile, PlatformClient, PrivatePublished } from '@nexgile/platform-client'
import { ownDocPath } from '../../paths'
import type { SpecsProblem } from '../../specs-errors'
import type { KnowledgeTreeStore } from '../tree-store'
import { privateProblem } from './model'

export interface PrivateOptions {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  orgSlug: string
  projectId: string
  projectKey: string
  store: Pick<KnowledgeTreeStore, 'takeArea'>
  onSay(words: string): void
  onProblem(problem: SpecsProblem | null): void
  /** The file as it is now, under the address that it had. */
  onFile(file: KnowledgeFile): void
  /** There is something new to read. */
  onChanged(): void
  onShow(file: KnowledgeFile): void
  /** What was open is a page of the requirements now. */
  onGone(file: KnowledgeFile, path: string | null): void
}

export function usePrivate({ client, orgId, orgSlug, projectId, projectKey, store, onSay, onProblem, onFile, onChanged, onShow, onGone }: PrivateOptions) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const isBusy = useRef(false)

  async function once(work: () => Promise<void>): Promise<void> {
    if (isBusy.current) return
    isBusy.current = true
    setBusy(true)
    onProblem(null)
    try {
      await work()
    } catch (error) {
      const problem = privateProblem(error)
      onProblem(problem)
      onSay(t(problem.key, problem.values))
      onChanged()
    } finally {
      isBusy.current = false
      setBusy(false)
    }
  }

  return {
    busy,
    keep: (file: KnowledgeFile) =>
      once(async () => {
        const { file: kept } = await client.call('specs.knowledge.private.keep', { params: { orgId, fileId: file.id } })
        store.takeArea(kept.projectId!)
        onFile(kept)
        onSay(t('specs.knowledge.private.said.kept', { name: kept.name }))
      }),
    copy: (file: KnowledgeFile) =>
      once(async () => {
        const { file: copy } = await client.call('specs.knowledge.private.copy', { params: { orgId, projectId }, body: { fileId: file.id } })
        store.takeArea(copy.projectId!)
        onChanged()
        onSay(t('specs.knowledge.private.said.copied', { name: copy.name }))
        onShow(copy)
      }),
    async published(file: KnowledgeFile, { file: now, documentId }: PrivatePublished) {
      onSay(t('specs.knowledge.private.said.published', { name: now?.name ?? file.name }))
      if (now) return onFile(now)
      // it is published: a page that cannot be read now stands among the requirements all the same
      const page = documentId === null ? null : await client.call('specs.document.get', { params: { orgId, documentId } }).catch(() => null)
      onGone(file, page?.name ? ownDocPath(orgSlug, projectKey, { kind: page.kind, name: page.name }) : null)
    },
  }
}
