/**
 * The switcher in the shell's header (WEB-03 step 8, ADR 0014): where the person is working. In an
 * organisation it shows the organisation's name and the person's role; in their personal space the
 * word for it ("Personal"), with no role, because nobody else is in it. Its menu says first who is
 * signed in (their name and email address: the person, apart from where they work), then lists the
 * personal space ("Only you") and the organisations under their own heading (name and role), the
 * current one checked; then the current one's Settings (WEB-07), Start a personal space (for someone
 * who has none: `/welcome` has the choice), Create organisation, Account and Sign out.
 * Choosing one navigates to its Agents home (its Specs home from the Specs area, `org-switch.ts`);
 * `OrgRoute` makes the switch. Radix's menu (through `@nexgile/ui`): `aria-expanded` on the button,
 * arrow keys, Home and End, typeahead, Enter, Escape.
 *
 * SGN-2.2: the organisations that have the person as a guest come last, under their own heading, each with what it
 * shared with them; they are read when the menu opens. On a guest's page the switcher names that organisation.
 *
 * It shows only once the tab knows who is signed in; it never asks for the session itself, so a
 * page that does not need it (the not-found page, the development runner) sends no request.
 */
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import { useTranslation } from 'react-i18next'
import { DropdownMenu, DropdownMenuTrigger, StyledDropdownMenuContent, StyledDropdownMenuItem, StyledDropdownMenuSeparator } from '@nexgile/ui/ui/styled-dropdown'
import { Building2, Cable, Check, ChevronDown, CircleUserRound, LogOut, Plus, Settings2, Share2, UserRound, UserRoundPlus } from 'lucide-react'
import { useGuestOrgs } from '../guest/orgs'
import { guestHomePath, guestSlugOfPath } from '../guest/paths'
import { useChatsHere } from './chats-here'
import { shortName } from './display'
import { HEADER_MENU_ACTION, HEADER_MENU_PANEL, HEADER_MENU_SEPARATOR } from './header-menu'
import { useScrollableMenu } from './menu-scroll'
import { orgSwitchPath, switcherOrg } from './org-switch'
import { guestSlugHere } from './product-area'
import { currentPath, leaving, navigateShell, useShellPath } from './router'
import { sessionStore, useKnownSession, type Membership } from './session'
import { spaceWording } from './space-wording'
import { organisationsOf, PERSONAL_SPACE_ONLY_YOU_KEY, personalSpaceOf, spaceName } from './spaces'

/**
 * What the button reads out on a guest's page. It holds what the button shows, the organisation's name and then the word
 * for a guest, in that order: somebody who speaks to their computer says the words they see (WCAG 2.5.3).
 */
export function guestReadOut(name: string, t: (key: string, values?: Record<string, unknown>) => string): string {
  return t('web.guest.switcher.label', { name, role: t('web.guest.switcher.guest') })
}

const ROLE_KEYS = {
  owner: 'web.orgs.role.owner',
  admin: 'web.orgs.role.admin',
  editor: 'web.orgs.role.editor',
  viewer: 'web.orgs.role.viewer',
} as const

/** From this many on the organisations have a scrolling list of their own: the settings, the account and "Sign out" below it stay in sight. */
const MANY_ORGANISATIONS = 8

/** Shows the one where the person works, in the middle of the list, when the menu opens. The page behind it does not move. */
function showCurrent(list: HTMLDivElement | null): void {
  const current = list?.querySelector<HTMLElement>('[data-state="checked"]')
  if (list && current) list.scrollTop += current.getBoundingClientRect().top - list.getBoundingClientRect().top - (list.clientHeight - current.offsetHeight) / 2
}

