/**
 * **What holds here?** (CTL-6): for a person and a workspace or a repository, each kind of rule with what holds, and what makes it so: a set, an exception, or
 * the organisation. It says when the machine of the workspace does not hold them yet, and which kinds it does not know.
 */
import { useId, useMemo, useState, type ReactNode } from 'react'
import { type OrganizationRules, RULE_KINDS, type RuleKind, type RuleOrigin } from '@nexgile/platform-client'
import { formatDollars, formatList } from '../format'
import { LoadFailed } from '../settings/components/LoadFailed'
import { SettingsLoading } from '../settings/components/SettingsLoading'
import { useLoaded } from '../settings/components/use-loaded'
import { usePeriodicRefresh } from '../settings/components/use-periodic-refresh'
import { formatShortDateTime } from '../settings/format'
import { apart, nameProps } from '../shell/display'
import { platform } from '../shell/platform'
import { useSession } from '../shell/session'
import { PersonInput } from '../specs/components/PersonPicker'
import { useOrgPeople } from '../specs/hooks/useOrgPeople'
import type { Pickable } from '../specs/org-people'
import { type ChosenPlace, PlaceInput } from './PlaceInput'
import { heldWords, KIND_WORDS, PERIOD_WORDS, placeName, PLACE_WORDS, type Words } from './words'

const REFRESH_MS = 30_000
const NAMES = 6
const NOBODY: ReadonlySet<string> = new Set()
const CHIP = 'inline-flex max-w-full items-center rounded-full border border-border px-2.5 py-0.5 text-label-sm wrap-anywhere'

export function HereCard({ orgId, words, says, isPersonal, readAgain }: { orgId: string; words: Words; says: OrganizationRules; isPersonal: boolean; /** Another number reads again. */ readAgain: number }) {
  const { t } = words
  const id = useId()
  const me = useSession().session?.user
  /** Undefined until somebody is chosen or the field is emptied: it begins with the person who looks. */
  const [chosen, setChosen] = useState<Pickable | null>()
  const [place, setPlace] = useState<ChosenPlace | null>(null)
  const people = useOrgPeople(platform, orgId, !isPersonal)
  // The one who looks stands in the field before the others are read, so that nothing changes there while somebody types
  const myself = useMemo<Pickable | null>(() => me ? ((people.status === 'ready' && people.value.people.find(({ userId }) => userId === me.id)) || { userId: me.id, displayName: me.displayName, email: me.email }) : null, [me, people])
  const person = chosen === undefined ? myself : chosen
  const userId = person?.userId
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-raised p-4 shadow-lift-1" data-rules-here="">
      <h2 id={id} className="text-label-lg font-semibold">{t('web.settings.ruleSets.here.title')}</h2>
      {!isPersonal && <PersonInput<Pickable> people={people} exclude={NOBODY} busy={false} label={t('web.settings.ruleSets.here.person')} hint={t('web.settings.ruleSets.here.personHint')} value={person} onChange={setChosen} />}
      <PlaceInput orgId={orgId} words={words} value={place} onChange={setPlace} />
      <RulesThere orgId={orgId} words={words} says={says} readAgain={readAgain} query={{ ...(userId && { userId }), ...(place && (place.kind === 'workspace' ? { workspaceId: place.id } : { repositoryId: place.id })) }} />
    </section>
  )
}

/** The rules for one person and place. Without `says` the organisation's own long lists are said in a word. */
export function RulesThere({ orgId, words, says, readAgain = 0, query }: { orgId: string; words: Words; says: OrganizationRules | null; readAgain?: number; query: { userId?: string; workspaceId?: string; repositoryId?: string } }) {
  const { t, locale } = words
  const { state, reload, refresh } = useLoaded(`rules-here:${orgId}:${JSON.stringify(query)}:${readAgain}`, () => platform.call('ruleSets.here', { params: { orgId }, query }))
  usePeriodicRefresh(refresh, REFRESH_MS)
  if (state.status === 'loading') return <SettingsLoading />
  if (state.status === 'error') return <LoadFailed error={state.error} onRetry={reload} name="rules-here" />
  const here = state.data
  const unknown = here.notHeld.filter((kind): kind is RuleKind => (RULE_KINDS as readonly string[]).includes(kind))
  const hasSets = here.rules.some(({ from }) => from.some((one) => one.from === 'set'))
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {here.workspace && hasSets && (here.heldSince !== null || unknown.length === 0) && (
        <p className="text-label-sm text-secondary" role="status" data-rules-held={here.heldSince === null ? 'no' : 'yes'}>
          {here.heldSince === null ? t('web.settings.ruleSets.here.notYet', { workspace: apart(here.workspace.name) }) : t('web.settings.ruleSets.here.since', { at: formatShortDateTime(here.heldSince, locale) ?? '' })}
        </p>
      )}
      {unknown.length > 0 && <p className="text-label-sm text-destructive" data-rules-not-held="">{t('web.settings.ruleSets.here.tooOld', { count: unknown.length, rules: formatList(unknown.map((kind) => t(KIND_WORDS[kind].name)), { locale }) })}</p>}
      <dl className="flex flex-col">
        {here.rules.map(({ kind, value, from }) => {
          const isOnlyOrganization = from.every((one) => one.from === 'organization')
          return (
            <Line key={kind} name={t(KIND_WORDS[kind].name)} value={heldWords(kind, value, says, isOnlyOrganization, words, NAMES)} data={kind}>
              {from.map((one, at) => <Origin key={at} origin={one} words={words} />)}
            </Line>
          )
        })}
        {here.budget && here.budget.usd !== null && (
          <Line name={t(PERIOD_WORDS[here.budget.period])} value={formatDollars(here.budget.usd, { locale })} data="budget">
            <span className={CHIP}>{t(here.budget.isException ? 'web.settings.ruleSets.here.exception' : 'web.settings.ruleSets.here.organisation')}</span>
          </Line>
        )}
      </dl>
    </div>
  )
}

function Line({ name, value, data, children }: { name: string; value: string; data: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-0.5 @max-[14rem]:grid-cols-1 border-t border-border py-2.5 first:border-t-0" data-rule-here={data}>
      <dt className="text-label-sm font-semibold">{name}</dt>
      <dd className="col-start-1 text-label-sm wrap-anywhere">{value}</dd>
      <dd className="col-start-2 row-span-2 row-start-1 flex max-w-36 flex-wrap justify-end gap-1 @max-[14rem]:col-start-1 @max-[14rem]:row-start-3 @max-[14rem]:max-w-full @max-[14rem]:justify-start">{children}</dd>
    </div>
  )
}

function Origin({ origin, words }: { origin: RuleOrigin; words: Words }) {
  const { t, locale } = words
  if (origin.from === 'organization') return <span className={CHIP} data-rule-from="organization">{t('web.settings.ruleSets.here.organisation')}</span>
  const through = formatList(origin.through.map((place) => t(PLACE_WORDS[place.kind].named, { name: apart(placeName(place, words)) })), { locale })
  const { children, ...name } = nameProps(origin.set.name, 40)
  return (
    <span className={CHIP} data-rule-from={origin.set.id}>
      <span {...name} title={t('web.settings.ruleSets.here.through', { set: apart(origin.set.name), places: through })}>{children}</span>
      <span className="sr-only">: {t('web.settings.ruleSets.here.through', { set: apart(origin.set.name), places: through })}</span>
    </span>
  )
}
