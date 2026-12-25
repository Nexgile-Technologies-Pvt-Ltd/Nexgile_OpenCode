import type { AnchorHTMLAttributes, ButtonHTMLAttributes } from 'react'
import { useKeptFocus } from './use-kept-focus.ts'

export type Look = 'main' | 'usual' | 'danger'

const LOOKS: Record<Look, string> = {
  main: 'bg-accent-solid text-on-accent',
  danger: 'bg-destructive-solid text-on-destructive',
  usual: 'border border-control bg-paper hover:bg-fill-hover',
}
/** 44 px high where a finger is used, as WCAG 2.5.5 asks for. */
const SHAPE = 'inline-flex min-h-8 pointer-coarse:min-h-11 items-center justify-center rounded-md px-3 py-1 text-label font-medium disabled:cursor-default disabled:opacity-60'

export const classOf = (look: Look, more = ''): string => `${SHAPE} ${LOOKS[look]} ${more}`

export function Button({ look = 'usual', className, type = 'button', disabled = false, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { look?: Look }) {
  const button = useKeptFocus<HTMLButtonElement>(disabled)
  return <button ref={button} type={type} disabled={disabled} className={classOf(look, className)} {...rest} />
}

/** A link that looks like a button: it goes to another document, such as the sign-in. */
export function ButtonLink({ look = 'usual', className, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { look?: Look }) {
  return <a className={classOf(look, className)} {...rest} />
}
