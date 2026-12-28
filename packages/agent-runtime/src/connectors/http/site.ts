/** The sign-in of a connection for the pages of a website that a knowledge base reads (KBS-6): the same headers for every address of the connection, and for no other one. */
import { isBelow } from './file.ts'
import { type HttpSettings, HttpSettingsSchema } from './settings.ts'
import { SignIns } from './sign-ins/index.ts'
import type { HttpConnection } from './way.ts'

export interface HeadersOfSite {
  isFor(address: string): boolean
  headers: Record<string, string>
}

/** The ways that show the same with each request, for as long as the secret holds. */
const isFixed = ({ sign_in: way, client_certificate: shows }: HttpSettings): boolean => shows !== true && (typeof way === 'string' ? way !== 'none' : 'header' in way || 'basic' in way)

/** Null: the connection signs in in another way, or its secret is missing or cannot be sent. */
export async function headersOfSite(name: string, connection: HttpConnection): Promise<HeadersOfSite | null> {
  const read = HttpSettingsSchema.safeParse(connection.settings)
  if (!read.success || !isFixed(read.data)) return null
  const settings = read.data
  try {
    const access = await new SignIns(fetch, () => new Date()).of({ settings, secret: connection.secret }, { connection: name, forPerson: null }, `the system "${name}"`, () => {})()
    if (!access) return null
    const { headers } = access.signed({ method: 'GET', url: settings.url, headers: new Headers(), body: null }, new Date(), () => {})
    // the page that the connection names itself stands beside those below it
    const own = new URL(settings.url)
    return { isFor: (address) => isBelow(settings.url, address) || isSame(own, address), headers: Object.fromEntries(headers) }
  } catch {
    // a secret that no header can hold
    return null
  }
}

function isSame({ origin, pathname }: URL, address: string): boolean {
  const url = URL.parse(address)
  return url !== null && url.username === '' && url.password === '' && url.origin === origin && url.pathname === pathname
}
