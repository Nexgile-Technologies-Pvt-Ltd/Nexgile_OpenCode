/**
 * The passwords that a connection for the web keeps beside the key of its search: one for each site with an account (docs/agents/computer.md), and one for
 * each mirror of packages that wants to know who asks (docs/agents/workbench.md), by the name `packages.npm`. No site with
 * an account may have such a name.
 */
export function sitesWithSignIn({ sign_ins: signIns, packages }: { sign_ins?: unknown; packages?: unknown }): string[] {
  const of = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {})
  return [...Object.keys(of(signIns)), ...Object.entries(of(packages)).flatMap(([kind, mirror]) => (of(mirror).login === undefined ? [] : [mirrorSecret(kind)]))]
}
/** Under this name stands the password of a mirror beside those of the sites. */
export const mirrorSecret = (kind: string): string => `packages.${kind}`
/** The name of such a password among the secrets of the area. No connection can have it. */
export const siteSecretName = (connection: string, site: string): string => `site:${connection}:${site}`
