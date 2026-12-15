/**
 * The organisation switcher in the shell's header (WEB-03 step 8): the current organisation's name
 * and the person's role; its menu lists every membership (name and role, the current one checked),
 * then the current organisation's Settings (WEB-07), Create organisation, Account and Sign out.
 * Choosing an organisation navigates to its Agents home (its Specs home from the Specs area,
 * `org-switch.ts`); `OrgRoute` makes the switch. Radix's menu (through `@nexgile/ui`):
 * `aria-expanded` on the button, arrow keys, Home and End, typeahead, Enter, Escape.
 *
 * It shows only once the tab knows who is signed in; it never asks for the session itself, so a
 * page that does not need it (the not-found page, the development runner) sends no request.
 */
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import { useTranslation } from 'react-i18next'
import { DropdownMenu, DropdownMenuTrigger, StyledDropdownMenuContent, StyledDropdownMenuItem, StyledDropdownMenuSeparator } from '@nexgile/ui/ui/styled-dropdown'
import { nameProps, shortName } from './display'
import { orgSwitchPath, switcherOrg } from './org-switch'
import { currentPath, navigateShell, useShellPath } from './router'
import { sessionStore, useKnownSession, type Membership } from './session'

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
  const { memberships, currentOrgId } = snap.session
  // The page's organisation, not whichever another tab of this session made current since (org-switch.ts)
  const current = switcherOrg(memberships, currentOrgId, path)
  const label = current ? `${shortName(current.name, 40)} · ${roleLabel(current.role)}` : t('web.orgs.switcher.choose')
  return (
    // WEB-12: the organisations, a navigation landmark of the shell's header
    <nav aria-label={t('web.a11y.organisations')} className="min-w-0">
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger
          className="flex max-w-[min(60vw,100%)] min-w-0 items-center gap-1.5 rounded-md px-2 py-1 text-label text-foreground hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          aria-label={t('web.orgs.switcher.label', { current: current ? `${current.name}, ${roleLabel(current.role)}` : t('web.orgs.switcher.choose') })}
          title={current && current.name !== shortName(current.name, 40) ? current.name : undefined}
          data-org-switcher=""
        >
          <span className="truncate">{label}</span>
          <span aria-hidden="true" className="text-foreground/50">▾</span>
        </DropdownMenuTrigger>
        <StyledDropdownMenuContent align="end" minWidth="min-w-56" className="max-w-[min(22rem,calc(100vw-2rem))]">
          {memberships.length > 0 && (
            <>
              <DropdownMenuPrimitive.Label className="px-2 pt-1 pb-0.5 text-label-sm text-foreground/60">{t('web.orgs.switcher.heading')}</DropdownMenuPrimitive.Label>
              <DropdownMenuPrimitive.RadioGroup value={current?.orgId ?? ''} onValueChange={orgId => {
                const org = memberships.find(m => m.orgId === orgId)
                if (org) navigateShell(orgSwitchPath(currentPath(), org.slug))
              }}
              >
                {memberships.map(org => (
                  <DropdownMenuPrimitive.RadioItem
                    key={org.orgId}
                    value={org.orgId}
                    data-org-slug={org.slug}
                    className="relative flex min-h-row-menu cursor-default items-center gap-2 rounded-md pl-7 pr-3 text-label outline-hidden select-none hover:bg-fill-hover focus:bg-fill-hover"
                  >
                    <span className="absolute left-2 flex w-4 justify-center" aria-hidden="true">
                      <DropdownMenuPrimitive.ItemIndicator>✓</DropdownMenuPrimitive.ItemIndicator>
                    </span>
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
          <StyledDropdownMenuItem onSelect={() => navigateShell('/orgs/new')}>{t('web.orgs.switcher.create')}</StyledDropdownMenuItem>
          <StyledDropdownMenuItem onSelect={() => navigateShell('/account')}>{t('web.orgs.switcher.account')}</StyledDropdownMenuItem>
          <StyledDropdownMenuSeparator />
          <StyledDropdownMenuItem onSelect={() => void sessionStore.signOut()}>{t('web.signOut.action')}</StyledDropdownMenuItem>
        </StyledDropdownMenuContent>
      </DropdownMenu>
    </nav>
  )
}
