/** KNW-1: how a row of the tree of the knowledge files looks: the symbol of its kind, and one sign when it needs somebody, with its words. */
import { AudioLines, Clock, Cloud, CloudAlert, Ellipsis, FileText, Folder, FolderOpen, Image, KeyRound, LoaderCircle, Lock, Mail, MousePointerClick, PencilLine, Presentation, RotateCw, Sheet, TriangleAlert, UserSearch, type LucideIcon } from 'lucide-react'
import { isKnowledgeImageType, isKnowledgeRecordingType, KNOWLEDGE_TRANSCRIPT_CONTENT_TYPES, type KnowledgeFileNeed, type KnowledgeTreeItem } from '@nexgile/platform-client'
import type { TreeLook } from '../contents/TreeRows'
import { serverNow } from '../../server-clock'
import { connectedSources, connectionKey, phaseOf, phaseWords, type SourcePhase } from './sources-model'
import { MINE, type KnowledgeNode, type KnowledgeRow, type TreeSource } from './tree-model'

type Translate = (key: string, values?: Record<string, unknown>) => string

const SHEET = /spreadsheet|excel|csv/
const SLIDES = /presentation|powerpoint/
const MAIL = /rfc822|outlook/

/** What a meeting program wrote of a meeting. */
export const isTranscript = (contentType: string): boolean => KNOWLEDGE_TRANSCRIPT_CONTENT_TYPES.some((one) => one === contentType)

/** The symbol of a file's type. */
export function kindIcon({ kind, contentType }: Pick<KnowledgeTreeItem, 'kind' | 'contentType'>): LucideIcon {
  if (kind === 'folder') return Folder
  if (kind === 'page' || contentType === null) return FileText
  if (isKnowledgeRecordingType(contentType) || isTranscript(contentType)) return AudioLines
  if (isKnowledgeImageType(contentType)) return Image
  if (SHEET.test(contentType)) return Sheet
  if (SLIDES.test(contentType)) return Presentation
  return MAIL.test(contentType) ? Mail : FileText
}

/** Why a file needs somebody, in a few words, how many do (`counted`), and the sign that stands for them. */
export const NEEDS: Record<KnowledgeFileNeed, { words: string; counted: string; icon: LucideIcon; tone: 'bad' | 'wait' }> = {
  secret: { words: 'specs.knowledge.tree.needs.secret', counted: 'specs.knowledge.home.needs.secret', icon: KeyRound, tone: 'bad' },
  unread: { words: 'specs.knowledge.tree.needs.unread', counted: 'specs.knowledge.home.needs.unread', icon: TriangleAlert, tone: 'bad' },
  personal_data: { words: 'specs.knowledge.tree.needs.personalData', counted: 'specs.knowledge.home.needs.personalData', icon: UserSearch, tone: 'wait' },
  old: { words: 'specs.knowledge.tree.needs.old', counted: 'specs.knowledge.home.needs.old', icon: Clock, tone: 'wait' },
}

/** The states of a source in which it waits for somebody. */
const WAITING: ReadonlySet<SourcePhase> = new Set(['counted', 'changeCounted', 'countFailed', 'question', 'failed', 'paused', 'disconnected'])

/** How a connected source is, in words, and whether somebody has to do something about it. */
export function sourceSaid(t: Translate, from: TreeSource, now = serverNow()): { words: string; waits: boolean } {
  if (from.isShared) return { words: t('specs.knowledge.tree.shared'), waits: false }
  const [source] = connectedSources([from.source])
  if (!source) return { words: '', waits: false }
  const phase = phaseOf(source, now)
  return { words: t(connectionKey(source) ?? phaseWords(phase).key), waits: WAITING.has(phase) }
}

const Sign = ({ icon: Icon, words, tone }: { icon: LucideIcon; words: string; tone: 'bad' | 'wait' | 'quiet' }) => (
  <span className="tree-sign" data-tone={tone} title={words} data-tree-sign={tone}>
    <Icon aria-hidden="true" />
  </span>
)

function iconOf(node: KnowledgeNode, expanded: boolean): LucideIcon | null {
  switch (node.kind) {
    case 'group':
      return null
    case 'source':
      return Cloud
    case 'folder':
      return node.item.fileId ? kindIcon(node.item) : expanded ? FolderOpen : Folder
    case 'item':
      return kindIcon(node.item)
    case 'drawings':
      return expanded ? FolderOpen : Folder
    case 'drawing':
      return node.drawing.kind === 'slides' ? Presentation : MousePointerClick
    case 'more':
      return Ellipsis
    case 'failed':
      return RotateCw
    case 'waiting':
      return LoaderCircle
    case 'hidden':
    case 'notes':
      return Lock
  }
}

/** `isList`: the files stand without what holds them, so those that only the person sees have the lock themselves (KNW-3). */
export function knowledgeLook(t: Translate, { node, expanded }: KnowledgeRow, isList = false): TreeLook {
  const icon = iconOf(node, expanded)
  switch (node.kind) {
    case 'group':
    case 'drawings':
    case 'notes':
      return { icon }
    case 'drawing': {
      if (!node.drawing.isDraft) return { icon }
      const words = t('specs.drawings.draft.short')
      return { icon, words, mark: <Sign icon={PencilLine} words={words} tone="wait" /> }
    }
    case 'more':
      return { icon, title: node.left === null ? t('specs.knowledge.tree.more') : t('specs.knowledge.tree.moreLeft', { count: node.left }) }
    case 'failed':
      return { icon, title: t('specs.knowledge.tree.failed') }
    case 'waiting':
      return { icon, title: t('specs.knowledge.loading') }
    case 'hidden':
      return { icon, title: t('specs.knowledge.tree.hidden', { count: node.left ?? 0 }) }
    case 'source': {
      const { words, waits } = sourceSaid(t, node.from)
      return { icon, words, mark: waits ? <Sign icon={CloudAlert} words={words} tone="wait" /> : null }
    }
    default: {
      const { needs, status } = node.item
      if (needs) {
        const { words, icon: sign, tone } = NEEDS[needs]
        return { icon, words: t(words), mark: <Sign icon={sign} words={t(words)} tone={tone} /> }
      }
      if (status !== 'uploading' && status !== 'processing') {
        if (!isList || node.of !== MINE) return { icon }
        const words = t('specs.knowledge.mine.onlyYou')
        return { icon, words, mark: <Sign icon={Lock} words={words} tone="quiet" /> }
      }
      const words = t(status === 'uploading' ? 'specs.knowledge.tree.arriving' : 'specs.knowledge.tree.beingRead')
      return { icon, words, mark: <Sign icon={LoaderCircle} words={words} tone="quiet" /> }
    }
  }
}
