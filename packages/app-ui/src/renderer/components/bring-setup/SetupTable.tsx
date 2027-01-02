/**
 * The table of **Bring your setup** (CLI-9): one line for each kind of thing that was found, what it becomes here, and what to look at. A line opens to its
 * entries, each with its own tick, its files and its reasons.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import type { SetupItem, SetupLook } from '@nexgile/shared/setup-import/types'
import { useMoreLines } from '@nexgile/ui/page-search'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { canTake, groupItems, highlightsOf, isTicked, keysOf, matches, type Highlight, type SetupGroup } from './groups'
import { becomesText, highlightText, kindTitle, namesText, noteText, stateText, titleOf, toolName, type NoteWords } from './words'

const W = 'settings.bringSetup'
/** Entries of an open line that are shown at once */
const AT_ONCE = 100
const COLUMNS = '@min-[600px]:grid @min-[600px]:grid-cols-[2.75rem_minmax(0,1.35fr)_minmax(0,1.1fr)_minmax(0,1fr)] @min-[600px]:gap-x-4'

export interface SetupTableProps {
  look: SetupLook
  /** A cloud workspace: what is not in the repository is for everybody there */
  isShared: boolean
  words: string
  changed: ReadonlyMap<string, boolean>
  typedKeys: ReadonlyMap<string, readonly unknown[]>
  mayTake: (item: SetupItem) => boolean
  isBusy: boolean
  onTick: (items: readonly SetupItem[], isOn: boolean) => void
  onRead: (items: readonly SetupItem[]) => void
  onEnterKeys: (items: readonly SetupItem[]) => void
  noteWords: NoteWords
}

export function SetupTable(props: SetupTableProps) {
  const { t } = useTranslation()
  const { look, words } = props
  const isSearching = words.trim() !== ''
  const { groups, here, left } = React.useMemo(() => groupItems(isSearching ? look.items.filter(item => matches(item, words.trim())) : look.items), [look, isSearching, words])

  if (!groups.length && !here.length && !left.length) return <p className="px-4 py-6 text-center text-label text-secondary" role="status">{t(`${W}.noMatch`)}</p>
  return (
    <div data-testid="setup-table">
      <div aria-hidden className={cn('hidden border-b border-separator px-4 py-2.5 text-label-sm text-secondary', COLUMNS)}>
        <span />
        <span>{t(`${W}.columns.found`)}</span>
        <span>{t(`${W}.columns.becomes`)}</span>
        <span>{t(`${W}.columns.look`)}</span>
      </div>
      <ul className="divide-y divide-separator">
        {groups.map(group => <GroupRow key={group.id} {...props} group={group} isOpenBySearch={isSearching} />)}
        {here.length > 0 && <QuietRow {...props} id="here" title={t(`${W}.here`, { count: here.length })} becomes={t(`${W}.hereText`)} items={here} isOpenBySearch={isSearching} />}
        {left.map(({ reason, items }) => (
          <QuietRow
            key={reason} {...props} id={reason} title={namesText(t, items, 3)} becomes={t(`${W}.leftOut`)} items={items} isOpenBySearch={isSearching}
            // One sentence for all of them; what differs stands beside each one
            reason={items.length === 1 || !Object.keys(items[0]!.notes[0]?.params ?? {}).length ? noteText(t, items[0]!.notes[0]!, props.noteWords) : undefined}
          />
        ))}
      </ul>
    </div>
  )
}

function useOpen(isOpenBySearch: boolean): [boolean, () => void] {
  const [isOpen, setOpen] = React.useState(false)
  return [isOpen || isOpenBySearch, () => setOpen(before => !before)]
}

