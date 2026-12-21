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
 * It shows only once the tab knows who is signed in; it never asks for the session itself, so a
 * page that does not need it (the not-found page, the development runner) sends no request.
 */
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import { useTranslation } from 'react-i18next'
import { DropdownMenu, DropdownMenuTrigger, StyledDropdownMenuContent, StyledDropdownMenuItem, StyledDropdownMenuSeparator } from '@nexgile/ui/ui/styled-dropdown'
import { Building2, ChevronDown, UserRound } from 'lucide-react'
import { nameProps, shortName } from './display'
import { orgSwitchPath, switcherOrg } from './org-switch'
import { currentPath, navigateShell, useShellPath } from './router'
import { sessionStore, useKnownSession, type Membership } from './session'
import { spaceWording } from './space-wording'
import { organisationsOf, PERSONAL_SPACE_ONLY_YOU_KEY, personalSpaceOf, spaceName } from './spaces'

const ROLE_KEYS = {
  owner: 'web.orgs.role.owner',
  admin: 'web.orgs.role.admin',
  editor: 'web.orgs.role.editor',
  viewer: 'web.orgs.role.viewer',
} as const

export function useRoleLabel(): (role: Membership['role']) => string {
  const { t } = useTranslation()
  return role => t(ROLE_KEYS[role] ?? ROLE_KEYS.viewer)
}

export function OrgSwitcher() {
  const { t } = useTranslation()
  const roleLabel = useRoleLabel()
  const snap = useKnownSession()
  const path = useShellPath()
  if (snap.state !== 'signed-in' || !snap.session) return null
  const { memberships, currentOrgId, user } = snap.session
  // The page's organisation, not whichever another tab of this session made current since (org-switch.ts)
  const current = switcherOrg(memberships, currentOrgId, path)
  const personal = personalSpaceOf(memberships)
  const organisations = organisationsOf(memberships)
  // A personal space is named by the word for it and has no role to show (ADR 0014)
  const currentName = current ? spaceName(current, t) : ''
  const label = current ? shortName(currentName, 40) : t('web.orgs.switcher.choose')
  const role = current && !current.personal ? roleLabel(current.role) : null
  const SpaceIcon = current?.personal ? UserRound : Building2
  const itemClass = 'relative flex min-h-row-menu cursor-default items-center gap-2 rounded-md pl-7 pr-3 text-label outline-hidden select-none hover:bg-fill-hover focus:bg-fill-hover'
  const check = (
    <span className="absolute left-2 flex w-4 justify-center" aria-hidden="true">
      <DropdownMenuPrimitive.ItemIndicator>✓</DropdownMenuPrimitive.ItemIndicator>
    </span>
  )
  return (
    // WEB-12: the organisations, a navigation landmark of the shell's header
    // On narrow screens the text truncates before the arrow or its button disappears.
    <nav aria-label={t('web.a11y.organisations')} className="min-w-8 sm:min-w-14">
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger
          className="flex h-8 w-full max-w-60 min-w-0 items-center justify-between gap-0.5 rounded-lg border border-border bg-background px-1 text-label-sm text-foreground hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent data-[state=open]:bg-fill-hover sm:h-9 sm:gap-2 sm:px-2.5"
          aria-label={!current ? t('web.orgs.switcher.choose') : t('web.orgs.switcher.label', { ...spaceWording(current), current: `${currentName}, ${roleLabel(current.role)}` })}
          title={current ? `${currentName}${role ? ` · ${role}` : ''}` : undefined}
          data-org-switcher=""
        >
          <SpaceIcon aria-hidden="true" className="hidden size-4 shrink-0 text-muted-foreground sm:block" />
          <span className="min-w-0 truncate">
            <span className="font-semibold">{label}</span>
            {role && <span className="hidden text-muted-foreground sm:inline">{` · ${role}`}</span>}
          </span>
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
        <StyledDropdownMenuContent align="end" minWidth="min-w-56" className="max-w-[min(22rem,calc(100vw-2rem))]">
          {/* The person, before the places: their own name is not an organisation's (ADR 0014) */}
          <DropdownMenuPrimitive.Label className="flex flex-col px-2 pt-1.5 pb-1" data-signed-in-as="">
            <span className="sr-only">{t('web.orgs.switcher.signedInAs')}</span>
            {user.displayName && <span className="truncate text-label font-semibold text-foreground" {...nameProps(user.displayName, 40)} />}
            <span className="truncate text-label-sm text-foreground/60">{user.email}</span>
          </DropdownMenuPrimitive.Label>
          <StyledDropdownMenuSeparator />
          {memberships.length > 0 && (
            <>
              <DropdownMenuPrimitive.RadioGroup value={current?.orgId ?? ''} onValueChange={orgId => {
                const org = memberships.find(m => m.orgId === orgId)
                if (org) navigateShell(orgSwitchPath(currentPath(), org.slug))
              }}
              >
                {personal && (
                  <DropdownMenuPrimitive.RadioItem key={personal.orgId} value={personal.orgId} data-org-slug={personal.slug} data-personal-space="" className={itemClass}>
                    {check}
                    <span className="min-w-0 flex-1 truncate">{spaceName(personal, t)}</span>
                    <span className="text-label-sm text-foreground/60">{t(PERSONAL_SPACE_ONLY_YOU_KEY)}</span>
                  </DropdownMenuPrimitive.RadioItem>
                )}
                {organisations.length > 0 && (
                  <DropdownMenuPrimitive.Label className="px-2 pt-1 pb-0.5 text-label-sm text-foreground/60">{t('web.orgs.switcher.heading')}</DropdownMenuPrimitive.Label>
                )}
                {organisations.map(org => (
                  <DropdownMenuPrimitive.RadioItem key={org.orgId} value={org.orgId} data-org-slug={org.slug} className={itemClass}>
                    {check}
                    <span className="min-w-0 flex-1 truncate" {...nameProps(org.name, 40)} />
                    <span className="text-label-sm text-foreground/60">{roleLabel(org.role)}</span>
                  </DropdownMenuPrimitive.RadioItem>
                ))}
              </DropdownMenuPrimitive.RadioGroup>
              <StyledDropdownMenuSeparator />
            </>
          )}
          {current && (
            <StyledDropdownMenuItem onSelect={() => navigateShell(`/o/${encodeURIComponent(current.slug)}/settings/general`)} data-org-settings-link="">
              {t('web.orgs.switcher.settings')}
            </StyledDropdownMenuItem>
          )}
          {!personal && <StyledDropdownMenuItem onSelect={() => navigateShell('/welcome')} data-start-personal="">{t('web.orgs.switcher.startPersonal')}</StyledDropdownMenuItem>}
          <StyledDropdownMenuItem onSelect={() => navigateShell('/orgs/new')}>{t('web.orgs.switcher.create')}</StyledDropdownMenuItem>
          <StyledDropdownMenuItem onSelect={() => navigateShell('/account')}>{t('web.orgs.switcher.account')}</StyledDropdownMenuItem>
          <StyledDropdownMenuSeparator />
          <StyledDropdownMenuItem onSelect={() => void sessionStore.signOut()}>{t('web.signOut.action')}</StyledDropdownMenuItem>
        </StyledDropdownMenuContent>
      </DropdownMenu>
    </nav>
  )
}
