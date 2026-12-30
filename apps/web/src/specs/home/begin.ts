/**
 * "Where to begin" (QAL), beside what the person opened last (`opened.ts`): somebody who has opened next to nothing in the project, such as
 * a new colleague, reads what it is about, what changed last, which work nobody has and whom they can ask. The server says it only to them.
 */
import { FileText, SquareKanban, Users, type LucideIcon } from 'lucide-react'
import type { ProjectBegin, SpecProjectDetail } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatList, formatNumber } from '../../format'
import { projectDocPath, projectSettingsPath, specPath, untakenItemsPath } from '../paths'
import { seesLess } from '../permissions'
import type { HomePlace } from './home-model'
import type { Translate } from './waits'

export interface BeginEntry {
  id: string
  icon: LucideIcon
  name: string
  detail: string
  /** Null: the person has no page of it. */
  href: string | null
}

export interface BeginOf {
  place: HomePlace
  project: Pick<SpecProjectDetail, 'allowed' | 'guest' | 'areas'>
  /** What the person opened already, by id: it stands above. */
  opened: ReadonlySet<string>
  now: number
  locale: string
}

export function beginEntries(begin: ProjectBegin | undefined, { place: { orgSlug, projectKey }, project, opened, now, locale }: BeginOf, t: Translate): BeginEntry[] {
  if (!begin) return []
  const entries: BeginEntry[] = []
  for (const { documentId, name, title } of begin.about) {
    if (!opened.has(documentId)) entries.push({ id: documentId, icon: FileText, name: title, detail: t('specs.project.begin.about'), href: projectDocPath(orgSlug, projectKey, name) })
  }
  for (const { documentId, specSlug, kind, title, at } of begin.changed) {
    if (opened.has(documentId)) continue
    const when = relativeTime(at, now, locale) ?? ''
    entries.push({ id: documentId, icon: FileText, name: title, detail: t('specs.project.begin.changed', { kind: t(`specs.project.goOn.kind.${kind}`), when }), href: specPath(orgSlug, projectKey, specSlug, kind) })
  }
  if (begin.free > 0) {
    const words = { count: begin.free, n: formatNumber(begin.free, { locale }) }
    entries.push({ id: 'free', icon: SquareKanban, name: t('specs.project.begin.free', words), detail: t('specs.project.begin.take', words), href: untakenItemsPath(orgSlug, projectKey) })
  }
  if (begin.people.length > 0) {
    const names = formatList(begin.people, { locale })
    entries.push({ id: 'people', icon: Users, name: t('specs.project.begin.people', { count: begin.people.length, names }), detail: t('specs.project.begin.ask', { count: begin.people.length }), href: seesLess(project) ? null : projectSettingsPath(orgSlug, projectKey, 'members') })
  }
  return entries
}
