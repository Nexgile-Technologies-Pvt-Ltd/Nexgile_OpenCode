/**
 * The members for Owners and Admins, with what each one uses (SEE-5, docs/agents/members.md), behind the switch `studio.gaps.org`: the numbers above, one list of members
 * and open invitations with the columns, the filters and the order that somebody chose, several at once, the last months of one person, and whether the organisation
 * shows what single people do. What one row can do (role, rights, last day, pass on, take out) is the page's own, as it is without the switch.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, SearchX } from 'lucide-react'
import { memberAllows, PEOPLE_LIMITS, PEOPLE_USUAL_COLUMNS, type Member, type MemberStanding, type OrgRole, type PeopleColumn, type PersonLine } from '@nexgile/platform-client'
import { formatDate, formatDay } from '../../../format'
import { Notice } from '../../../pages/page-parts'
import { statusOf } from '../../../shell/errors'
import { useOwnTranslation } from '../../../shell/own-installation'
import { navigateShell, useShellSearch } from '../../../shell/router'
import { ColumnsButton } from '../../../studio/report/ColumnsButton'
import { ListEmpty } from '../../components/SettingsList'
import { SettingsTable, type SettingsColumn } from '../../components/SettingsTable'
import { useSaidBeside } from '../../components/use-paged-list'
import { usePeriodicRefresh } from '../../components/use-periodic-refresh'
import { useSettled } from '../../components/use-settled'
import { MEMBERS_REFRESH_MS, MEMBERS_SEARCH_MAX, MEMBERS_SEARCH_WAIT_MS } from '../members-model'
import { askedOf, columnsThere, isFiltered, keepColumns, keptColumns, pressHead, searchOfPerson, searchWith, USUAL, type Asked, type PeopleSort } from './asked'
import { ChosenBar } from './ChosenBar'
import { PersonCard } from './PersonCard'
import { RowMenu, type RowAction } from './RowMenu'
import { ShowsPeople } from './ShowsPeople'
import { Tiles } from './Tiles'
import { Toolbar } from './Toolbar'
import { usePeople } from './use-people'
import { COLUMN_NAMES, dayWords, invitedWords, nameOf, numberWords } from './words'

/** Something on the page changed a member or an invitation (`at` counts them): the list is read again, and what is known already stands there at once. */
export interface PeopleChange {
  at: number
  member?: Member
  /** Who is not here any more, or which invitation. */
  gone?: string
}
export interface PeopleListProps {
  orgId: string
  orgName: string
  /** The page without its query. */
  path: string
  changed: PeopleChange
  viewer: MemberStanding
  roleLabel(role: OrgRole): string
  /** The switch of the last day of a membership (SGN-10). */
  lastDays: boolean
  /** The role as this row shows it: something to choose, or the word alone. */
  roleOf(line: PersonLine): ReactNode
  /** Below the name: that it is me, the last day, the group, an account that is gone. */
  aboutOf(line: PersonLine): ReactNode
  actionsOf(line: PersonLine): RowAction[]
  /** The columns that the file gets, and what is chosen. Null before the first answer. */
  onShown(asked: Asked, columns: readonly PeopleColumn[]): void
  /** Several people were changed at once: what else the page says about them is read again. */
  onChanged(): void
}

// One row after the other on a phone: the box, the name and the menu in one line, and below it each column with its name
const LAYOUT = [
  '[&_thead]:bg-sunken [&_th]:py-1.5 [&_td]:align-top [&_tbody_tr:hover]:bg-fill-hover',
  'max-lg:[&_thead]:sr-only max-lg:[&_tbody_tr]:grid max-lg:[&_tbody_tr]:grid-cols-[auto_minmax(0,1fr)_auto] max-lg:[&_tbody_tr]:gap-x-2 max-lg:[&_tbody_tr]:p-3',
  'max-lg:[&_td]:col-span-full max-lg:[&_td]:p-0 max-lg:[&_td]:py-1 max-lg:[&_td:nth-child(1)]:col-span-1 max-lg:[&_td:nth-child(2)]:col-span-1',
  'max-lg:[&_td:last-child]:col-span-1 max-lg:[&_td:last-child]:col-start-3 max-lg:[&_td:last-child]:row-start-1',
].join(' ')
const TICK = 'size-4 shrink-0 cursor-pointer accent-[var(--accent)]'
const TICK_AREA = 'inline-flex size-6 items-center justify-center pointer-coarse:size-11 pointer-coarse:-m-2'
/** What may take a second line. */
const WORDS: ReadonlySet<PeopleColumn> = new Set(['looks_after', 'way', 'invited_by'])
const OF_NUMBERS: ReadonlySet<PeopleColumn> = new Set(['projects', 'tries', 'releases', 'answers', 'tokens', 'cost', 'tasks', 'runs'])

