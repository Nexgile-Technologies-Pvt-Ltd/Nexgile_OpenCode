import { Fragment } from 'react'

/** The name of a secret, such as DATABASE_PASSWORD: where it does not fit into its line, it goes on behind a "_" and not in the middle of a word. */
export function SecretName({ name, className = '' }: { name: string; className?: string }) {
  return (
    <span dir="ltr" className={`font-mono wrap-anywhere ${className}`} data-secret-name="">
      {name.split(/(?<=_)(?=[^_])/).map((part, at) => <Fragment key={at}>{at > 0 && <wbr />}{part}</Fragment>)}
    </span>
  )
}
