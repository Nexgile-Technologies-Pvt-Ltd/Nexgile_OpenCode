/** PGE-4: how a row of the tree beside a document looks: the symbol of its kind, the number of a requirement, and what is open on it. */
import type { ReactNode } from 'react'
import type { TFunction } from 'i18next'
import { BookOpen, Compass, Ellipsis, FilePen, FileText, Folder, FolderOpen, Layers3, Network, SquareDashed, type LucideIcon } from 'lucide-react'
import { formatNumber } from '../../format'
import { CountChip } from '../components/CountChip'
import { DepthMark } from '../components/DepthMark'
import { SuggestionsMark } from '../components/SuggestionsMark'
import { openWords } from '../depth/words'
import { countsWords } from '../features/in-depth/words'
import type { TreeNode, TreeRow } from './spec-tree'
import type { TreeLook } from './TreeRows'

const DOCUMENT_ICONS: Record<'product' | 'steering' | 'system_design', LucideIcon> = { product: BookOpen, steering: Compass, system_design: Network }
function iconOf(node: TreeNode, isExpanded: boolean): LucideIcon | null {
  if (node.kind === 'folder') return isExpanded ? FolderOpen : Folder
  if (node.kind === 'features') return Layers3
  if (node.kind === 'changes') return FilePen
  if (node.kind === 'place' && node.href !== null) return SquareDashed
  if (node.kind === 'place') return isExpanded ? FolderOpen : Folder
  if (node.kind === 'feature' && node.isGroup) return isExpanded ? FolderOpen : Folder
  if (node.kind === 'item') return node.item.document ? DOCUMENT_ICONS[node.item.document.kind] : FileText
  if (node.kind === 'feature') return FileText
  return node.kind === 'more' ? Ellipsis : null
}

/** What is open, in words: "3 open flags, 1 waits for you". */
function flagWords(t: TFunction, { open, mine }: { open: number; mine: number }): string {
  if (open === 0) return ''
  const all = t('specs.tree.flags', { count: open })
  return mine > 0 ? t('specs.tree.flagsMine', { flags: all, count: mine }) : all
}

/** Several of them leave a narrow tree no room for the name: they stand below it then (document-frame.css). One stands beside it. */
const Marks = ({ count, children }: { count: number; children: ReactNode }) => (count > 1 ? <span className="tree-marks">{children}</span> : children)

/** `isCounted`: false when what is open could not be counted. `below`: how much stands below it, in a long tree. */
export function documentLook(t: TFunction, { node, expanded }: TreeRow, isCounted: boolean, below = 0): TreeLook {
  const { flags, suggestions = 0, openCases = 0, depth } = node
  const words = isCounted ? flagWords(t, flags) : ''
  const isMine = flags.mine > 0
  const suggested = suggestions > 0 ? t('specs.tree.suggestions', { count: suggestions }) : ''
  // what is in a folder or below a feature says it itself: only its own page is complete here
  const isComplete = depth?.state === 'complete'
  const cases = openCases > 0 ? openWords(openCases, t) : isComplete ? t('specs.tree.complete') : ''
  // DGN-5: the place of a design, by its symbol and in words
  const empty = node.kind === 'place' && node.href !== null ? t('specs.tree.notWritten') : ''
  const inside = below > 0 ? t('specs.tree.inside', { number: formatNumber(below) }) : ''
  return {
    icon: iconOf(node, expanded),
    ...(node.kind === 'more' ? { title: t('specs.tree.more', { count: node.count }) } : {}),
    ...(empty === '' ? {} : { isEmpty: true, tip: `${node.title}: ${empty}` }),
    ...(node.kind === 'part' && node.part.number !== null ? { number: node.part.number } : {}),
    // the number on the row comes first, as somebody who speaks to their computer reads it
    words: [empty, inside, words, suggested, cases].filter(Boolean).join(', '),
    mark:
      words === '' && suggested === '' && inside === '' && cases === '' ? null
      : node.kind === 'part' ? <span aria-hidden="true" title={words} className="tree-dot" data-mine={isMine ? '' : undefined} />
      : (
          <Marks count={[cases, suggested, words, inside].filter(Boolean).length}>
            {cases !== '' && <DepthMark open={openCases} isComplete={isComplete} words={cases} more={depth ? countsWords(depth, t) : ''} />}
            {words !== '' || suggested !== '' ? <><SuggestionsMark count={suggestions} words={suggested} /><CountChip count={flags.open} words={words} tone={isMine ? 'waiting' : 'quiet'} /></> : null}
            {inside !== '' && <span aria-hidden="true" title={inside} className="shrink-0 text-label-sm text-muted-foreground tabular-nums" data-tree-inside={below}>{formatNumber(below)}</span>}
          </Marks>
        ),
  }
}
