/**
 * What the Recommended automations of a project's Automations page need (AUTO-2.2): the catalogue, **Add** with its first check and its
 * knowledge file, and what came of it. The page of before and the one of the new screens (LRN-1) both use it.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { createIdempotencyKey } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem } from '../specs-errors'
import { addRecommendedProblem, entryNeedsKnowledgeFile, loadKnowledgeFileOptions, type KnowledgeFileOption } from './model'
import type { AddProblem, RecommendedListState, RecommendedSectionProps } from './RecommendedParts'

export type RecommendedParts = Pick<RecommendedSectionProps, 'state' | 'knowledgeFiles' | 'knowledgeFailed' | 'onReadKnowledge' | 'adding' | 'problems' | 'added' | 'confirming' | 'onAdd' | 'onConfirm' | 'onCancelConfirm' | 'onRetry'>

/** `load` reads the project's automations again, after an Add. */
export function useRecommended(client: SpecsClient, orgId: string, projectId: string, load: () => Promise<void>): { parts: RecommendedParts; reload(): Promise<void> } {
  const [recommended, setRecommended] = useState<RecommendedListState>({ status: 'loading' })
  const [adding, setAdding] = useState<string | null>(null)
  const addingRef = useRef(false)
  const [problems, setProblems] = useState<Record<string, AddProblem>>({})
  const [added, setAdded] = useState<RecommendedSectionProps['added']>(null)
  // SYNC-1.2: the entry whose first check is being confirmed
  const [confirming, setConfirming] = useState<RecommendedSectionProps['confirming']>(null)
  // SYNC-5: the knowledge files an entry may check against, read once an entry the person may add asks for one
  const [knowledgeFiles, setKnowledgeFiles] = useState<KnowledgeFileOption[] | null>(null)
  const [knowledgeFailed, setKnowledgeFailed] = useState(false)
  const [knowledgeRound, setKnowledgeRound] = useState(0)
  const needsFiles = recommended.status === 'ready' && recommended.canManage && recommended.items.some((e) => entryNeedsKnowledgeFile(e) && e.added.length === 0)
  useEffect(() => {
    if (!needsFiles) return
    let live = true
    let isUnknown = false
    void loadKnowledgeFileOptions(client, orgId, projectId, () => (isUnknown = true)).then((files) => {
      if (!live) return
      setKnowledgeFiles(isUnknown ? null : (files ?? []))
      setKnowledgeFailed(isUnknown)
    })
    return () => {
      live = false
    }
  }, [needsFiles, knowledgeRound, client, orgId, projectId])
  const loadRecommended = useCallback(async () => {
    try {
      const answer = await client.call('specs.automations.recommended', { params: { orgId: orgId, projectId: projectId } })
      setRecommended({ status: 'ready', items: answer.items, canManage: answer.canManage })
    } catch (error) {
      setRecommended({ status: 'error', problem: specsProblem(error) })
    }
  }, [client, orgId, projectId])
  useEffect(() => {
    void loadRecommended()
  }, [loadRecommended])

  // Add: one at a time; the new automation is off, and the page says where to turn it on
  const add = async (entryId: string, repositoryId: string | null, firstRun = false, knowledgeFileId: string | null = null) => {
    if (addingRef.current) return
    // SYNC-5: an entry that checks against a knowledge file is not asked for without one
    const entry = recommended.status === 'ready' ? recommended.items.find((e) => e.id === entryId) : undefined
    if (entry && entryNeedsKnowledgeFile(entry) && !knowledgeFileId) {
      setAdded(null)
      setProblems((p) => ({ ...p, [entryId]: { key: 'specs.automations.recommended.errors.knowledgeFile', knowledgeFile: true, name: entry.name } }))
      return
    }
    addingRef.current = true
    setAdding(entryId)
    setAdded(null)
    const listed = recommended.status === 'ready' ? recommended.items : []
    const name = listed.find((e) => e.id === entryId)?.name
    // this entry's last problem goes, and those of entries no longer listed (said once, above the list)
    setProblems((p) => Object.fromEntries(Object.entries(p).filter(([id]) => id !== entryId && listed.some((e) => e.id === id))))
    try {
      const answer = await client.call(
        'specs.automations.addRecommended',
        { params: { orgId: orgId, projectId: projectId, entryId }, body: { ...(repositoryId ? { repositoryId } : {}), ...(firstRun ? { firstRun: true } : {}), ...(knowledgeFileId ? { knowledgeFileId } : {}) } },
        { idempotencyKey: createIdempotencyKey() },
      )
      const run = answer.firstRun
      setAdded({
        automationId: answer.automation.id,
        name: answer.automation.name,
        ...(firstRun ? { firstRun: run ? { runId: run.id, skipped: run.status === 'skipped' } : null } : {}),
      })
      setConfirming(null)
      await Promise.all([load(), loadRecommended()])
    } catch (error) {
      const found = addRecommendedProblem(error)
      setProblems((p) => ({ ...p, [entryId]: { ...found, ...(name !== undefined ? { name } : {}) } }))
      // the question goes with a refusal, which is said under the entry; Add asks again
      setConfirming(null)
      // the project has it already, or the app no longer offers it: show the lists as they are now
      if (found.automationId || found.offered === false) await Promise.all([load(), loadRecommended()])
    } finally {
      addingRef.current = false
      setAdding(null)
    }
  }

  return {
    parts: {
      state: recommended,
      knowledgeFiles,
      knowledgeFailed,
      onReadKnowledge: () => setKnowledgeRound((n) => n + 1),
      adding,
      problems,
      added,
      confirming,
      onAdd: (entryId, repositoryId, firstRun, knowledgeFileId) => void add(entryId, repositoryId, firstRun, knowledgeFileId ?? null),
      onConfirm: (entryId, repositoryId) => {
        setAdded(null)
        setConfirming({ entryId, repositoryId })
      },
      onCancelConfirm: () => setConfirming(null),
      onRetry: () => void loadRecommended(),
    },
    reload: loadRecommended,
  }
}
