/** What the settings of connections have in common: the address of a system, and what a person reads who has to repair them. */
import { z } from 'zod'

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/

/** `verify` is what holds without it. `off`: an address with "http:" on another machine, without encryption. */
export const TlsSchema = z.enum(['verify', 'off'])

export const addressSchema = (example: string) =>
  z
    .string()
    .max(2000)
    .superRefine((value, ctx) => {
      const problem = addressProblem(value, `For example "${example}".`)
      if (problem !== null) ctx.addIssue({ code: 'custom', message: problem })
    })

function addressProblem(value: string, example: string): string | null {
  if (!URL.canParse(value)) return `This is not a full address. ${example}`
  const { protocol, username, password, hash } = new URL(value)
  if (protocol !== 'https:' && protocol !== 'http:') return `An address of a server begins with "https:". ${example}`
  if (username !== '' || password !== '') return 'Take the name and the password out of the address. They are the secret of the connection.'
  if (hash !== '') return 'Leave out "#" and what comes after it.'
  return null
}

/** Why this address may not be used without encryption, or null. */
export function encryptionProblem(address: string, tls: z.infer<typeof TlsSchema> | undefined): string | null {
  if (tls === 'off' || !URL.canParse(address)) return null
  const { protocol, hostname } = new URL(address)
  return protocol === 'http:' && !LOOPBACK.test(hostname) ? 'This address is not encrypted. Write "https:", or "tls: off" when everybody on the way may read along.' : null
}

/** What a person has to repair in the settings, or null. */
export function problemIn(schema: z.ZodType, settings: unknown): string | null {
  const result = schema.safeParse(settings)
  if (result.success) return null
  const [issue] = result.error.issues
  return `${issue!.path.length > 0 ? `"${issue!.path.join('.')}": ` : ''}${issue!.message}`
}