export function PeopleList({ orgId, orgName, path, changed, viewer, roleLabel, lastDays, roleOf, aboutOf, actionsOf, onShown, onChanged }: PeopleListProps) {
  const { t } = useOwnTranslation()
  const search = useShellSearch()
  const asked = useMemo(() => askedOf(search), [search])
  const [kept, setKept] = useState(keptColumns)
  const [snapshot, list] = usePeople(orgId, asked, kept)
  const beside = useSaidBeside(snapshot)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [picked, setPicked] = useState<string | null>(null)
  const [said, setSaid] = useState<string[]>([])

  const go = (next: Asked, replace = false) => {
    sent.current = next.q.trim()
    navigateShell(`${path}${searchWith(search, next)}`, { replace })
  }
  // The field is ahead of the address while somebody types, and follows it when they go back
  const [typed, setTyped] = useState(asked.q)
  const settled = useSettled(typed.trim().slice(0, MEMBERS_SEARCH_MAX), MEMBERS_SEARCH_WAIT_MS)
  const sent = useRef(asked.q)
  const latest = useRef({ asked, go })
  latest.current = { asked, go }
  useEffect(() => {
    if (asked.q === sent.current) return
    sent.current = asked.q
    setTyped(asked.q)
  }, [asked.q])
  useEffect(() => {
    if (settled !== sent.current) latest.current.go({ ...latest.current.asked, q: settled }, true)
  }, [settled])

  usePeriodicRefresh(() => void list.refresh(), MEMBERS_REFRESH_MS)
  const told = useRef(changed.at)
  useEffect(() => {
    if (told.current === changed.at) return
    told.current = changed.at
    const { member, gone } = changed
    if (member || gone) list.update((lines) => lines.filter(({ id }) => id !== gone).map((line) => (member && line.id === member.userId ? { ...line, member } : line)))
    void list.refresh()
  }, [changed, list])

  // The organisation stopped showing what people do while the page was filtered or sorted by it, or the link is older than that
  const isRefused = snapshot.status === 'error' && statusOf(snapshot.error) === 400 && (isFiltered(asked) || asked.sort !== 'name')
  useEffect(() => {
    if (!isRefused) return
    setSaid([t('web.settings.people.noLonger')])
    latest.current.go(USUAL, true)
  }, [isRefused, t])

  // The rows of the last answer stay, paler, while others are read
  const last = useRef<{ orgId: string; snapshot: typeof snapshot } | null>(null)
  if (snapshot.status === 'ready') last.current = { orgId, snapshot }
  const isOld = (snapshot.status === 'loading' || isRefused) && last.current?.orgId === orgId
  const shown = isOld ? { ...last.current!.snapshot, hasMore: false } : snapshot
  const items = shown.items

  const there = useMemo(() => columnsThere({ shown: beside?.shown ?? true, hasRuns: beside?.hasRuns ?? false }), [beside?.shown, beside?.hasRuns])
  const columns = useMemo(() => kept.filter((column) => there.includes(column)), [kept, there])
  useEffect(() => onShown(asked, columns), [asked, columns, onShown])
  const today = beside?.today ?? ''
  const daysSince = beside?.daysSince ?? null
  const inviters = useMemo(() => new Map(items.flatMap(({ invitedBy }) => (invitedBy ? [[invitedBy.userId, invitedBy.name ?? t('web.settings.people.noName')] as const] : []))), [items, t])

  // Nobody is changed whom the page does not show
  const chosen = useMemo(() => items.filter(({ id }) => ticked.has(id)), [items, ticked])
  const tick = useCallback((ids: readonly string[], on: boolean) => setTicked((before) => {
    const next = new Set(before)
    for (const id of ids) {
      if (!on) next.delete(id)
      else if (next.size < PEOPLE_LIMITS.chosen) next.add(id)
    }
    return next
  }), [])
  const firstMember = items.find(({ member }) => member !== null)?.id ?? null

  const cardHeading = useRef<HTMLHeadingElement>(null)
  const pick = useCallback((id: string) => {
    setPicked(id)
    requestAnimationFrame(() => cardHeading.current?.focus())
  }, [])

  const cellOf = (column: PeopleColumn, line: PersonLine): ReactNode => {
    const { signedIn, activeOn, invitation, member, invitedBy, numbers } = line
    switch (column) {
      case 'role': return roleOf(line)
      case 'signed_in':
        if (signedIn === null) return '–'
        if (signedIn.state === 'on') return <time dateTime={signedIn.on} title={formatDay(signedIn.on)}>{dayWords(signedIn.on, today)}</time>
        return signedIn.state === 'never' ? <span className="text-destructive">{t('web.settings.people.never')}</span> : <span className="text-secondary">{daysSince ? t('web.settings.people.notSince', { day: dayWords(daysSince, today) }) : '–'}</span>
      case 'active': return activeOn ? <time dateTime={activeOn} title={formatDay(activeOn)}>{dayWords(activeOn, today)}</time> : '–'
      case 'way': return signedIn?.state === 'on' && signedIn.by ? t(`web.settings.people.way.${signedIn.by}`) : signedIn?.state === 'never' ? <span className="text-secondary">{invitedWords(t, line, today)}</span> : '–'
      case 'invited_by': return invitedBy ? invitedBy.name ?? t('web.settings.people.noName') : '–'
      case 'since': return member ? <time dateTime={member.joinedAt}>{formatDate(member.joinedAt)}</time> : '–'
      case 'ends': return member?.endsOn ? <time dateTime={member.endsOn}>{formatDay(member.endsOn)}</time> : '–'
      default: return invitation ? '–' : numberWords(t, column, numbers) ?? '–'
    }
  }
  const headOf = (sort: PeopleSort, label: string): Pick<SettingsColumn<PersonLine>, 'header' | 'sorted'> => {
    const isBy = asked.sort === sort
    const Arrow = asked.down ? ArrowDown : ArrowUp
    return {
      sorted: isBy ? (asked.down ? 'descending' : 'ascending') : 'none',
      header: (
        <>
          <button type="button" onClick={() => go(pressHead(asked, sort))} data-people-head={sort} className="-mx-1.5 inline-flex min-h-7 items-center gap-1 rounded-sm px-1.5 text-start font-medium hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent max-lg:hidden">
            {label}{isBy && <Arrow aria-hidden="true" className="size-3.5 shrink-0" />}
          </button>
          <span className="lg:hidden">{label}</span>
        </>
      ),
    }
  }
  const areAll = items.length > 0 && items.every(({ id }) => ticked.has(id))
  const tableColumns: Array<SettingsColumn<PersonLine>> = [
    {
      key: 'tick', className: 'lg:w-px !pe-0',
      header: (
        <label className={`${TICK_AREA} max-lg:hidden`}>
          <input
            type="checkbox" className={TICK} aria-label={t('web.settings.people.chooseAll')} checked={areAll} disabled={isOld || items.length === 0} data-people-tick-all=""
            ref={(box) => { if (box) box.indeterminate = !areAll && chosen.length > 0 }} onChange={() => tick(items.map(({ id }) => id), !areAll)}
          />
        </label>
      ),
      cell: (line) => (
        <label className={TICK_AREA}>
          <input type="checkbox" className={TICK} aria-label={t('web.settings.people.choose', { name: nameOf(t, line) })} checked={ticked.has(line.id)} disabled={isOld} onChange={({ target }) => tick([line.id], target.checked)} data-people-tick="" />
        </label>
      ),
    },
    {
      key: 'name', className: 'min-w-44', ...headOf('name', t('web.settings.people.column.name')),
      cell: (line) => (
        <div className="min-w-0 lg:max-w-64 xl:max-w-80">
          {line.member && beside?.shown
            ? <button type="button" onClick={() => pick(line.id)} title={t('web.settings.people.person.open')} className="-mx-1 rounded-sm px-1 text-start font-medium wrap-anywhere hover:text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-member-name="">{nameOf(t, line)}</button>
            : <span className="font-medium wrap-anywhere" {...(line.member ? { 'data-member-name': '' } : { 'data-invitation-email': '' })}>{nameOf(t, line)}</span>}
          {aboutOf(line)}
        </div>
      ),
    },
    ...columns.map((column): SettingsColumn<PersonLine> => {
      const label = t(COLUMN_NAMES.words[column][0])
      return {
        key: column, className: `${OF_NUMBERS.has(column) ? 'tabular-nums' : ''} ${column === 'role' ? 'whitespace-nowrap' : WORDS.has(column) ? 'lg:min-w-28 lg:pt-3' : 'lg:whitespace-nowrap lg:pt-3'} max-lg:!flex max-lg:items-baseline max-lg:gap-2`, ...headOf(column, label),
        cell: (line) => <><span aria-hidden="true" className="w-32 shrink-0 text-secondary lg:hidden">{label}</span><span className={`min-w-0 ${WORDS.has(column) ? 'wrap-break-word' : ''}`} data-people-cell={column}>{cellOf(column, line)}</span></>,
      }
    }),
    {
      key: 'menu', className: 'lg:w-px !ps-0 text-end', header: <span className="sr-only">{t('web.settings.members.columnActions')}</span>,
      cell: (line) => <RowMenu name={nameOf(t, line)} actions={actionsOf(line)} />,
    },
  ]
  const all = beside && beside.tiles.members + beside.tiles.invited
  const usual = useMemo(() => PEOPLE_USUAL_COLUMNS.filter((column) => there.includes(column)), [there])
  const groups = useMemo(() => COLUMN_NAMES.groups.map(({ title, columns: of }) => ({ title, columns: of.filter((column) => there.includes(column)) })).filter(({ columns: of }) => of.length > 0), [there])

  return (
    <div className="flex min-w-0 flex-col gap-4" data-people-page={snapshot.status === 'ready' ? 'ready' : 'reading'}>
      {beside && <Tiles tiles={beside.tiles} group={asked.group} onGroup={(group) => go({ ...asked, group })} />}
      <section aria-label={t('web.settings.members.directory')} className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-raised p-4 shadow-lift-1" id="settings-members">
        <Toolbar asked={asked} onAsked={go} typed={typed} onTyped={setTyped} all={all} there={there} daysSince={daysSince} inviters={inviters} roleLabel={roleLabel}>
          <ColumnsButton
            named={{ ...COLUMN_NAMES, groups, usual }} columns={columns}
            onColumns={(next) => {
              // what is hidden now is not forgotten: it is there again when the organisation shows it again
              keepColumns(next && [...next, ...kept.filter((column) => !there.includes(column))])
              setKept(keptColumns())
            }}
          />
        </Toolbar>
        <p role="status" className="sr-only" data-people-counted={isOld ? undefined : beside?.total}>{beside && !isOld && snapshot.status === 'ready' ? t('web.settings.people.counted', { count: beside.total }) : ''}</p>
        {said.length > 0 && <Notice tone="info">{said.map((line) => <p key={line}>{line}</p>)}</Notice>}
        {beside?.withoutNumbers && <Notice>{t('web.settings.people.withoutNumbers')}</Notice>}
        <div aria-busy={isOld || undefined} className={`${LAYOUT} ${isOld ? 'opacity-60' : ''}`}>
          <SettingsTable
            name="members" caption={t('web.settings.members.caption', { org: orgName })} columns={tableColumns} snapshot={shown} rowKey={({ id }) => id}
            rowLabel={(line) => `${nameOf(t, line)}, ${roleLabel((line.member ?? line.invitation)!.role)}`}
            emptyText={<ListEmpty icon={SearchX} title={t('web.settings.table.noMatch')}>{isFiltered(asked) ? t('web.settings.people.emptyHint') : null}</ListEmpty>}
            onLoadMore={() => void list.loadMore()} onRetry={() => void (snapshot.status === 'error' ? list.load() : list.loadMore())}
          />
        </div>
        {beside?.shown && columns.some((column) => column === 'signed_in' || column === 'active') && (
          <p className="text-caption text-secondary" data-people-since={daysSince ?? 'now'}>{daysSince ? t('web.settings.people.since', { day: formatDay(daysSince) }) : t('web.settings.people.sinceNow')}</p>
        )}
        <ChosenBar
          orgId={orgId} viewer={viewer} roleLabel={roleLabel} lastDays={lastDays} chosen={isOld ? [] : chosen} isFull={ticked.size >= PEOPLE_LIMITS.chosen}
          onNobody={() => setTicked(new Set())}
          onDone={(lines, done) => {
            setSaid(lines)
            tick(done, false)
            void list.refresh()
            onChanged()
          }}
        />
      </section>
      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        {beside?.shown && (picked ?? firstMember) !== null && <PersonCard orgId={orgId} userId={(picked ?? firstMember)!} heading={cardHeading} hrefOf={(id) => `${path}${searchOfPerson(search, id)}`} />}
        {beside && memberAllows(viewer, 'studio.runtime.manage') && <ShowsPeople orgId={orgId} isShown={beside.shown} onTurned={() => void list.load()} />}
      </div>
    </div>
  )
}