function SpaceMenuItem({ space, label, detail }: { space: Membership; label: string; detail: string }) {
  const Icon = space.personal ? UserRound : Building2
  return (
    <DropdownMenuPrimitive.RadioItem
      value={space.orgId}
      data-org-slug={space.slug}
      data-personal-space={space.personal ? '' : undefined}
      className="group/space relative flex min-h-10 cursor-default items-center gap-2 rounded-lg py-1.5 ps-2 pe-8 text-label outline-hidden select-none data-[highlighted]:bg-fill-hover data-[highlighted]:hover:inset-ring-1 data-[highlighted]:hover:inset-ring-border data-[state=checked]:bg-accent-tint data-[state=checked]:data-[highlighted]:hover:inset-ring-accent"
    >
      <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-md bg-sunken text-muted-foreground group-data-[state=checked]/space:bg-background group-data-[state=checked]/space:text-accent">
        <Icon className="size-4" />
      </span>
      <span className="line-clamp-2 min-w-0 flex-1 font-medium wrap-anywhere" title={label}>{shortName(label, 40)}</span>
      <span className="max-w-[45%] truncate rounded-md bg-background px-1.5 py-0.5 text-caption font-medium text-muted-foreground" title={detail}>{detail}</span>
      <DropdownMenuPrimitive.ItemIndicator aria-hidden="true" className="absolute end-2.5 text-accent">
        <Check className="size-4" />
      </DropdownMenuPrimitive.ItemIndicator>
    </DropdownMenuPrimitive.RadioItem>
  )
}

/** The organisations the person is a guest of (SGN-2.2), read when the menu opens; most people have none. */
function GuestOrgItems({ slug }: { slug: string | null }) {
  const { t } = useTranslation()
  const { items } = useGuestOrgs(true)
  if (items.length === 0) return null
  return (
    <>
      <DropdownMenuPrimitive.Group className="grid grid-cols-1 gap-1" data-guest-orgs="">
        <DropdownMenuPrimitive.Label className="px-2.5 pt-1 pb-1.5 text-caption font-semibold text-muted-foreground">{t('web.guest.switcher.heading')}</DropdownMenuPrimitive.Label>
        {items.map(org => (
          <StyledDropdownMenuItem key={org.orgId} className={HEADER_MENU_ACTION} onSelect={() => navigateShell(guestHomePath(org.slug), { byLink: true })} aria-current={org.slug === slug ? 'page' : undefined} data-guest-org={org.slug}>
            <Share2 aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate" title={org.name}>{shortName(org.name, 40)}</span>
          </StyledDropdownMenuItem>
        ))}
      </DropdownMenuPrimitive.Group>
      <StyledDropdownMenuSeparator className={HEADER_MENU_SEPARATOR} />
    </>
  )
}

/** On a computer that others use, somebody takes the chats with them that are in this browser only. Nobody else sees the line. */
function SignOutWithChats({ person }: { person: string }) {
  const { t } = useTranslation()
  if (!useChatsHere(person)) return null
  return (
    <StyledDropdownMenuItem className={HEADER_MENU_ACTION} variant="destructive" onSelect={() => leaving(() => void sessionStore.signOut({ forgetsChats: true }), { signsOut: true })} data-sign-out-chats="">
      <LogOut aria-hidden="true" />
      {t('web.signOut.chats.action')}
    </StyledDropdownMenuItem>
  )
}

export function useRoleLabel(): (role: Membership['role']) => string {
  const { t } = useTranslation()
  return role => t(ROLE_KEYS[role] ?? ROLE_KEYS.viewer)
}

