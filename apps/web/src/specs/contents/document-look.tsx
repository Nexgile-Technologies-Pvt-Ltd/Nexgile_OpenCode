/** PGE-4: how a row of the tree beside a document looks: the symbol of its kind, the number of a requirement, and what is open on it. */
import { BookOpen, Compass, Ellipsis, FileText, Folder, FolderOpen, Layers3, Network, type LucideIcon } from 'lucide-react'
import { CountChip } from '../components/CountChip'
import type { TreeNode, TreeRow } from './spec-tree'
import type { TreeLook } from './TreeRows'

const DOCUMENT_ICONS: Record<'product' | 'steering' | 'system_design', LucideIcon> = { product: BookOpen, steering: Compass, system_design: Network }
function iconOf(node: TreeNode, isExpanded: boolean): LucideIcon | null {
  if (node.kind === 'folder') return isExpanded ? FolderOpen : Folder
  if (node.kind === 'features') return Layers3
  if (node.kind === 'item') return node.item.document ? DOCUMENT_ICONS[node.item.document.kind] : FileText
  if (node.kind === 'feature') return FileText
  return node.kind === 'more' ? Ellipsis : null
}

type Translate = (key: string, values?: Record<string, unknown>) => string

/** What is open, in words: "3 open flags, 1 waits for you". */
function flagWords(t: Translate, { open, mine }: { open: number; mine: number }): string {
  if (open === 0) return ''
  const all = t('specs.tree.flags', { count: open })
  return mine > 0 ? t('specs.tree.flagsMine', { flags: all, count: mine }) : all
}

/** `isCounted`: false when what is open could not be counted. */
export function documentLook(t: Translate, { node, expanded }: TreeRow, isCounted: boolean): TreeLook {
  const { flags } = node
  const words = isCounted ? flagWords(t, flags) : ''
  const isMine = flags.mine > 0
  return {
    icon: iconOf(node, expanded),
    ...(node.kind === 'more' ? { title: t('specs.tree.more', { count: node.count }) } : {}),
    ...(node.kind === 'part' && node.part.number !== null ? { number: node.part.number } : {}),
    words,
    mark:
      words === '' ? null
      : node.kind === 'part' ? <span aria-hidden="true" title={words} className="tree-dot" data-mine={isMine ? '' : undefined} />
      : <CountChip count={flags.open} words={words} tone={isMine ? 'waiting' : 'quiet'} />,
  }
}
