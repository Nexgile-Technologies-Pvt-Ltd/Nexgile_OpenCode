/**
 * Connection string helpers. A connection string is a secret (it holds the password): it is never logged, and
 * error messages name the variable instead.
 */

/** The URL with its password replaced by `***`, for messages that must name a server. */
export function redactDatabaseUrl(url: string): string {
  try {
    const u = new URL(url)
    if (u.password) u.password = '***'
    return u.toString()
  } catch {
    return '[invalid database URL]'
  }
}

/** The user name of a connection string, or null. */
export function databaseUser(url: string): string | null {
  try {
    const user = new URL(url).username
    return user ? decodeURIComponent(user) : null
  } catch {
    return null
  }
}

/** The database name of a connection string, or null. */
export function databaseName(url: string): string | null {
  try {
    const path = new URL(url).pathname.replace(/^\//, '')
    return path ? decodeURIComponent(path) : null
  } catch {
    return null
  }
}

/** The password of a connection string (for tests that check it never reaches a log), or null. */
export function databasePassword(url: string): string | null {
  try {
    const p = new URL(url).password
    return p ? decodeURIComponent(p) : null
  } catch {
    return null
  }
}

/** The same server and options with another user, password or database. */
export function withCredentials(url: string, change: { user?: string; password?: string; database?: string }): string {
  const u = new URL(url)
  if (change.user !== undefined) u.username = encodeURIComponent(change.user)
  if (change.password !== undefined) u.password = encodeURIComponent(change.password)
  if (change.database !== undefined) u.pathname = `/${encodeURIComponent(change.database)}`
  return u.toString()
}

/** The `sslmode` query parameter, or null. */
export function sslMode(url: string): string | null {
  try {
    return new URL(url).searchParams.get('sslmode')
  } catch {
    return null
  }
}

export function isPostgresUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return (u.protocol === 'postgres:' || u.protocol === 'postgresql:') && !!u.hostname
  } catch {
    return false
  }
}
