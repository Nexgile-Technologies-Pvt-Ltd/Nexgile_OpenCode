import type { AnchorHTMLAttributes, MouseEvent } from 'react'
import { useConsole } from '../state/console.tsx'
import { classOf, type Look } from './Button.tsx'
import { linksTo } from './links-to.ts'

/**
 * A link to a page of the Console, `areas/finance/inbox`. It is a real link, so it opens in another tab as every link does. On the pages for employees it
 * leads to theirs, and where they have none, only its words stand there.
 */
export function Link({ to: wanted, onClick, ...rest }: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { to: string }) {
  const { address } = useConsole()
  const to = address.leadsTo(wanted)
  if (to === null) return <span>{rest.children}</span>
  const go = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event)
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    address.go(to, { nth: linksTo(address.base + to).indexOf(event.currentTarget) })
  }
  return <a href={address.base + to} onClick={go} {...rest} />
}

/** A link to a page of the Console that looks like a button: what somebody does there is the reason to go. */
export const LinkButton = ({ look = 'usual', className, ...rest }: Parameters<typeof Link>[0] & { look?: Look }) => <Link className={classOf(look, className)} {...rest} />
