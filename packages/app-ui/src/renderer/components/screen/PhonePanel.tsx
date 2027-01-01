/**
 * PhonePanel — a phone for the app that a cloud workspace builds (MCH-8), in the Browser panel's place beside the transcript (`LiveDock`). The runner starts it
 * (an Android emulator, or on a Mac of the organisation Xcode's simulator); its picture and a person's touches go as in the Screen panel, under the same rules: everybody in the workspace sees it, an editor
 * drives it after Take over until they give it back, and only the owner takes it from another member.
 *
 * - Before one runs it says what it is for and starts one; where none can run (the machine, its size, the licence of the Android tools) it says why instead.
 *   While the Android tools come into the workspace it says how far they are. After an end it says why.
 * - Beside the picture: Turn, Back, Home, the network, the dark theme and the language, for those who may drive; what was installed last, and how many steps of
 *   the agent's walk did what they should. The place on the map, the second phone and its end are under More.
 */
import * as React from 'react'
import { useAtom, useAtomValue } from 'jotai'
import { Check, ChevronDown, House, Maximize2, Minimize2, MapPin, Moon, MoreHorizontal, RotateCw, Smartphone, SquareStack, Undo2, WifiOff, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { ANDROID_SYSTEMS, isAndroid, PHONE_LANGUAGES, PHONE_LIMITS, RPC_CHANNELS, type PhoneAction, type PhonesState, type PhoneState, type PhoneSystem } from '@nexgile/shared/protocol'
import { browserDockTabsAtom, EMPTY_DOCK_TABS } from '@/atoms/browser-dock'
import { sessionMetaMapAtom } from '@/atoms/sessions'
import { Button } from '@/components/ui/button'
import { confirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { DropdownMenu, DropdownMenuTrigger, StyledDropdownMenuContent, StyledDropdownMenuItem, StyledDropdownMenuSeparator } from '@/components/ui/styled-dropdown'
import { useRegisterModal } from '@/context/ModalContext'
import { useMemberId, useRoleAllows, useWorkspaceAccessOrOwner } from '@/host'
import { isMac } from '@/lib/platform'
import { cn } from '@/lib/utils'
import { getSessionTitle } from '@/utils/session'
import { DockFrame } from '../browser/DockFrame'
import { LiveBrowserView } from '../browser/LiveBrowserView'
import { degrees, languageName, phoneNumber, phoneSource, shownPhone, systemName } from './phone-view'
import { PanelButton } from './ScreenPanel'
import { megabytes, screenDriver } from './screen-view'
import { useUnchangedSince } from '@/hooks/useTypedOn'

const TOAST_ID = 'workspace-phone'
const ENDED: Record<NonNullable<PhonesState['ended']>['how'], string> = {
  unused: 'cloud.phone.ended.unused',
  stopped: 'cloud.phone.ended.stopped',
  failed: 'cloud.phone.ended.failed',
  hung: 'cloud.phone.ended.hung',
}
/** What can be started here, the usual one first: phones with Android, or on a Mac of the organisation an iPhone (MCH-11). */
const systemsOf = ({ systems }: PhonesState): PhoneSystem[] => systems ?? (Object.keys(ANDROID_SYSTEMS) as PhoneSystem[])
const tell = (error: unknown) => { toast.error(error instanceof Error ? error.message : String(error), { id: TOAST_ID }) }

function Message({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div role="status" data-phone-message="" className="flex flex-1 flex-col items-center justify-center gap-1.5 overflow-y-auto px-6 py-4 text-center text-[0.8125rem] text-secondary">
      <p className="text-[0.875rem] font-medium text-foreground">{title}</p>
      {children}
    </div>
  )
}

/** While no phone runs: what one is for, why there is none, or that it comes. */
function NoPhone({ state, refused, mayStart, onStart }: { state: PhonesState; refused: string; mayStart: boolean; onStart: (system: PhoneSystem) => void }) {
  const { t } = useTranslation()
  if (state.status === 'not-here') return <Message title={t('cloud.phone.notHere')}><p className="max-w-prose">{state.reason}</p>{systemsOf(state).every(isAndroid) && <p className="max-w-prose">{t('cloud.phone.notHereHint')}</p>}</Message>
  if (state.status === 'too-small') return <Message title={t('cloud.phone.tooSmall')}><p className="max-w-prose">{t('cloud.phone.tooSmallHint')}</p></Message>
  if (state.status === 'licence') return <Message title={t('cloud.phone.licence')}><p className="max-w-prose">{t('cloud.phone.licenceHint')}</p></Message>
  return (
    <Message title={refused ? t('cloud.phone.refused') : state.ended ? t(ENDED[state.ended.how]) : t('cloud.phone.empty')}>
      {(refused || state.ended?.reason) && <p className="max-w-prose wrap-anywhere">{refused || state.ended?.reason}</p>}
      <p className="max-w-prose">{t(mayStart ? 'cloud.phone.emptyHint' : 'cloud.phone.emptyHintViewer')}</p>
      {mayStart && (
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          {systemsOf(state).map(system => (
            <Button key={system} variant="secondary" onClick={() => onStart(system)}>{t('cloud.phone.start', { system: systemName({ system }) })}</Button>
          ))}
        </div>
      )}
    </Message>
  )
}

/** A phone that is on its way. */
function Coming({ phone }: { phone: PhoneState }) {
  const { t } = useTranslation()
  if (phone.status === 'starting') return <Message title={t('cloud.phone.starting', { system: systemName(phone) })}><p>{t('cloud.phone.startingHint')}</p></Message>
  const percent = phone.percent ?? 0
  return (
    <Message title={t('cloud.phone.fetching')}>
      <div role="progressbar" aria-label={t('cloud.phone.fetching')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="mt-1 h-2 w-56 max-w-full overflow-hidden rounded-full bg-fill-pressed">
        <div className="h-full rounded-full bg-accent-solid" style={{ width: `${percent}%` }} />
      </div>
      <p>{t('cloud.phone.fetchingHint', { percent })}</p>
    </Message>
  )
}

/** Where the phone says that it is. */
function PlaceDialog({ onSet, onClose }: { onSet: (action: PhoneAction) => Promise<boolean>; onClose: () => void }) {
  const { t } = useTranslation()
  useRegisterModal(true, onClose)
  const [latitude, setLatitude] = React.useState('')
  const [longitude, setLongitude] = React.useState('')
  const [wrong, setWrong] = React.useState(false)
  const id = React.useId()
  const placeSince = useUnchangedSince(`${latitude} ${longitude}`)
  const set = async () => {
    const [north, east] = [degrees(latitude, PHONE_LIMITS.latitude), degrees(longitude, PHONE_LIMITS.longitude)]
    if (north === null || east === null) {
      setWrong(true)
      return
    }
    const isPlaceOfThen = placeSince()
    if (await onSet({ do: 'place', latitude: north, longitude: east }) && isPlaceOfThen()) onClose()
  }
  const field = (label: string, value: string, change: (value: string) => void, autoFocus = false) => (
    <label className="flex min-w-0 flex-1 flex-col gap-1.5">
      <span className="text-label font-medium">{label}</span>
      <Input value={value} inputMode="text" autoFocus={autoFocus} aria-invalid={wrong || undefined} aria-describedby={wrong ? id : undefined} onChange={(event) => { change(event.target.value); setWrong(false) }} />
    </label>
  )
  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent className="sm:max-w-[420px]">
        <form className="contents" onSubmit={(event) => { event.preventDefault(); void set() }}>
          <DialogHeader>
            <DialogTitle>{t('cloud.phone.place')}</DialogTitle>
            <DialogDescription>{t('cloud.phone.placeHint')}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap gap-3">
            {field(t('cloud.phone.latitude'), latitude, setLatitude, true)}
            {field(t('cloud.phone.longitude'), longitude, setLongitude)}
          </div>
          {wrong && <p id={id} role="alert" className="text-label text-destructive">{t('cloud.phone.placeWrong')}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit">{t('cloud.phone.setPlace')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** The buttons of a phone; pressed ones say so with their state too. */
function PhoneButtons({ phone, busy, act }: { phone: PhoneState; busy: boolean; act: (action: PhoneAction) => void }) {
  const { t } = useTranslation()
  const locale = shownLocale('en')
  const offered = (PHONE_LANGUAGES as readonly string[]).includes(phone.language)
  const language = languageName(phone.language, offered, locale)
  const button = (label: string, Icon: typeof Moon, action: PhoneAction, pressed?: boolean, missing?: string) => (
    <Button
      variant="secondary" size="sm" aria-disabled={busy || missing !== undefined || undefined} aria-pressed={pressed} title={missing} aria-description={missing}
      onClick={() => { if (!busy && missing === undefined) act(action) }}
      // grey is only what it does not have: while the phone does something, nothing flickers
      className={cn('aria-pressed:bg-accent-tint aria-pressed:text-accent', missing !== undefined && 'cursor-not-allowed opacity-50')}
    >
      <Icon aria-hidden="true" />{label}
    </Button>
  )
  /** What an iPhone does not have stays there, grey, and says why. */
  const unlessIphone = (why: string) => (isAndroid(phone.system) ? undefined : t(why))
  return (
    <div role="group" aria-label={t('cloud.phone.buttons')} data-phone-buttons="" className="flex flex-wrap gap-1.5">
      {button(t('cloud.phone.turn'), RotateCw, { do: 'turn' })}
      {button(t('cloud.phone.back'), Undo2, { do: 'back' }, undefined, unlessIphone('cloud.phone.iphoneNoBack'))}
      {button(t('cloud.phone.home'), House, { do: 'home' })}
      {button(t('cloud.phone.noNetwork'), WifiOff, { do: 'network', on: !phone.hasNetwork }, !phone.hasNetwork, unlessIphone('cloud.phone.iphoneNoNetwork'))}
      {button(t('cloud.phone.dark'), Moon, { do: 'dark', on: !phone.isDark }, phone.isDark)}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="secondary" size="sm" aria-label={t('cloud.phone.language', { language })}>{language}<ChevronDown aria-hidden="true" /></Button>
        </DropdownMenuTrigger>
        <StyledDropdownMenuContent align="start">
          {PHONE_LANGUAGES.map(tag => (
            <StyledDropdownMenuItem key={tag} role="menuitemradio" aria-checked={tag === phone.language} onSelect={() => { if (tag !== phone.language) act({ do: 'language', language: tag }) }}>
              <Check aria-hidden="true" className={tag === phone.language ? undefined : 'invisible'} />
              {languageName(tag, true, locale)}
            </StyledDropdownMenuItem>
          ))}
        </StyledDropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

export function PhonePanel({ dockId, sessionId, state, leading, onClose }: {
  dockId: string
  sessionId: string | undefined
  state: PhonesState
  leading: React.ReactNode
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [docks, setDocks] = useAtom(browserDockTabsAtom)
  const expanded = docks[dockId]?.expanded ?? false
  const memberId = useMemberId()
  const owner = useWorkspaceAccessOrOwner() === 'owner'
  const mayDrive = useRoleAllows(RPC_CHANNELS.phone.TAKEOVER)
  const sessions = useAtomValue(sessionMetaMapAtom)
  const [chosen, setChosen] = React.useState<string>()
  /** Why the start that they asked for last was refused, such as for too little memory. */
  const [refused, setRefused] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [placing, setPlacing] = React.useState(false)
  const [source] = React.useState(() => phoneSource(isMac))
  const headRef = React.useRef<HTMLDivElement>(null)

  const phone = shownPhone(state, chosen, sessionId)
  const running = phone?.status === 'running'
  const driver = screenDriver(phone ?? {}, { sub: memberId, sessionId })
  const driving = driver.kind === 'you'
  /** The buttons are theirs who drives, or any editor's while nobody does. */
  const mayUse = mayDrive && (driving || !phone?.holder)
  const member = driver.kind === 'member' ? driver.name || t('cloud.browser.anotherMember') : ''
  const otherChat = driver.kind === 'other-agent' ? sessions.get(driver.sessionId) : undefined
  const drives = driver.kind === 'you' ? t('cloud.screen.youDrive')
    : driver.kind === 'member' ? t('cloud.screen.memberDrives', { name: member })
      : driver.kind === 'agent' ? t('cloud.screen.agentDrives')
        : driver.kind === 'nobody' ? t('cloud.screen.nobodyDrives')
          : otherChat ? t('cloud.screen.otherChatDrives', { chat: getSessionTitle(otherChat) }) : t('cloud.screen.otherAgentDrives')

  const { phone: api } = window.electronAPI
  const takeOver = () => { if (phone) void api.takeover(phone.id, 'take-over').catch(tell) }
  const giveBack = () => { if (phone) void api.takeover(phone.id, 'give-back').catch(tell) }
  const close = () => {
    if (driving && phone) void api.takeover(phone.id, 'panel-closed').catch(() => {})
    onClose()
  }
  const act = async (action: PhoneAction): Promise<boolean> => {
    if (!phone) return false
    setBusy(true)
    try {
      await api.do(phone.id, action)
      return true
    } catch (error) {
      tell(error)
      return false
    } finally {
      setBusy(false)
    }
  }
  const start = async (system: PhoneSystem) => {
    const before = new Set(state.phones.map(({ id }) => id))
    setRefused('')
    try {
      const { phones } = await api.start(system)
      setChosen(phones.find(({ id }) => !before.has(id))?.id)
    } catch (error) {
      setRefused(error instanceof Error ? error.message : String(error))
    }
  }
  const end = async () => {
    if (!phone) return
    const sure = await confirmDialog({ title: t('cloud.phone.endTitle'), description: t('cloud.phone.endHint'), confirmLabel: t('cloud.phone.end') })
    if (sure) await api.stop(phone.id).catch(tell)
  }

  const name = phone ? t('cloud.phone.title', { system: systemName(phone) }) : t('cloud.phone.name')
  /** Beside a phone that runs: why there is no second one. */
  const otherOne = refused ? `${t('cloud.phone.otherRefused')} ${refused}`
    : state.ended?.how === 'failed' || state.ended?.how === 'hung' ? `${t('cloud.phone.otherBroke')} ${state.ended.reason ?? ''}`.trim() : ''
  const isWide = phone ? phone.size.width > phone.size.height : false
  return (
    <DockFrame data-phone-panel="" role="region" aria-label={t('cloud.phone.name')} expanded={expanded} resizeLabel={t('cloud.phone.resizePanel')}>
      <div ref={headRef} data-phone-head="" className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-subtle px-2 py-1.5">
        {leading}
        {running && <span role="status" data-phone-driver={driver.kind} title={drives} className="min-w-0 truncate text-[0.8125rem] text-secondary">{drives}</span>}
        <span className="ml-auto" />
        {running && mayDrive && (
          driving ? <Button variant="secondary" onClick={giveBack}>{t('cloud.screen.giveBack')}</Button>
            : driver.kind !== 'member' ? <Button onClick={takeOver}>{t('cloud.screen.takeOver')}</Button>
              : owner ? <Button onClick={takeOver} className="max-w-full"><span className="truncate">{t('cloud.browser.ownerTakeOver', { name: member })}</span></Button>
                : null
        )}
        {phone && mayUse && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={t('cloud.phone.more')} className="text-secondary hover:text-foreground"><MoreHorizontal /></Button>
            </DropdownMenuTrigger>
            <StyledDropdownMenuContent align="end">
              {running && <StyledDropdownMenuItem onSelect={() => { void act({ do: 'recents' }) }}><SquareStack aria-hidden="true" />{t('cloud.phone.recents')}</StyledDropdownMenuItem>}
              {running && <StyledDropdownMenuItem onSelect={() => setPlacing(true)}><MapPin aria-hidden="true" />{t('cloud.phone.placeItem')}</StyledDropdownMenuItem>}
              {state.phones.length < PHONE_LIMITS.phones && systemsOf(state).map(system => (
                <StyledDropdownMenuItem key={system} onSelect={() => { void start(system) }}><Smartphone aria-hidden="true" />{t('cloud.phone.startSecond', { system: systemName({ system }) })}</StyledDropdownMenuItem>
              ))}
              {(running || state.phones.length < PHONE_LIMITS.phones) && <StyledDropdownMenuSeparator />}
              <StyledDropdownMenuItem onSelect={() => { void end() }}><X aria-hidden="true" />{t('cloud.phone.end')}</StyledDropdownMenuItem>
            </StyledDropdownMenuContent>
          </DropdownMenu>
        )}
        <PanelButton
          label={expanded ? t('browser.collapse') : t('browser.expand')}
          onClick={() => setDocks(all => ({ ...all, [dockId]: { ...(all[dockId] ?? EMPTY_DOCK_TABS), expanded: !expanded } }))}
        >
          {expanded ? <Minimize2 /> : <Maximize2 />}
        </PanelButton>
        <PanelButton label={t('cloud.phone.closePane')} onClick={close}><X /></PanelButton>
      </div>
      {state.phones.length > 1 && phone && (
        <div role="group" aria-label={t('cloud.phone.which')} data-phone-choice="" className="flex shrink-0 flex-wrap gap-1.5 border-b border-subtle px-3 py-2">
          {state.phones.map(one => (
            <Button key={one.id} variant="secondary" size="sm" aria-pressed={one.id === phone.id} onClick={() => setChosen(one.id)} className="aria-pressed:bg-accent-tint aria-pressed:text-accent">
              {t('cloud.phone.numbered', { number: phoneNumber(one), system: systemName(one) })}
            </Button>
          ))}
        </div>
      )}
      {!phone ? <NoPhone state={state} refused={refused} mayStart={mayDrive} onStart={(system) => { void start(system) }} /> : !running ? <Coming phone={phone} /> : (
        <div className="[container-type:size] min-h-0 flex-1 overflow-y-auto p-3">
          <div className={cn('flex flex-col-reverse gap-4', !isWide && '@md:flex-row-reverse')}>
            {/* First for the keyboard, though it stands behind the picture: the picture keeps Tab for the app while somebody drives */}
            <div className="flex min-w-0 flex-1 flex-col gap-2.5 text-[0.8125rem] text-secondary">
              <h3 className="text-[0.875rem] font-medium text-foreground">{name}</h3>
              {otherOne && <p role="status" data-phone-message="" className="wrap-anywhere">{otherOne}</p>}
              {mayUse && <PhoneButtons phone={phone} busy={busy} act={(action) => { void act(action) }} />}
              {!mayUse && (!phone.hasNetwork || phone.isDark) && <p>{[...(phone.hasNetwork ? [] : [t('cloud.phone.noNetwork')]), ...(phone.isDark ? [t('cloud.phone.dark')] : [])].join(' · ')}</p>}
              <p data-phone-line="" className="wrap-anywhere">
                {!phone.installed ? t('cloud.phone.nothingInstalled') : phone.installed.seconds === undefined ? t('cloud.phone.isInstalled', { app: phone.installed.app }) : t('cloud.phone.installed', { app: phone.installed.app, seconds: phone.installed.seconds })}
                {phone.walk && phone.walk.steps > 0 && ` ${t('cloud.phone.walk', { count: phone.walk.steps, right: phone.walk.right })}`}
              </p>
              <p className="wrap-anywhere">
                {[
                  ...(phone.memoryBytes ? [t('cloud.screen.memory', { count: megabytes(phone.memoryBytes) })] : []),
                  t('cloud.screen.endsAfter', { count: PHONE_LIMITS.unusedMs / 60_000 }),
                ].join(' · ')}
              </p>
              <p className="flex flex-wrap items-center gap-1.5 text-foreground">
                {t(isAndroid(phone.system) ? 'cloud.phone.iphone' : 'cloud.phone.android')}{' '}
                <span className="rounded-full bg-info-tint px-2 py-0.5 text-info">{t(isAndroid(phone.system) ? 'cloud.phone.iphoneNeedsMac' : 'cloud.phone.androidNeedsLinux')}</span>
              </p>
              {driving && phone.agentSessionId && <p role="status">{t('cloud.phone.agentWaits')}</p>}
            </div>
            {/* As large as the panel allows, in the shape of the phone; in a low one it keeps a size one can read, and the panel scrolls. Where the buttons stand below it, their beginning shows */}
            <div
              data-phone-frame={isWide ? 'turned' : 'upright'}
              style={{ aspectRatio: `${phone.size.width} / ${phone.size.height}` }}
              className={cn('flex shrink-0 flex-col self-start overflow-hidden rounded-2xl border-4 border-foreground bg-fill-hover', isWide ? 'w-full' : 'h-[max(20rem,min(42rem,100cqh-3rem))] max-w-full @md:h-[max(20rem,min(42rem,100cqh))]')}
            >
              <LiveBrowserView
                key={phone.id}
                instanceId={phone.id}
                source={source}
                pageName={phone.app ?? name}
                interactive={driving}
                fitted={false}
                withheld={false}
                pageRevision={0}
                onLeave={() => headRef.current?.querySelector<HTMLElement>('button:not([tabindex="-1"])')?.focus()}
                className="bg-transparent"
              />
            </div>
          </div>
        </div>
      )}
      {placing && <PlaceDialog onSet={act} onClose={() => setPlacing(false)} />}
    </DockFrame>
  )
}
