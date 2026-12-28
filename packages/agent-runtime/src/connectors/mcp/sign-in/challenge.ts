/** What a server says when it does not take a request: `WWW-Authenticate` (RFC 9110, RFC 6750, RFC 9728). */

export interface Challenge {
  /** `invalid_token`, `insufficient_scope`. */
  error: string | null
  scopes: string[]
  /** Where the server says who signs in to it. */
  metadata: string | null
}

const PARAMETER = /([A-Za-z][\w-]*)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s",]+))/g

/** The challenge of the kind `Bearer`. Everything else says nothing here. */
export function challengeOf(headers: Headers): Challenge {
  const header = headers.get('www-authenticate') ?? ''
  const at = /(^|[,\s])Bearer(?=\s|,|$)/i.exec(header)
  const said: Record<string, string> = {}
  if (at) {
    // the next kind of sign-in begins behind a comma, with a word that no "=" follows
    const rest = header.slice(at.index + at[0].length)
    const end = /,\s*[A-Za-z][\w-]*(\s+[A-Za-z]|\s*,|\s*$)/.exec(rest)?.index ?? rest.length
    for (const [, name, quoted, plain] of rest.slice(0, end).matchAll(PARAMETER)) said[name!.toLowerCase()] ??= quoted?.replace(/\\(.)/g, '$1') ?? plain!
  }
  return { error: said.error ?? null, scopes: scopesOf(said.scope), metadata: said.resource_metadata ?? null }
}

/** Each once, in the order in which they stand. */
export const scopesOf = (text: string | undefined): string[] => [...new Set((text ?? '').split(/\s+/).filter((one) => one !== ''))]