function GroupRow({ group, isOpenBySearch, ...props }: SetupTableProps & { group: SetupGroup; isOpenBySearch: boolean }) {
  const { t } = useTranslation()
  const [isOpen, toggle] = useOpen(isOpenBySearch)
  const { items, takeable } = group
  const allowed = takeable.filter(props.mayTake)
  const on = allowed.filter(item => isTicked(item, props.changed))
  const title = kindTitle(t, group.kind, items.length)
  const keys = keysOf(items)
  const typed = items.reduce((sum, item) => sum + (props.typedKeys.get(item.id)?.length ?? 0), 0)
  const running = items.filter(item => canTake(item) && item.isOff && item.text && item.kind !== 'source')
  const listId = React.useId()
  return (
    <li data-testid={`setup-group-${group.kind}-${group.scope}`}>
      <div className={cn('relative px-4 py-3 @max-[600px]:pl-16', COLUMNS)}>
        <div className="@max-[600px]:absolute @max-[600px]:top-3 @max-[600px]:left-4">
          {takeable.length > 0 && (
            <Switch
              checked={on.length > 0}
              disabled={!allowed.length || props.isBusy}
              aria-label={t(`${W}.switchLabel`, { what: `${title}, ${becomesText(t, group, props.isShared)}` })}
              // On again as it was offered; what was not ticked at the start stays a choice of its own, unless there is nothing else
              onCheckedChange={isOn => props.onTick(isOn ? (allowed.some(item => item.isTicked) ? allowed.filter(item => item.isTicked) : allowed) : allowed, isOn)}
            />
          )}
        </div>
        <div className="min-w-0">
          <button type="button" className="group flex max-w-full items-start gap-1.5 rounded-xs text-left" aria-expanded={isOpen} aria-controls={isOpen ? listId : undefined} onClick={toggle}>
            <span className="min-w-0 text-label font-semibold text-foreground">{title}</span>
            <ChevronRight aria-hidden className={cn('mt-0.5 size-4 shrink-0 text-tertiary transition-transform duration-micro group-hover:text-foreground', isOpen && 'rotate-90')} />
          </button>
          {!isOpen && <p className="mt-0.5 text-label-sm text-secondary [overflow-wrap:anywhere]">{namesText(t, items)}</p>}
        </div>
        <p className="min-w-0 text-label text-foreground [overflow-wrap:anywhere] @max-[600px]:mt-1">{becomesText(t, group, props.isShared)}</p>
        <div className="flex min-w-0 flex-wrap items-start gap-1.5 @max-[600px]:mt-1.5">
          {highlightsOf(group).map(highlight => <Mark key={highlight.kind} highlight={highlight} text={highlightText(t, highlight, props.noteWords)} />)}
          {keys > 0 && allowed.length > 0 && (
            <Button size="sm" variant="secondary" onClick={() => props.onEnterKeys(items)}>
              {typed ? t(`${W}.look.keysEntered`, { count: typed }) : t(`${W}.look.enterKeys`, { count: keys })}
            </Button>
          )}
          {running.length > 0 && <Button size="sm" variant="secondary" aria-label={`${t(`${W}.look.read`)}: ${title}`} onClick={() => props.onRead(running)}>{t(`${W}.look.read`)}</Button>}
        </div>
      </div>
      {isOpen && <Entries {...props} id={listId} label={title} items={items} />}
    </li>
  )
}

/** A line that nobody can tick: it works here already, or is not taken over */
function QuietRow({ title, becomes, reason, items, isOpenBySearch, ...props }: SetupTableProps & { id: string; title: string; becomes: string; reason?: string; items: readonly SetupItem[]; isOpenBySearch: boolean }) {
  const [isOpen, toggle] = useOpen(isOpenBySearch)
  const listId = React.useId()
  return (
    <li data-testid={`setup-quiet-${props.id}`}>
      <div className={cn('px-4 py-3 text-label text-secondary @max-[600px]:pl-16', COLUMNS)}>
        <span />
        <button type="button" className="group flex max-w-full items-start gap-1.5 rounded-xs text-left" aria-expanded={isOpen} aria-controls={isOpen ? listId : undefined} onClick={toggle}>
          <span className="min-w-0 [overflow-wrap:anywhere]">{title}</span>
          <ChevronRight aria-hidden className={cn('mt-0.5 size-4 shrink-0 text-tertiary transition-transform duration-micro group-hover:text-foreground', isOpen && 'rotate-90')} />
        </button>
        <p className="min-w-0 @max-[600px]:mt-1">{becomes}</p>
        <p className="min-w-0 text-label-sm leading-5 [overflow-wrap:anywhere] @max-[600px]:mt-1">{reason}</p>
      </div>
      {isOpen && <Entries {...props} id={listId} label={title} items={items} />}
    </li>
  )
}

