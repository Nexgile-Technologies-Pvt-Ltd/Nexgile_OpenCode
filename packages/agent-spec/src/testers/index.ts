/** Who can be named as somebody who knows that it is a test. Without a library: the page of the Console checks what somebody types with this. */
import { kindOfException } from '../content-rules/who-is.ts'
import { isPublicEmailDomain } from '../mail-addresses/public.ts'

/** `not_one`: no domain, no address and no telephone number with its country. `public`: everybody can get an address at this domain, so customers would be among them. Null: it is right. */
export function problemOfTester(entry: string): 'not_one' | 'public' | null {
  const kind = kindOfException(entry)
  return kind === null ? 'not_one' : kind === 'domain' && isPublicEmailDomain(entry.normalize('NFKC').trim().toLowerCase()) ? 'public' : null
}
/** How two entries are compared. */
export const nameOfTester = (entry: string): string => entry.normalize('NFKC').trim().toLowerCase()
