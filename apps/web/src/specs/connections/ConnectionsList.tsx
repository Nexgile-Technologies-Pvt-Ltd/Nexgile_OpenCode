/** The list of connections (LNK-2): the same things as the map, under a heading for each kind, for the keyboard, a screen reader, a phone and paper. */
import { useEffect, useRef } from 'react'
import { ChevronDown, ChevronRight, Plus } from 'lucide-react'
import type { ConnectionKind, OpenConnectionNode } from '@nexgile/platform-client'
import { GAP_KEYS, groupWords, isUnproved, KINDS_KEYS, lineWords, wholeTitle, type Gap, type ShownConnections, type WordsAt } from './connections-model'
import type { GapsAt, Maker } from './ConnectionsMap'
import { KIND_ICONS } from './kind-icons'

export interface ConnectionsListProps {
  shown: ShownConnections
  words: WordsAt
  /** The row that gets the focus: the person came back from it. */
  focus: string | null
  onOpen(node: OpenConnectionNode): void
  onUnfold(kind: ConnectionKind): void
  gaps: GapsAt
  /** The page of the thing itself does not name it again. */
  hasStart?: boolean
}

export function ConnectionsList({ shown, words, focus, onOpen, onUnfold, gaps, hasStart = true }: ConnectionsListProps) {
  const { t } = words
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (focus !== null) list.current?.querySelector<HTMLElement>(`[data-list-row="${CSS.escape(focus)}"]`)?.focus()
  }, [focus])
  return (
    <div ref={list} className="connections-list" data-connections-list={shown.count}>
      {hasStart && <Row node={shown.start} words={words} isStart onOpen={onOpen} />}
      {shown.groups.map((group) => {
        const said = groupWords(group, words)
        const Fold = group.isOpen ? ChevronDown : ChevronRight
        return (
          <section key={group.kind} aria-label={t(KINDS_KEYS[group.kind])} data-list-group={group.kind} data-list-count={group.count}>
            <h3>
              {group.isOpen === null ? said : (
                <button type="button" aria-expanded={group.isOpen} onClick={() => onUnfold(group.kind)} data-list-fold="">
                  <Fold aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180" data-print-hide="" />
                  {said}
                </button>
              )}
            </h3>
            {group.nodes.length > 0 && <ul>{group.nodes.map((node) => <li key={node.ref}><Row node={node} words={words} onOpen={onOpen} /></li>)}</ul>}
          </section>
        )
      })}
      {shown.gaps.length > 0 && (
        <section aria-label={t('specs.connections.gap.title')} data-list-gaps={shown.gaps.length}>
          <h3>{t('specs.connections.gap.title')}</h3>
          <ul>{shown.gaps.map((gap) => <li key={gap}><GapRow gap={gap} words={words} onMake={gaps.makerOf(gap)} isBusy={gaps.busy === gap} /></li>)}</ul>
        </section>
      )}
    </div>
  )
}

function GapRow({ gap, words: { t }, onMake, isBusy }: { gap: Gap; words: WordsAt; onMake: Maker | null; isBusy: boolean }) {
  const Icon = KIND_ICONS[gap]
  const missing = <><Icon aria-hidden="true" className="size-4 shrink-0" /><span>{t(GAP_KEYS[gap].missing)}</span></>
  if (!onMake) return <p className="connections-row connections-gap items-center" data-list-gap={gap}>{missing}</p>
  return (
    <button type="button" className="connections-row connections-gap items-center" onClick={(event) => onMake(event.currentTarget)} aria-busy={isBusy || undefined} data-list-gap={gap}>
      {missing}
      {/* the words of what it does are part of its name */}
      <span className="connections-gap-make ms-auto" data-print-hide=""><Plus aria-hidden="true" />{t(GAP_KEYS[gap].make)}</span>
    </button>
  )
}

function Row({ node, words, isStart = false, onOpen }: { node: OpenConnectionNode; words: WordsAt; isStart?: boolean; onOpen(node: OpenConnectionNode): void }) {
  const Icon = KIND_ICONS[node.kind]
  return (
    <button type="button" className="connections-row" onClick={() => onOpen(node)} aria-current={isStart ? 'true' : undefined} data-list-row={node.ref} data-unproved={isUnproved(node) ? '' : undefined}>
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span className="flex min-w-0 flex-col">
        <span className="connections-row-line">{lineWords(node, words)}</span>
        <span className="wrap-anywhere" dir="auto">{wholeTitle(node)}</span>
      </span>
    </button>
  )
}
