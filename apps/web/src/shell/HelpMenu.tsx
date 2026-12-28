/**
 * The Help menu in the shell's header (OPS-04 step 9). Its items come from `helpLinks` (help-links.ts): OPS-09's
 * "Documentation", the status page when the build has one, OPS-09's "Report a problem" when the build has a support
 * address, OPS-10's "Send feedback" while the beta allow-list is on (beta.ts) and the build has a feedback address, and
 * OPS-14's "Terms and privacy"; with none (a test's list) the button is not shown at all. Radix's menu gives the keyboard
 * behaviour: Enter, Space or ArrowDown open it, the arrow keys, Home and End move between items, Escape closes it and
 * puts focus back on the button. It is not modal (the page stays readable to screen readers while it is open). Each web
 * page opens in a new tab with `rel="noopener noreferrer"`; "Report a problem" is an email draft (`mailto:`), which the
 * browser hands to the mail app, so it opens no tab. Its draft is filled each time the menu opens, with the current
 * page's organisation and workspace ids and the tab's last request id (report-problem.ts). Above them stands what the page that
 * is open adds (help-entry.ts): **Get started with this project** in a project of Specs (HLP-1), and a page's guide (BTN-3). The button's
 * `data-help-links` lists the ids of its items.
 */
import { useRef } from 'react'
import { DropdownMenu, DropdownMenuTrigger, StyledDropdownMenuContent, StyledDropdownMenuItem } from '@nexgile/ui/ui/styled-dropdown'
import { useTranslation } from 'react-i18next'
import { Activity, BookOpen, CircleHelp, ExternalLink, ListChecks, Mail, MessageCircle, ShieldCheck } from 'lucide-react'
import { webRelease } from '../host/methods/update-info'
import { useBetaAllowlist } from './beta'
import { useHelpEntries } from './help-entry'
import { HEADER_MENU_ACTION, HEADER_MENU_PANEL } from './header-menu'
import { useScrollableMenu } from './menu-scroll'
import { helpLinks, type HelpEnv, type HelpLink } from './help-links'
import { lastRequestId } from './last-request-id'
import { reportProblemHref, routeIds, type ReportContext } from './report-problem'
import { orgBySlug, sessionStore } from './session'
import { wordingOfSpace } from './space-wording'

const HELP_ICONS = {
  documentation: BookOpen,
  status: Activity,
  report: Mail,
  feedback: MessageCircle,
  legal: ShieldCheck,
} as const satisfies Record<HelpLink['id'], typeof BookOpen>

/** What the draft holds when the menu opens: the current page's ids, the last request id, the browser and the build. */
function currentReportContext(): ReportContext {
  return {
    ...routeIds(window.location.pathname, slug => orgBySlug(slug)?.orgId),
    requestId: lastRequestId(),
    userAgent: navigator.userAgent,
    release: webRelease(),
  }
}

/** One item. Rendered while the menu is open only, so "Report a problem" reads the page and the id as they are now. */
function HelpMenuItem({ link }: { link: HelpLink }) {
  const { t } = useTranslation()
  const mail = link.href.startsWith('mailto:')
  const context = currentReportContext()
  const href = link.id === 'report' ? reportProblemHref(link.href, context, (key, values) => t(key, { ...values, ...wordingOfSpace(sessionStore.snapshot().session?.memberships, context.orgId) })) ?? link.href : link.href
  const Icon = HELP_ICONS[link.id]
  return (
    <StyledDropdownMenuItem asChild className={HEADER_MENU_ACTION}>
      <a href={href} {...(mail ? {} : { target: '_blank', rel: 'noopener noreferrer' })} data-help-link={link.id}>
        <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-md bg-sunken text-muted-foreground">
          <Icon className="size-4" />
        </span>
        <span className="min-w-0 flex-1 wrap-anywhere">{t(link.labelKey)}</span>
        {!mail && <ExternalLink aria-hidden="true" className="size-3.5 text-muted-foreground" />}
      </a>
    </StyledDropdownMenuItem>
  )
}

export function HelpMenu({ links: given }: { links?: HelpLink[] }) {
  const { t } = useTranslation()
  const beta = useBetaAllowlist()
  const menu = useScrollableMenu()
  const entries = useHelpEntries()
  /** An entry of the page was chosen that moves the focus itself. */
  const chosen = useRef(false)
  const links = given ?? helpLinks(import.meta.env as HelpEnv | undefined, { beta })
  if (links.length === 0 && entries.length === 0) return null
  const label = t('web.help.menu')
  return (
    // Not modal: a modal menu marks the rest of the page aria-hidden while it is open, and the page's focusable
    // controls inside it are an axe violation (aria-hidden-focus). The keyboard behaviour is the same.
    <DropdownMenu {...menu.root}>
      <DropdownMenuTrigger ref={menu.trigger}
        autoMirrorHoverToOpen={false}
        aria-label={label}
        title={label}
        data-help-menu=""
        // The ids of its items, so a test can tell which build it runs against without opening the menu
        data-help-links={links.map((link) => link.id).join(' ')}
        className="inline-flex size-8 shrink-0 items-center justify-center gap-1.5 rounded-lg text-label-sm font-medium text-muted-foreground hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent data-[state=open]:bg-accent-tint data-[state=open]:text-accent sm:h-9 sm:w-auto sm:px-2.5"
      >
        <CircleHelp aria-hidden="true" className="size-4 shrink-0" />
        <span className="help-words hidden sm:inline">{label}</span>
      </DropdownMenuTrigger>
      <StyledDropdownMenuContent
        {...menu.content}
        onCloseAutoFocus={(event) => {
          if (chosen.current) event.preventDefault()
          else menu.content.onCloseAutoFocus(event)
          chosen.current = false
        }}
        align="end"
        sideOffset={8}
        collisionPadding={12}
        minWidth="min-w-0"
        className={`${HEADER_MENU_PANEL} w-60`}
      >
        {entries.map((entry) => (
          <StyledDropdownMenuItem
            key={entry.id}
            className={HEADER_MENU_ACTION}
            onSelect={() => {
              chosen.current = entry.kind === 'steps'
              entry.run()
            }}
            data-help-entry={entry.id}
          >
            <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-md bg-sunken text-muted-foreground">
              {entry.kind === 'guide' ? <BookOpen className="size-4" /> : <ListChecks className="size-4" />}
            </span>
            <span className="min-w-0 flex-1 wrap-anywhere">{t(entry.labelKey)}</span>
            {entry.kind === 'guide' && <ExternalLink aria-hidden="true" className="size-3.5 text-muted-foreground" />}
          </StyledDropdownMenuItem>
        ))}
        {links.map((link) => <HelpMenuItem key={link.id} link={link} />)}
      </StyledDropdownMenuContent>
    </DropdownMenu>
  )
}
