import type { AnchorHTMLAttributes, MouseEvent } from 'react'
import { useConsole } from '../state/console.tsx'
import { classOf, type Look } from './Button.tsx'

/** A link to a page of the Console, `areas/finance/inbox`. It is a real link, so it opens in another tab as every link does. */
export function Link({ to, onClick, ...rest }: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { to: string }) {
  const { address } = useConsole()
  const go = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event)
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    address.go(to)
  }
  return <a href={address.base + to} onClick={go} {...rest} />
}

/** A link to a page of the Console that looks like a button: what somebody does there is the reason to go. */
export const LinkButton = ({ look = 'usual', className, ...rest }: Parameters<typeof Link>[0] & { look?: Look }) => <Link className={classOf(look, className)} {...rest} />
