import type { AnchorHTMLAttributes, MouseEvent } from 'react'
import { useConsole } from '../state/console.tsx'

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
