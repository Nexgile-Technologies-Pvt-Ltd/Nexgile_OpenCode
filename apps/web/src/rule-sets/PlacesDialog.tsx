/**
 * **Who has it** (CTL-6): where a set of rules holds, page by page, for taking it away and for giving it to more: repositories, groups, workspaces, scheduled
 * tasks, automations, and the doors through which threads come from outside. Several can get it in one step.
 */
import { useId, useRef, useState } from 'react'
import { Bot, Building2, CalendarClock, DoorOpen, GitBranch, Monitor, Users, X, type LucideIcon } from 'lucide-react'
import { RULE_PLACES, RULE_SET_LIMITS, type RulePlace, type RulePlaceCandidate, type RulePlaceRef, type RuleSet, type RuleSetPlace } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../format'
import { GroupsLink } from '../groups/GroupsLink'
import { Notice, PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { LoadFailed } from '../settings/components/LoadFailed'
import { ProblemNotice } from '../settings/components/ProblemNotice'
import { SettingsDialog } from '../settings/components/SettingsDialog'
import { ListSearch } from '../settings/components/SettingsList'
import { SettingsLoading } from '../settings/components/SettingsLoading'
import { useLoaded } from '../settings/components/use-loaded'
import { usePagedList } from '../settings/components/use-paged-list'
import { useSettled } from '../settings/components/use-settled'
import { apart, nameProps } from '../shell/display'
import { platform } from '../shell/platform'
import { useRequest } from './use-request'
import { placeName, PLACE_WORDS, type Words } from './words'
import { holdsWords } from '../shell/find-words'

export const PLACE_ICONS: Record<RulePlace, LucideIcon> = { repository: GitBranch, group: Users, directory: Building2, workspace: Monitor, task: CalendarClock, automation: Bot, door: DoorOpen }
/** Below this many a search is no help. */
const SEARCH_FROM = 8
const SEARCH_MS = 250

type Place = Pick<RulePlaceCandidate, 'kind' | 'id' | 'name' | 'about'>
const keyOf = ({ kind, id, about }: Place) => `${kind}:${about.workspaceId ?? ''}:${id}`
const refOf = ({ kind, id, about }: Place) => ({ kind, id, ...(kind === 'task' && { workspaceId: about.workspaceId }) }) as RulePlaceRef

/** What stands under a name: what it is, whose workspace, how many people. */
function lineOf({ kind, about }: Place, { t }: Words): string {
  const what = t(PLACE_WORDS[kind].one)
  if (about.people !== null) return `${what} · ${t('web.settings.ruleSets.people', { count: about.people })}`
  return about.text ? `${what} · ${apart(about.text)}` : what
}

export interface PlacesDialogProps {
  orgId: string
  set: RuleSet
  words: Words
  isPersonal: boolean
  /** Something was given or taken: the page reads its sets again. */
  onChanged(): void
  onClose(): void
}

export function PlacesDialog({ orgId, set, words, isPersonal, onChanged, onClose }: PlacesDialogProps) {
  const { t, locale } = words
  const [said, setSaid] = useState('')
  const [round, setRound] = useState(0)
  const [search, setSearch] = useState('')
  const asked = useSettled(search.trim(), SEARCH_MS)
  const { busy, problem, run } = useRequest()
  const [snapshot, list] = usePagedList<RuleSetPlace, { items: RuleSetPlace[]; nextCursor: string | null; total: number }>(`rule-set-places:${set.id}:${asked}:${round}`, async (cursor) => {
    const { items, total, nextOffset } = await platform.call('ruleSets.places', { params: { orgId, setId: set.id }, query: { q: asked, offset: cursor ? Number(cursor) : 0 } })
    return { items, total, nextCursor: nextOffset === null ? null : String(nextOffset) }
  }, { keyOf: ({ placeId }) => placeId, counts: true })
  const total = snapshot.page?.total ?? snapshot.items.length
  const lines = useRef<HTMLUListElement>(null)

  function done(words: string) {
    setSaid(words)
    setRound((n) => n + 1)
    onChanged()
  }
  const take = (place: RuleSetPlace) => void run(async () => {
    await platform.call('ruleSets.take', { params: { orgId, setId: set.id, placeId: place.placeId } })
    done(t('web.settings.ruleSets.take.done', { name: apart(placeName(place, words)) }))
  }).then((found) => {
    // Somebody else took it away already: the list says so
    if (found?.gone) setRound((n) => n + 1)
    lines.current?.focus()
  })

  return (
    <SettingsDialog
      name="rule-set-places"
      wide="lg"
      scrollBody
      title={<span className="wrap-anywhere">{t('web.settings.ruleSets.placesTitle', { name: apart(set.name) })}</span>}
      busy={busy}
      onClose={onClose}
      actions={<SecondaryButton onClick={onClose}>{t('common.close')}</SecondaryButton>}
    >
      <Give orgId={orgId} set={set} words={words} isPersonal={isPersonal} round={round} onGiven={done} />
      <section className="flex min-w-0 flex-col gap-2 border-t border-border pt-4" aria-label={t('web.settings.ruleSets.has.title')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-label font-semibold">{t('web.settings.ruleSets.has.title')} {snapshot.status === 'ready' && <span className="font-normal tabular-nums text-secondary" data-rule-places-total="">{formatNumber(total, { locale })}</span>}</h3>
          {(total > SEARCH_FROM || search !== '') && <ListSearch label={t('web.settings.ruleSets.has.search')} value={search} onChange={setSearch} />}
        </div>
        <p role="status" data-press-result="" className="text-label-sm text-secondary empty:hidden" data-rule-places-said="">{said}</p>
        <ProblemNotice problem={problem} inline />
        {snapshot.status === 'loading' && <SettingsLoading />}
        {snapshot.status === 'error' && <LoadFailed error={snapshot.error} onRetry={() => void list.load()} name="rule-set-places" />}
        {snapshot.status === 'ready' && snapshot.items.length === 0 && <p className="text-label-sm text-secondary" data-rule-places-none="">{t(asked ? 'web.settings.ruleSets.has.notFound' : 'web.settings.ruleSets.nowhere')}</p>}
        <ul ref={lines} tabIndex={-1} className="flex flex-col outline-none">
          {snapshot.items.map((place) => {
            const Icon = PLACE_ICONS[place.kind]
            const name = placeName(place, words)
            const given = place.by ? t('web.settings.ruleSets.has.givenBy', { name: apart(place.by.name), date: formatDate(place.at, { locale }) }) : t('web.settings.ruleSets.has.given', { date: formatDate(place.at, { locale }) })
            return (
              <li key={place.placeId} className="flex min-w-0 items-start gap-2.5 border-t border-border py-2 first:border-t-0" data-rule-place={keyOf(place)}>
                <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-tertiary" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-label-sm font-medium wrap-anywhere" {...nameProps(name, 200)} />
                  <span className="text-caption text-secondary wrap-anywhere">{lineOf(place, words)} · {given}</span>
                </span>
                <button type="button" disabled={busy} onClick={() => take(place)} aria-label={t('web.settings.ruleSets.take.of', { name: apart(name) })} title={t('web.settings.ruleSets.take.open')} className="grid size-9 shrink-0 place-items-center rounded-md text-secondary hover:bg-destructive-tint hover:text-destructive max-sm:size-11">
                  <X aria-hidden="true" className="size-4" />
                </button>
              </li>
            )
          })}
        </ul>
        {snapshot.hasMore && <SecondaryButton className="self-start" onClick={() => void list.loadMore()} disabled={snapshot.loadingMore} aria-busy={snapshot.loadingMore} data-rule-places-more="">{t(snapshot.loadingMore ? 'web.shell.loading' : 'web.settings.ruleSets.showMore')}</SecondaryButton>}
      </section>
    </SettingsDialog>
  )
}

/** Choose a kind, look for some, press once. Who has the set already is shown and cannot be chosen. */
function Give({ orgId, set, words, isPersonal, round, onGiven }: { orgId: string; set: RuleSet; words: Words; isPersonal: boolean; round: number; onGiven(said: string): void }) {
  const { t } = words
  const id = useId()
  const [kind, setKind] = useState<RulePlace>('repository')
  const [search, setSearch] = useState('')
  const [chosen, setChosen] = useState<readonly RulePlaceCandidate[]>([])
  const asked = useSettled(search.trim(), SEARCH_MS)
  const { state, reload } = useLoaded(`rule-places:${set.id}:${kind}:${asked}:${round}`, () => platform.call('ruleSets.candidates', { params: { orgId }, query: { setId: set.id, kind, q: kind === 'door' ? '' : asked } }))
  // While the next answer is read, the one before stays: the list does not jump under the pointer
  const before = useRef<{ kind: RulePlace; found: readonly RulePlaceCandidate[]; more: boolean } | null>(null)
  if (state.status === 'ready') before.current = { kind, ...state.data }
  const answer = state.status !== 'error' && before.current?.kind === kind ? before.current : null
  const { busy, problem, setProblem, run } = useRequest()
  const isFull = chosen.length >= RULE_SET_LIMITS.give
  // A personal space has one person, so no groups
  const kinds = RULE_PLACES.filter((one) => !isPersonal || (one !== 'group' && one !== 'directory'))
  const shown = kind === 'door' && asked ? answer?.found.filter((one) => holdsWords(asked, placeName(one, words))) : answer?.found

  const toggle = (one: RulePlaceCandidate) => {
    setProblem(null)
    setChosen((now) => (now.some((other) => keyOf(other) === keyOf(one)) ? now.filter((other) => keyOf(other) !== keyOf(one)) : [...now, one]))
  }
  const give = () => void run(async () => {
    const { given } = await platform.call('ruleSets.give', { params: { orgId, setId: set.id }, body: { to: chosen.map(refOf) } })
    const only = chosen.length === 1 ? chosen[0] : undefined
    setChosen([])
    onGiven(only ? t('web.settings.ruleSets.give.doneOne', { name: apart(placeName(only, words)) }) : t('web.settings.ruleSets.give.done', { count: given }))
  }).then((found) => { if (found?.gone) { setChosen([]); reload() } })

  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label={t('web.settings.ruleSets.give.title')}>
      <h3 className="text-label font-semibold">{t('web.settings.ruleSets.give.title')}</h3>
      <div className="flex min-w-0 flex-wrap gap-2">
        <select aria-label={t('web.settings.ruleSets.give.kind')} value={kind} disabled={busy} onChange={(event) => setKind(event.target.value as RulePlace)} className="h-9 min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm max-sm:h-11 max-sm:w-full" data-rule-give-kind="">
          {kinds.map((one) => <option key={one} value={one}>{t(PLACE_WORDS[one].one)}</option>)}
        </select>
        <ListSearch label={t('web.settings.ruleSets.give.search')} value={search} onChange={setSearch} />
      </div>
      {!answer && state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} name="rule-places" />}
      {shown && shown.length === 0 && <p className="text-label-sm text-secondary" role="status" data-rule-give-none="">{t(asked ? 'web.settings.ruleSets.give.notFound' : 'web.settings.ruleSets.give.nothing')}</p>}
      {shown && shown.length === 0 && !asked && kind === 'group' && <GroupsLink />}
      {shown && shown.length > 0 && (
        <ul className="flex max-h-56 flex-col overflow-y-auto rounded-md border border-border" aria-busy={state.status === 'loading'}>
          {shown.map((one) => {
            const Icon = PLACE_ICONS[one.kind]
            const isChosen = chosen.some((other) => keyOf(other) === keyOf(one))
            const name = placeName(one, words)
            return (
              <li key={keyOf(one)} className="border-t border-border first:border-t-0">
                <label htmlFor={`${id}-${keyOf(one)}`} className={`flex min-h-10 items-center gap-2.5 px-2.5 py-1.5 text-label-sm max-sm:min-h-11 ${one.has ? '' : 'cursor-pointer hover:bg-fill-hover'}`}>
                  <input id={`${id}-${keyOf(one)}`} type="checkbox" checked={one.has || isChosen} disabled={busy || one.has || (isFull && !isChosen)} onChange={() => toggle(one)} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-rule-candidate={keyOf(one)} />
                  <Icon aria-hidden="true" className="size-4 shrink-0 text-tertiary" />
                  <span className="flex min-w-0 flex-col">
                    <span className="wrap-anywhere" {...nameProps(name, 200)} />
                    <span className="text-caption text-secondary wrap-anywhere">{lineOf(one, words)}{one.has && ` · ${t('web.settings.ruleSets.give.has')}`}</span>
                  </span>
                </label>
              </li>
            )
          })}
        </ul>
      )}
      {answer?.more && <p className="text-label-sm text-secondary">{t('web.settings.ruleSets.give.more', { max: RULE_SET_LIMITS.found })}</p>}
      {isFull && <Notice tone="info">{t('web.settings.ruleSets.give.full', { max: RULE_SET_LIMITS.give })}</Notice>}
      <ProblemNotice problem={problem} inline />
      <PrimaryButton className="self-start" onClick={give} disabled={busy || chosen.length === 0} aria-busy={busy} data-rule-give="">{busy ? t('web.settings.ruleSets.give.busy') : chosen.length === 0 ? t('web.settings.ruleSets.give.open') : t('web.settings.ruleSets.give.confirm', { count: chosen.length })}</PrimaryButton>
    </section>
  )
}
