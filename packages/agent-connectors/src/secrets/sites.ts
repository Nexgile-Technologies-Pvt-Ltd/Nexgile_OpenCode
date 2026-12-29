/** The passwords that a connection for the web keeps beside the key of its search: one for each site with an account (docs/agents/computer.md). */
export const sitesWithSignIn = ({ sign_ins: signIns }: { sign_ins?: unknown }): string[] => (typeof signIns === 'object' && signIns !== null ? Object.keys(signIns) : [])
/** The name of such a password among the secrets of the area. No connection can have it. */
export const siteSecretName = (connection: string, site: string): string => `site:${connection}:${site}`