export function OrgSwitcher() {
  const { t } = useTranslation()
  const roleLabel = useRoleLabel()
  const menu = useScrollableMenu()
  const snap = useKnownSession()
  const path = useShellPath()
  const guestSlug = snap.session ? guestSlugHere(path, snap.session.memberships) : null
  const guests = useGuestOrgs(guestSlug !== null && snap.state === 'signed-in')
  if (snap.state !== 'signed-in' || !snap.session) return null
  const { memberships, currentOrgId, user } = snap.session
  // The page's organisation, not whichever another tab of this session made current since (org-switch.ts)
  const guestOf = guestSlug === null ? undefined : guests.items.find(org => org.slug === guestSlug)
  const current = guestOf || guestSlugOfPath(path) !== null ? undefined : switcherOrg(memberships, currentOrgId, path)
  const personal = personalSpaceOf(memberships)
  const organisations = organisationsOf(memberships)
  const isLong = organisations.length >= MANY_ORGANISATIONS
  // A personal space is named by the word for it and has no role to show (ADR 0014)
  const currentName = current ? spaceName(current, t) : (guestOf?.name ?? '')
  // The whole name: the button cuts it to its width, and what is read out holds what is seen
  const label = currentName || t('web.orgs.switcher.choose')
  const role = guestOf ? t('web.guest.switcher.guest') : current && !current.personal ? roleLabel(current.role) : null
  const SpaceIcon = current?.personal ? UserRound : Building2
  return (
    // WEB-12: the organisations, a navigation landmark of the shell's header
    // On narrow screens the text truncates before the arrow or its button disappears.
    <nav aria-label={t('web.a11y.organisations')} className="min-w-8 sm:min-w-14">
      <DropdownMenu {...menu.root}>
        <DropdownMenuTrigger ref={menu.trigger}
          autoMirrorHoverToOpen={false}
          className="group/switcher flex h-8 w-full max-w-60 min-w-0 items-center justify-between gap-0.5 rounded-lg border border-border bg-background px-1 text-label-sm text-foreground hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent data-[state=open]:border-accent/30 data-[state=open]:bg-accent-tint sm:h-9 sm:gap-2 sm:px-2.5"
          aria-label={guestOf ? guestReadOut(guestOf.name, t) : !current ? t('web.orgs.switcher.choose') : t('web.orgs.switcher.label', { ...spaceWording(current), current: `${currentName}, ${roleLabel(current.role)}` })}
          title={currentName ? `${currentName}${role ? ` · ${role}` : ''}` : undefined}
          data-org-switcher=""
        >
          <SpaceIcon aria-hidden="true" className="hidden size-4 shrink-0 text-muted-foreground sm:block" />
          <span className="min-w-0 truncate" dir="auto">
            <span className={`font-semibold${currentName ? '' : ' max-sm:hidden'}`}>{label}</span>
            {!currentName && <span className="font-semibold sm:hidden">{t('web.orgs.switcher.chooseShort')}</span>}
            {role && <span className="hidden text-muted-foreground sm:inline">{` · ${role}`}</span>}
          </span>
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground group-data-[state=open]/switcher:rotate-180 group-data-[state=open]/switcher:text-accent motion-safe:transition-transform" />
        </DropdownMenuTrigger>
        <StyledDropdownMenuContent {...menu.content} align="end" sideOffset={8} collisionPadding={12} minWidth="min-w-0" className={`${HEADER_MENU_PANEL} w-72 ${isLong ? 'max-h-(--radix-dropdown-menu-content-available-height)' : ''}`}>
          {/* The person, before the places: their own name is not an organisation's (ADR 0014) */}
          <DropdownMenuPrimitive.Label className="flex shrink-0 items-center gap-2.5 rounded-xl bg-sunken p-2.5" data-signed-in-as="">
            <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-accent-tint text-accent">
              <UserRound className="size-4" />
            </span>
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="sr-only">{t('web.orgs.switcher.signedInAs')}</span>
              {user.displayName && <span className="truncate text-label font-semibold text-foreground" title={user.displayName}>{shortName(user.displayName, 40)}</span>}
              <span className="truncate text-label-sm text-muted-foreground" title={user.email ?? undefined}>{user.email}</span>
            </span>
          </DropdownMenuPrimitive.Label>
          <StyledDropdownMenuSeparator className={HEADER_MENU_SEPARATOR} />
          {memberships.length > 0 && (
            <>
              <DropdownMenuPrimitive.RadioGroup
                // a long list gives way, so that what stands below it has its place in the menu
                className={isLong ? 'flex min-h-40 flex-col gap-1' : 'grid grid-cols-1 gap-1'}
                value={current?.orgId ?? ''}
                onValueChange={orgId => {
                  const org = memberships.find(m => m.orgId === orgId)
                  if (org) navigateShell(orgSwitchPath(currentPath(), org.slug), { byLink: true })
                }}
              >
                {personal && (
                  <SpaceMenuItem space={personal} label={spaceName(personal, t)} detail={t(PERSONAL_SPACE_ONLY_YOU_KEY)} />
                )}
                {organisations.length > 0 && (
                  <DropdownMenuPrimitive.Label className="px-2.5 pt-1 pb-1.5 text-caption font-semibold text-muted-foreground">{t('web.orgs.switcher.heading')}</DropdownMenuPrimitive.Label>
                )}
                <div ref={showCurrent} className={`grid grid-cols-1 gap-1 ${isLong ? 'min-h-0 max-h-[40vh] overflow-y-auto overscroll-contain' : ''}`}>
                  {organisations.map(org => (
                    <SpaceMenuItem key={org.orgId} space={org} label={org.name} detail={roleLabel(org.role)} />
                  ))}
                </div>
              </DropdownMenuPrimitive.RadioGroup>
              <StyledDropdownMenuSeparator className={HEADER_MENU_SEPARATOR} />
            </>
          )}
          <GuestOrgItems slug={guestSlug} />
          {current && (
            <StyledDropdownMenuItem className={HEADER_MENU_ACTION} onSelect={() => navigateShell(`/o/${encodeURIComponent(current.slug)}/settings/general`, { byLink: true })} data-org-settings-link="">
              <Settings2 aria-hidden="true" />
              {t('web.orgs.switcher.settings')}
            </StyledDropdownMenuItem>
          )}
          {!personal && !snap.session.isSingleOrg && (
            <StyledDropdownMenuItem className={HEADER_MENU_ACTION} onSelect={() => navigateShell('/welcome', { byLink: true })} data-start-personal="">
              <UserRoundPlus aria-hidden="true" />
              {t('web.orgs.switcher.startPersonal')}
            </StyledDropdownMenuItem>
          )}
          {!snap.session.isSingleOrg && (
            <StyledDropdownMenuItem className={HEADER_MENU_ACTION} onSelect={() => navigateShell('/orgs/new', { byLink: true })}>
              <Plus aria-hidden="true" />
              {t('web.orgs.switcher.create')}
            </StyledDropdownMenuItem>
          )}
          {/* SWI-2: for the people who run the product, whom the settings of the installation name */}
          {snap.session.operates && (
            <StyledDropdownMenuItem className={HEADER_MENU_ACTION} onSelect={() => navigateShell('/operate/connections', { byLink: true })} data-operate-connections="">
              <Cable aria-hidden="true" />
              {t('web.orgs.switcher.connections')}
            </StyledDropdownMenuItem>
          )}
          <StyledDropdownMenuItem className={HEADER_MENU_ACTION} onSelect={() => navigateShell('/account', { byLink: true })}>
            <CircleUserRound aria-hidden="true" />
            {t('web.orgs.switcher.account')}
          </StyledDropdownMenuItem>
          <StyledDropdownMenuSeparator className={HEADER_MENU_SEPARATOR} />
          <StyledDropdownMenuItem className={HEADER_MENU_ACTION} variant="destructive" onSelect={() => leaving(() => void sessionStore.signOut(), { signsOut: true })}>
            <LogOut aria-hidden="true" />
            {t('web.signOut.action')}
          </StyledDropdownMenuItem>
          <SignOutWithChats person={snap.session.user.id} />
        </StyledDropdownMenuContent>
      </DropdownMenu>
    </nav>
  )
}
