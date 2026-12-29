/**
 * "Go on where you were" (SHL-4): the last four things that somebody opened in this browser (`recent.ts`), each with what it is
 * now and why it matters: it waits for their approval, somebody wrote to them in it, it is blocked. The list stays in the browser; the
 * server only says what these things are (`specs.projects.opened`), and leaves out what is gone or not theirs to see.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { BookOpen, File, FileText, Network, Puzzle, SquareKanban, type LucideIcon } from 'lucide-react'
import { PROJECT_HOME_LIMITS, type ProjectOpened, type ProjectOpenedDocument } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatNumber } from '../../format'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { STATUS_KEYS } from '../items/model'
import type { RecentEntry } from './recent'
import type { Translate } from './waits'

/** Entries of the list on the new home. */
export const GO_ON_SHOWN = 4
/** Asked about: some more than are shown, for those that are gone. */
const ASKED = GO_ON_SHOWN * 2

type DocumentKind = ProjectOpenedDocument['kind']

const KINDS: Readonly<Record<DocumentKind, { key: string; icon: LucideIcon }>> = {
  requirements: { key: 'specs.project.goOn.kind.requirements', icon: FileText },
  bugfix: { key: 'specs.project.goOn.kind.bugfix', icon: FileText },
  design: { key: 'specs.project.goOn.kind.design', icon: Network },
  system_design: { key: 'specs.project.goOn.kind.design', icon: Network },
  contract: { key: 'specs.project.goOn.kind.contract', icon: Network },
  tasks: { key: 'specs.project.goOn.kind.tasks', icon: FileText },
  product: { key: 'specs.project.goOn.kind.product', icon: FileText },
  steering: { key: 'specs.project.goOn.kind.steering', icon: FileText },
  skill: { key: 'specs.project.goOn.kind.skill', icon: Puzzle },
  knowledge: { key: 'specs.project.goOn.kind.knowledge', icon: BookOpen },
  feature: { key: 'specs.project.goOn.kind.feature', icon: Puzzle },
}

export interface GoOnEntry {
  id: string
  icon: LucideIcon
  /** The key of a work item, which stands in front of its name. */
  itemKey: string | null
  name: string
  /** Why it matters now, or its kind and when it was opened. */
  detail: string
  /** Something waits for the person there, or it is blocked. */
  isUrgent: boolean
  href: string
}

function documentEntry(entry: RecentEntry, found: ProjectOpenedDocument | undefined, t: Translate, when: string, locale: string): Omit<GoOnEntry, 'id' | 'href'> {
  if (!found) return { icon: FileText, itemKey: null, name: entry.label, detail: when, isUrgent: false }
  const { key, icon } = KINDS[found.kind] ?? { key: 'specs.project.continue.document', icon: FileText }
  const of = { icon, itemKey: null, name: found.specName ?? found.title }
  const count = (n: number) => ({ count: n, n: formatNumber(n, { locale }) })
  if (found.asksApproval) return { ...of, detail: t('specs.project.goOn.approval'), isUrgent: true }
  if (found.comments > 0) return { ...of, detail: t('specs.project.goOn.comments', count(found.comments)), isUrgent: true }
  if (found.suggestions > 0) return { ...of, detail: t('specs.project.goOn.suggestions', count(found.suggestions)), isUrgent: true }
  return { ...of, detail: t('specs.project.goOn.plain', { kind: t(key), when }), isUrgent: false }
}

/** The lines. `opened` null: the server was not asked yet, or could not say; then each is as this browser remembers it. */
export function goOnEntries(recents: readonly RecentEntry[], opened: ProjectOpened | null, t: Translate, now: number, locale: string): GoOnEntry[] {
  const entries = recents.slice(0, ASKED).flatMap((entry): GoOnEntry[] => {
    const when = relativeTime(new Date(entry.at).toISOString(), now, locale) ?? ''
    const { id, href } = entry
    if (entry.kind === 'document') {
      const found = opened?.documents.find((d) => d.documentId === id)
      return opened && !found ? [] : [{ id, href, ...documentEntry(entry, found, t, when, locale) }]
    }
    if (entry.kind === 'file') {
      const found = opened?.files.find((f) => f.fileId === id)
      if (opened && !found) return []
      return [{ id, href, icon: File, itemKey: null, name: found?.name ?? entry.label, detail: t('specs.project.goOn.plain', { kind: t('specs.project.goOn.kind.file'), when }), isUrgent: false }]
    }
    const found = opened?.workItems.find((i) => i.workItemId === id)
    if (opened && !found) return []
    if (!found) return [{ id, href, icon: SquareKanban, itemKey: null, name: entry.label, detail: when, isUrgent: false }]
    const isBlocked = found.status === 'blocked'
    const detail =
      isBlocked && found.blockedReason
        ? t('specs.project.goOn.blocked', { reason: found.blockedReason })
        : found.agentAtWork
          ? t('specs.project.goOn.agent')
          : t('specs.project.goOn.plain', { kind: t(STATUS_KEYS[found.status]), when })
    return [{ id, href, icon: SquareKanban, itemKey: found.key, name: found.title, detail, isUrgent: isBlocked }]
  })
  return entries.slice(0, GO_ON_SHOWN)
}

/**
 * What the last opened things are now, and where to begin for somebody who opened next to nothing; read again with `refresh`. A failed
 * question changes nothing. `isAsked`: it was answered, or failed.
 */
export function useOpened(client: SpecsClient, orgId: string, projectId: string, recents: readonly RecentEntry[], isOn: boolean): { opened: ProjectOpened | null; isAsked: boolean; refresh(): Promise<void> } {
  const [opened, setOpened] = useState<ProjectOpened | null>(null)
  const [isAsked, setIsAsked] = useState(false)
  const generation = useRef(0)
  const idsOf = (kind: RecentEntry['kind']) => recents.slice(0, Math.min(ASKED, PROJECT_HOME_LIMITS.opened)).flatMap((e) => (e.kind === kind ? [e.id] : [])).join(',')
  const [documents, workItems, files] = [idsOf('document'), idsOf('workItem'), idsOf('file')]
  const refresh = useCallback(async () => {
    if (!isOn) return
    const gen = ++generation.current
    try {
      const answer = await client.call('specs.projects.opened', { params: { orgId, projectId }, query: { documents, workItems, files } })
      if (gen === generation.current) setOpened(answer)
    } catch {
      // the list is there without it
    }
    if (gen === generation.current) setIsAsked(true)
  }, [client, orgId, projectId, documents, workItems, files, isOn])
  useEffect(() => {
    const answers = generation
    void refresh()
    return () => {
      answers.current++
    }
  }, [refresh])
  return { opened, isAsked, refresh }
}
