/**
 * `/account/notifications` (WEB-15 step 8): which notifications the person gets in the app and by email.
 *
 * - A scope: "All organisations" (rows with `orgId: null`) or one organisation, whose own rows win over those.
 *   An organisation with no row of its own says "Using your setting for all organisations"; one with rows offers
 *   "Reset to my default", which removes them.
 * - One table per category, a row per type (its title and description) with the switches "In the app" and "Email".
 *   The email of a mandatory type is on and disabled, with the reason linked by `aria-describedby`; an email-only
 *   type has no in-app switch. Each change is saved at once, "Saved" shows for 2 s, and a failure takes the switch
 *   back with an error toast (`preferences.ts`).
 * - With `cloud.push` on for one of the person's organisations, `push/PushPart.tsx` stands above all of this (what reaches them by kind,
 *   quiet hours, devices), and the tables have a third switch, "Phone and computer" (EVR-1).
 * - Below the tables: WEB-02's browser notifications, their switch and the browser's permission. The permission is
 *   asked only from the button's click.
 */
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { NOTIFICATION_TYPES_PUBLIC, type FlagKey } from '@nexgile/platform-client'
import { Bell, Building2, Layers, Monitor, UserRound } from 'lucide-react'
import { formatList } from '../format'
import { ChoiceMenu } from '../shell/ChoiceMenu'
import { SecondaryButton } from '../pages/page-parts'
import { descriptionKeyOf, KIND_SWITCHES, typesListedFor, type NotificationTypeInfo } from '../notifications/catalogue'
import { browserNotifications, browserNotificationSwitch, inboxStores, toastError } from '../notifications/runtime'
import { lastWords, wasMaybeDone } from '../shell/errors'
import { SettingsCard } from '../settings/components/SettingsCard'
import { SettingsTableSkeleton } from '../settings/components/SettingsLoading'
import { platform } from '../shell/platform'
import { flagsStore, useFlagInAny } from '../shell/flags'
import { useSession } from '../shell/session'
import { everySpaceWording, spaceWording } from '../shell/space-wording'
import { spaceName } from '../shell/spaces'
import { pushStore } from '../push/runtime'
import { PushPart } from './push/PushPart'
import { fixedIn, hasOwnRows, hasSwitch, PreferencesStore, switchValue, typesByCategory, type PreferenceChannel } from './preferences'

const EVERY_ORG = 'all'
const SAVED_MS = 2000

/** What is opened for one organisation at a time: where none of these has all of it, nothing here speaks of it. */
function useOpenIn(orgIds: readonly string[], ...keys: FlagKey[]): boolean {
  useSyncExternalStore(flagsStore.subscribe, flagsStore.snapshot, flagsStore.snapshot)
  const asked = orgIds.join()
  useEffect(() => {
    for (const orgId of asked.split(',')) if (orgId && !flagsStore.hasAnswer(orgId)) void flagsStore.load(orgId)
  }, [asked])
  return orgIds.some(orgId => keys.every(key => flagsStore.isSetOn(orgId, key)))
}
/** Those of the switches that at least one of these organisations has on. The same set as long as its answer is the same. */
function useSwitchesOnIn(orgIds: readonly string[], keys: readonly FlagKey[]): ReadonlySet<FlagKey> {
  useSyncExternalStore(flagsStore.subscribe, flagsStore.snapshot, flagsStore.snapshot)
  const on = keys.filter(key => orgIds.some(orgId => flagsStore.isSetOn(orgId, key))).join()
  return useMemo(() => new Set((on ? on.split(',') : []) as FlagKey[]), [on])
}
const useStudioIn = (orgIds: readonly string[], ...keys: FlagKey[]): boolean => useOpenIn(orgIds, 'studio.enabled', ...keys)

