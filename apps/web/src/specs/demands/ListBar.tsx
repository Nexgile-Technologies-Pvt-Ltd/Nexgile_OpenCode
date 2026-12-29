/**
 * What the bar of one list of demands says on the new screens (SHL-6): its kind, how many demands it has, **Add a demand**, and
 * everything else that can be done with the list in the menu. What it was read from and whom it is for stands on one line under it.
 */
import { useTranslation } from 'react-i18next'
import { Building2, ClipboardList, Download, FilePlus2, Link2, ListPlus, Pencil, Trash2, UsersRound } from 'lucide-react'
import type { DemandList } from '@nexgile/platform-client'
import type { OwnInBar } from '../components/FrameBar'
import { OfficialText } from '../controls/parts'
import { ListBadges } from './ListOverview'
import { PeopleNames } from './ListPeople'
import { LIST_KIND_KEYS } from './model'

export type ListDialog = 'export' | 'edition' | 'change' | 'people' | 'delete' | 'leave' | 'add'

/** What this person can do with it. */
export interface ListRights {
  edit: boolean
  limit: boolean
  leave: boolean
  delete: boolean
  link: boolean
}

/** `listsHref`: the page with all lists. `onLinks` asks the agent for the requirements that cover its demands. */
export function useListInBar(list: DemandList, can: ListRights, listsHref: string, onOpen: (dialog: ListDialog) => void, onLinks: () => void): OwnInBar {
  const { t } = useTranslation()
  return {
    state: { label: t(LIST_KIND_KEYS[list.kind]) },
    fact: t('specs.demands.list.demands', { count: list.counts.listed }),
    action: can.edit && { id: 'add', label: t('specs.demands.add.button'), icon: ListPlus, primary: false, data: { 'data-demand-add': '' }, onSelect: () => onOpen('add') },
    entries: [
      { id: 'export', label: t('specs.demands.export.button'), icon: Download, data: { 'data-demands-export': '' }, onSelect: () => onOpen('export') },
      can.link && { id: 'links', label: t('specs.demands.agent.linksButton'), icon: Link2, data: { 'data-demands-agent-links': '' }, onSelect: onLinks },
      can.edit && { id: 'edition', label: t('specs.demands.edition.new'), icon: FilePlus2, data: { 'data-demand-edition': '' }, onSelect: () => onOpen('edition') },
      can.edit && { id: 'change', label: t('specs.demands.changeList.button'), icon: Pencil, data: { 'data-demand-list-change': '' }, onSelect: () => onOpen('change') },
      can.edit && can.limit && { id: 'people', label: t('specs.demands.people.button'), icon: UsersRound, data: { 'data-demand-list-people': '' }, onSelect: () => onOpen('people') },
      { id: 'lists', label: t('specs.demands.list.all'), icon: ClipboardList, href: listsHref, data: { 'data-demand-lists-back': '' } },
      can.leave && { id: 'leave', label: t('specs.controls.use.leave'), icon: Building2, data: { 'data-control-list-leave': '' }, onSelect: () => onOpen('leave') },
      can.delete && { id: 'delete', label: t('specs.demands.delete.button'), icon: Trash2, danger: true, data: { 'data-demand-list-delete': '' }, onSelect: () => onOpen('delete') },
    ],
  }
}

/** Under the bar: the files it was read from, the official text, the edition, whose list it is, and whom it is for. */
export function ListInShort({ list }: { list: DemandList }) {
  const { t } = useTranslation()
  const files = list.files.map((f) => f.name ?? t('specs.demands.files.hidden')).join(', ')
  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1 text-label-sm wrap-anywhere text-foreground/70" data-list-in-short="">
      <ListBadges list={list} withKind={false} />
      <p dir="auto">{files || t(list.sections.total === 0 ? 'specs.controls.list.noFile' : 'specs.demands.files.gone')}</p>
      <OfficialText list={list} />
      {list.people !== null && <p data-list-people-names={list.people.length}>{t('specs.demands.people.for')} <PeopleNames people={list.people} /></p>}
    </div>
  )
}
