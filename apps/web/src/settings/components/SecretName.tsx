import { Fragment, type ReactNode } from 'react'

/** A name without spaces, such as DATABASE_PASSWORD or an e-mail address: where it does not fit into its line, it goes on behind a "_" or an "@" and not in the middle of a word. */
export const withBreaks = (name: string): ReactNode => name.split(/(?<=[_@])(?=[^_])/).map((part, at) => <Fragment key={at}>{at > 0 && <wbr />}{part}</Fragment>)

export function SecretName({ name, className = '' }: { name: string; className?: string }) {
  return <span dir="ltr" className={`font-mono wrap-anywhere ${className}`} data-secret-name="">{withBreaks(name)}</span>
}