/** The types that any of these organisations can send. */
function useListedTypes(orgIds: readonly string[], personal: boolean): readonly NotificationTypeInfo[] {
  const studio = useStudioIn(orgIds)
  const studioLib = useStudioIn(orgIds, 'studio.gaps.lib')
  const studioFlw = useStudioIn(orgIds, 'studio.gaps.flw')
  const studioDat = useStudioIn(orgIds, 'studio.gaps.dat')
  const studioOrg = useStudioIn(orgIds, 'studio.gaps.org')
  const studioSaf = useStudioIn(orgIds, 'studio.gaps.saf')
  const studioObs = useStudioIn(orgIds, 'studio.gaps.obs')
  const studioHst = useStudioIn(orgIds, 'studio.gaps.hst')
  const studioQua = useStudioIn(orgIds, 'studio.gaps.qua')
  const studioGiven = useStudioIn(orgIds, 'studio.given_projects')
  const benefit = useOpenIn(orgIds, 'cloud.adoption_numbers')
  const companyMap = useOpenIn(orgIds, 'cloud.company_map')
  const switchesOn = useSwitchesOnIn(orgIds, KIND_SWITCHES)
  return useMemo(() => typesListedFor(NOTIFICATION_TYPES_PUBLIC, { personal, benefit, companyMap, studio, studioLib, studioFlw, studioDat, studioOrg, studioSaf, studioHst, studioObs, studioQua, studioGiven, switchesOn }), [personal, benefit, companyMap, studio, studioLib, studioFlw, studioDat, studioOrg, studioSaf, studioHst, studioObs, studioQua, studioGiven, switchesOn])
}

const FAILED_KEYS = {
  save: 'web.notifications.preferences.saveFailed',
  reset: 'web.notifications.preferences.saveFailed',
  load: 'web.notifications.error.load',
  emailAgain: 'web.notifications.preferences.heldBack.failed',
} as const