const TONES: Record<Highlight['kind'], string> = {
  exists: 'bg-info-tint text-info', more: 'bg-info-tint text-info', fewer: 'bg-success-tint text-success', changed: 'bg-fill-hover text-secondary', keyTaken: 'text-secondary', nameTaken: 'text-secondary',
}
function Mark({ highlight, text }: { highlight: Highlight; text: string }) {
  return <span className={cn('inline-flex min-h-6 items-center rounded-full text-label-sm [overflow-wrap:anywhere]', TONES[highlight.kind], TONES[highlight.kind].startsWith('bg-') && 'px-2.5 py-0.5')}>{text}</span>
}

function Entries({ id, label, items, ...props }: SetupTableProps & { id: string; label: string; items: readonly SetupItem[] }) {
  const { t } = useTranslation()
  const [most, setMost] = useMoreLines(AT_ONCE)
  const rest = items.length - most
  return (
    <div className="border-t border-separator bg-sunken/50">
      <ul id={id} aria-label={label} className="divide-y divide-separator">
        {items.slice(0, most).map(item => <Entry key={item.id} item={item} {...props} />)}
      </ul>
      {rest > 0 && <div className="px-4 py-2.5 @min-[600px]:pl-20"><Button size="sm" variant="ghost" onClick={() => setMost(most + AT_ONCE)}>{t(`${W}.showMore`, { count: Math.min(rest, AT_ONCE) })}</Button></div>}
    </div>
  )
}

function Entry({ item, changed, mayTake, isBusy, onTick, onRead, noteWords }: SetupTableProps & { item: SetupItem }) {
  const { t } = useTranslation()
  const isOffered = canTake(item)
  const name = titleOf(t, item)
  const notes = item.notes.filter(note => note.key !== 'worksHere' || item.state !== 'here')
  return (
    <li className="flex items-start gap-3 px-4 py-2.5 @min-[600px]:pl-8" data-testid="setup-entry" data-state={item.state}>
      {isOffered
        ? <input type="checkbox" className="mt-1 size-4 shrink-0 accent-[var(--accent)]" checked={isTicked(item, changed)} disabled={isBusy || !mayTake(item)} onChange={event => onTick([item], event.target.checked)} aria-label={t(`${W}.switchOne`, { name, from: item.from })} />
        : <span aria-hidden className="size-4 shrink-0" />}
      <div className="min-w-0 flex-1 space-y-0.5 text-label-sm text-secondary">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <bdi className="text-label font-medium text-foreground [overflow-wrap:anywhere]">{name}</bdi>
          <span>{toolName(item.tool)}</span>
          {item.paths?.length ? <code className="font-mono text-mono-ui [overflow-wrap:anywhere]">{item.paths.join(', ')}</code> : null}
        </p>
        <p className="font-mono text-mono-ui [overflow-wrap:anywhere]">
          <bdi>{item.from}</bdi>
          {isOffered ? <> <span aria-hidden>→</span> <bdi>{stateText(t, item)}</bdi></> : null}
        </p>
        {!isOffered && item.state !== 'cannot' && !item.notes.length && <p>{stateText(t, item)}</p>}
        {notes.map((note, index) => <p key={`${note.key}${index}`} className="[overflow-wrap:anywhere]">{noteText(t, note, noteWords)}</p>)}
        {item.rights === 'more' && isOffered && <p className="font-medium text-info">{t(`${W}.look.more`)}</p>}
        {item.rights === 'fewer' && <p className="font-medium text-success">{t(`${W}.look.fewer`)}</p>}
      </div>
      {item.text && item.kind !== 'permission' && item.kind !== 'key' && (
        <Button size="sm" variant="ghost" aria-label={`${t(`${W}.look.read`)}: ${name}`} onClick={() => onRead([item])}>{t(`${W}.look.read`)}</Button>
      )}
    </li>
  )
}
