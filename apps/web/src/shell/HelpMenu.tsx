/**
 * The Help menu in the shell's header (OPS-04 step 9). Its items come from `helpLinks` (help-links.ts): the status page
 * when the build has one, and OPS-14's "Terms and privacy"; with none (a test's list) the button is not shown at all. Radix's menu gives the keyboard behaviour: Enter,
 * Space or ArrowDown open it, the arrow keys, Home and End move between items, Escape closes it and puts focus back on
 * the button. It is not modal (the page stays readable to screen readers while it is open). Each item opens its page in a
 * new tab with `rel="noopener noreferrer"`. The button's `data-help-links` lists the ids of its items. OPS-10's "Send
 * feedback" is there while the beta allow-list is on (beta.ts) and the build has a feedback address.
 */
import { DropdownMenu, DropdownMenuTrigger, StyledDropdownMenuContent, StyledDropdownMenuItem } from '@nexgile/ui/ui/styled-dropdown'
import { useTranslation } from 'react-i18next'
import { useBetaAllowlist } from './beta'
import { helpLinks, type HelpEnv, type HelpLink } from './help-links'

export function HelpMenu({ links: given }: { links?: HelpLink[] }) {
  const { t } = useTranslation()
  const beta = useBetaAllowlist()
  const links = given ?? helpLinks(import.meta.env as HelpEnv | undefined, { beta })
  if (links.length === 0) return null
  return (
    // Not modal: a modal menu marks the rest of the page aria-hidden while it is open, and the page's focusable
    // controls inside it are an axe violation (aria-hidden-focus). The keyboard behaviour is the same.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        data-help-menu=""
        // The ids of its items, so a test can tell which build it runs against without opening the menu
        data-help-links={links.map((link) => link.id).join(' ')}
        className="rounded-md px-2 py-1 text-label text-foreground/80 outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring"
      >
        {t('web.help.menu')}
      </DropdownMenuTrigger>
      <StyledDropdownMenuContent align="end" minWidth="min-w-48">
        {links.map((link) => (
          <StyledDropdownMenuItem key={link.id} asChild>
            <a href={link.href} target="_blank" rel="noopener noreferrer" data-help-link={link.id}>
              {t(link.labelKey)}
            </a>
          </StyledDropdownMenuItem>
        ))}
      </StyledDropdownMenuContent>
    </DropdownMenu>
  )
}