function Switch({ checked, disabled, label, describedBy, onChange, name }: { checked: boolean; disabled?: boolean; label: string; describedBy?: string; onChange(next: boolean): void; name: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      data-preference-switch={name}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-60 ${checked ? 'border-accent-solid bg-accent-solid' : 'border-[color:var(--border-control)]'}`}
    >
      <span aria-hidden="true" className={`inline-block size-3.5 rounded-full shadow transition-transform ${checked ? 'translate-x-4 bg-background' : 'translate-x-0.5 bg-[color:var(--border-control)]'}`} />
    </button>
  )
}

export default function NotificationPreferencesTab() {
  const { t } = useTranslation()
  const id = useId()
  const { session } = useSession()
  const memberships = session?.memberships ?? []
  const [scope, setScope] = useState<string>(EVERY_ORG)
  const orgId = scope === EVERY_ORG || !memberships.some(m => m.orgId === scope) ? null : scope
  const store = useMemo(() => new PreferencesStore({ client: platform, failed: (kind, error) => toastError(wasMaybeDone(error) ? lastWords(error).key : FAILED_KEYS[kind]), confirmed: rows => pushStore.noteRows(rows) }), [])
  const snap = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  const push = useSyncExternalStore(pushStore.subscribe, pushStore.snapshot, pushStore.snapshot)
  const pushIs = useFlagInAny('cloud.push', memberships.map(m => m.orgId))
  const isPushOpen = pushIs === 'on'
  const hasPush = isPushOpen && push.state?.isOn === true
  // its part stands above all others: until it is known whether and what, it keeps its place, and nothing below is seen and then pushed down
  const waitsForPush = isPushOpen && (push.state ? hasPush && snap.status === 'loading' : push.status !== 'error')
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    void store.load()
  }, [store])

  // the list of the devices as it is now: one may have been allowed or ended since, in another tab or on the phone that lies beside this computer
  useEffect(() => {
    if (!isPushOpen) return
    const read = () => void pushStore.load(true)
    read()
    window.addEventListener('focus', read)
    return () => window.removeEventListener('focus', read)
  }, [isPushOpen])

  const savedRounds = snap.savedRound + push.savedRound
  const seenRounds = useRef(savedRounds)
  useEffect(() => {
    if (savedRounds === seenRounds.current) return
    seenRounds.current = savedRounds
    setSaved(true)
    const timer = setTimeout(() => setSaved(false), SAVED_MS)
    return () => clearTimeout(timer)
  }, [savedRounds])

  const mandatoryNote = `${id}-mandatory`
  const scoped = orgId ? memberships.find(m => m.orgId === orgId) : undefined
  const orgName = scoped ? spaceName(scoped, t) : ''
  // ADR 0014: the sentences about every space, and the types as they read in the chosen space (with one space, in it)
  const every = everySpaceWording(memberships)
  const iconProps = { className: 'size-4 shrink-0', 'aria-hidden': true } as const
  const scopes = [
    { id: EVERY_ORG, label: t('web.notifications.inbox.allOrganisations', every), icon: <Layers {...iconProps} /> },
    ...memberships.map(m => ({
      id: m.orgId,
      label: spaceName(m, t),
      icon: m.personal ? <UserRound {...iconProps} /> : <Building2 {...iconProps} />,
    })),
  ]
  const space = scoped ?? (memberships.length === 1 ? memberships[0] : undefined)
  const wording = spaceWording(space)
  // and without the types a personal space is never sent (a new member, single sign-on, the space's own deletion)
  const personal = space?.personal === true
  const spaces = scoped ? [scoped.orgId] : memberships.map(m => m.orgId)
  const listed = useListedTypes(spaces, personal)
  const typesOfAll = useListedTypes(memberships.map(m => m.orgId), memberships.length > 0 && memberships.every(m => m.personal === true))
  const groups = useMemo(() => typesByCategory(listed), [listed])

  // three columns of switches leave the names room on a phone only when they are close together
  const narrow = hasPush ? 'max-sm:w-16 max-sm:px-0.5' : ''

  const change = (info: NotificationTypeInfo, channel: PreferenceChannel, enabled: boolean) => store.set({ orgId, type: info.type, channel, enabled }, info)

  return (
    <div className="flex min-w-0 flex-col gap-4 sm:gap-6" data-preferences="">
      {hasPush && snap.status === 'ready' && <PushPart id={id} snap={push} memberships={memberships} types={typesOfAll} preferences={store} rows={snap.rows} saved={saved} />}
      {/* what comes from the platform a moment later has its place already */}
      {pushIs === 'wait' && <div className="-mb-4 sm:-mb-6" data-answer-waits="" />}
      {waitsForPush && <SettingsTableSkeleton />}
      {isPushOpen && push.status === 'error' && !push.state && (
        <div role="alert" className="flex items-center gap-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm text-destructive" data-push-failed="">
          <span className="flex-1">{t('web.notifications.push.loadFailed')}</span>
          <SecondaryButton onClick={() => void pushStore.load()}>{t('web.notifications.retry')}</SecondaryButton>
        </div>
      )}
      <SettingsCard id={`${id}-heading`} title={t(hasPush ? 'web.notifications.push.each' : 'web.notifications.preferences.heading')} subtitle={t(hasPush ? 'web.notifications.push.eachIntro' : 'web.notifications.preferences.intro', every)} icon={Bell}>
        <div className="flex min-w-0 flex-wrap items-end gap-3">
          <div className="flex w-60 min-w-0 max-w-full flex-col gap-1.5">
            <label id={`${id}-scope-label`} htmlFor={`${id}-scope`} className="text-label-sm font-medium">{t('web.notifications.preferences.scope')}</label>
            <ChoiceMenu
              id={`${id}-scope`}
              data-preferences-scope=""
              className="h-10 w-full"
              value={orgId ?? EVERY_ORG}
              onChange={setScope}
              sections={[{ items: scopes }]}
            />
          </div>
          {/* said once: with the part above it is said there */}
          <span role={hasPush ? undefined : 'status'} aria-hidden={hasPush || undefined} className="text-label-sm font-medium text-accent" data-preferences-saved={saved ? '' : undefined}>
            {saved ? t('web.notifications.preferences.saved') : ''}
          </span>
        </div>

        {orgId && snap.status === 'ready' && (
          hasOwnRows(snap.rows, orgId) ? (
            <div className="flex flex-wrap items-center gap-3 text-label-sm" data-preferences-own="">
              <span className="text-muted-foreground">{t('web.notifications.preferences.ownSettings', { ...spaceWording(scoped), org: orgName })}</span>
              <SecondaryButton className="ms-auto min-h-9 max-sm:w-full" onClick={() => void store.reset(orgId)} disabled={snap.resetting || snap.saving > 0} data-preferences-reset="">
                {t('web.notifications.preferences.reset')}
              </SecondaryButton>
            </div>
          ) : (
            <p className="text-label-sm text-muted-foreground" data-preferences-inherits="">{t('web.notifications.preferences.inherits', every)}</p>
          )
        )}
      </SettingsCard>

      {snap.status === 'loading' && <SettingsTableSkeleton />}
      {snap.status === 'error' && (
        <div role="alert" className="flex items-center gap-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm text-destructive">
          <span className="flex-1">{t('web.notifications.error.load')}</span>
          <SecondaryButton onClick={() => void store.load()}>{t('web.notifications.retry')}</SecondaryButton>
        </div>
      )}

      {snap.emailIsOff && <p className="rounded-md border border-border bg-sunken px-3 py-2 text-label-sm" data-preferences-no-email="">{t('web.notifications.preferences.noEmail')}</p>}

      <div role="status" className="empty:hidden" data-press-result="">
        {snap.heldBackAddress !== null ? (
          <div className="flex flex-wrap items-center gap-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm" data-preferences-held-back="">
            <p className="min-w-0 flex-1 basis-64 wrap-anywhere">
              <strong className="block font-semibold">{t('web.notifications.preferences.heldBack.title', { email: snap.heldBackAddress })}</strong>
              {t('web.notifications.preferences.heldBack.body')}
            </p>
            <SecondaryButton className="min-h-9 max-sm:w-full" disabled={snap.resetting} onClick={() => void store.emailAgain().then(() => inboxStores.reload())} data-preferences-email-again="">{t('web.notifications.preferences.heldBack.again')}</SecondaryButton>
          </div>
        ) : snap.sendsAgain !== null && <p className="rounded-md border border-border bg-sunken px-3 py-2 text-label-sm wrap-anywhere">{t('web.notifications.preferences.heldBack.done', { email: snap.sendsAgain })}</p>}
      </div>

      <p id={mandatoryNote} className="sr-only">{t('web.notifications.mandatory')}</p>

      {snap.status === 'ready' &&
        groups.map(group => (
          // WEB-12: a wide table scrolls inside its own region, which the keyboard reaches
          <div key={group.category} className="relative overflow-x-auto rounded-lg border border-border bg-raised shadow-lift-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent" role="region" aria-labelledby={`${id}-${group.category}`} tabIndex={0}>
            <table className="w-full border-collapse text-start text-label-sm" data-preferences-category={group.category}>
              <caption id={`${id}-${group.category}`} className="border-b border-border px-3 py-3 text-start text-label-lg font-semibold sm:px-5">{t(`web.notifications.categories.${group.category}`, wording)}</caption>
              <thead>
                <tr className="border-b border-border bg-sunken text-muted-foreground">
                  <th scope="col" className="px-3 py-2 text-start font-medium sm:px-5">{t('web.notifications.preferences.type')}</th>
                  <th scope="col" className={`w-20 px-2 py-1.5 text-center font-medium ${narrow}`}>{t('web.notifications.preferences.inApp')}</th>
                  {hasPush && <th scope="col" className={`w-24 px-2 py-1.5 text-center font-medium ${narrow}`}>{t('web.notifications.preferences.push')}</th>}
                  <th scope="col" className={`w-20 px-2 py-1.5 text-center font-medium ${narrow}`}>{t('web.notifications.preferences.email')}</th>
                </tr>
              </thead>
              <tbody>
                {group.types.map(info => {
                  const title = t(info.titleKey, wording)
                  const inApp = switchValue(snap.rows, orgId, info, 'in_app', snap.fixed)
                  const email = switchValue(snap.rows, orgId, info, 'email', snap.fixed)
                  const fixed = fixedIn(snap.fixed, orgId, info.type).map(one => memberships.find(m => m.orgId === one)).filter(one => one !== undefined).map(one => spaceName(one, t))
                  const fixedNote = `${id}-fixed-${info.type}`
                  // Some kinds have the same title (a document was shared: with a colleague, with a guest), so a switch also says what its kind is about
                  const about = `${id}-about-${info.type}`
                  return (
                    <tr key={info.type} className="border-b border-border/60 align-top last:border-0" data-preferences-type={info.type}>
                      <th scope="row" className="px-3 py-3 text-start font-normal sm:px-5">
                        <span className="block font-medium text-foreground">{title}</span>
                        <span id={about} className="block max-w-3xl text-muted-foreground">{t(descriptionKeyOf(info.type), wording)}</span>
                        {info.mandatory && <span className="block text-foreground/65" aria-hidden="true">{t('web.notifications.mandatory')}</span>}
                        {!info.mandatory && fixed.length > 0 && <span id={fixedNote} dir="auto" className="block text-foreground/65" data-preferences-fixed="">{t('web.notifications.preferences.fixed', { names: formatList(fixed) })}</span>}
                      </th>
                      <td className="px-2 py-2 text-center">
                        {hasSwitch(info, 'in_app') ? (
                          <Switch name={`${info.type}:in_app`} checked={inApp.enabled} disabled={inApp.locked} describedBy={inApp.locked ? `${fixedNote} ${about}` : about} label={t('web.notifications.preferences.inAppOf', { title })} onChange={next => change(info, 'in_app', next)} />
                        ) : (
                          <>
                            <span className="text-foreground/50" aria-hidden="true">{'–'}</span>
                            <span className="sr-only">{t('web.notifications.preferences.emailOnly')}</span>
                          </>
                        )}
                      </td>
                      {hasPush && (
                        <td className="px-2 py-2 text-center">
                          {hasSwitch(info, 'push') ? (
                            <Switch name={`${info.type}:push`} checked={switchValue(snap.rows, orgId, info, 'push').enabled} describedBy={about} label={t('web.notifications.preferences.pushOf', { title })} onChange={next => change(info, 'push', next)} />
                          ) : (
                            <>
                              <span className="text-foreground/50" aria-hidden="true">{'–'}</span>
                              <span className="sr-only">{t('web.notifications.preferences.neverPush')}</span>
                            </>
                          )}
                        </td>
                      )}
                      <td className="px-2 py-2 text-center">
                        <Switch
                          name={`${info.type}:email`}
                          checked={email.enabled}
                          disabled={email.locked}
                          describedBy={email.locked ? `${info.mandatory ? mandatoryNote : fixedNote} ${about}` : about}
                          label={t('web.notifications.preferences.emailOf', { title })}
                          onChange={next => change(info, 'email', next)}
                        />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ))}

      <BrowserNotificationsSection />
    </div>
  )
}

/** WEB-02's switch and the browser's permission. */
function BrowserNotificationsSection() {
  const { t } = useTranslation()
  const id = useId()
  const [permission, setPermission] = useState(() => browserNotifications.state())
  const [enabled, setEnabled] = useState<boolean | null>(null)

  useEffect(() => {
    let cancelled = false
    void (browserNotificationSwitch.getNotificationsEnabled?.() ?? Promise.resolve(true)).then(value => {
      if (!cancelled) setEnabled(Boolean(value))
    })
    return () => {
      cancelled = true
    }
  }, [])

  const turnOn = async () => {
    await browserNotificationSwitch.setNotificationsEnabled?.(true)
    setEnabled(true)
    setPermission(browserNotifications.state())
  }
  const setSwitch = async (next: boolean) => {
    await browserNotificationSwitch.setNotificationsEnabled?.(next)
    setEnabled(next)
    setPermission(browserNotifications.state())
  }

  return (
    <div data-browser-notifications={permission}>
      <SettingsCard
        id={`${id}-heading`}
        title={t('web.notifications.preferences.browser.heading')}
        subtitle={t('web.notifications.preferences.browser.intro')}
        icon={Monitor}
        accent
        action={permission === 'default' && (
          <SecondaryButton className="min-h-9 max-sm:w-full" onClick={() => void turnOn()} data-browser-notifications-on="">{t('web.notifications.preferences.browser.turnOn')}</SecondaryButton>
        )}
      >
        {permission === 'unsupported' && <p className="text-label-sm text-foreground/70">{t('web.notifications.unsupported')}</p>}
        {permission === 'denied' && <p className="text-label-sm text-foreground/70" data-browser-notifications-blocked="">{t('web.notifications.blocked')}</p>}
        {permission === 'granted' && enabled !== null && (
          <div className="flex items-center gap-3">
            <Switch name="browser" checked={enabled} label={t('web.notifications.preferences.browser.switch')} onChange={next => void setSwitch(next)} />
            <span className="text-label-sm" aria-hidden="true">{t('web.notifications.preferences.browser.switch')}</span>
          </div>
        )}
      </SettingsCard>
    </div>
  )
}
