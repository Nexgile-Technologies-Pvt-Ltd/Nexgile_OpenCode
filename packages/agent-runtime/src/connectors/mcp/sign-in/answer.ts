/** What a browser brings back from the page of a service (RFC 6749, RFC 9207). */

/**
 * Why this answer does not belong to the question, or null. With another issuer it comes from another service, which wants to get the code of
 * this one: then nothing of it is used, also not its error. The names are compared letter by letter.
 */
export function issuerProblem({ expected, tellsIssuer, said }: { expected: string | null; tellsIssuer: boolean; said: string | null }): string | null {
  // a connection from before knows no issuer
  if (expected === null) return null
  if (said === null) return tellsIssuer ? 'The answer does not say from which service it comes, and this service always says it.' : null
  return said === expected ? null : 'The answer comes from another service than the one that was asked.'
}
