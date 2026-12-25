/** The settings of a connection of the kind `mcp`: where the server is and how it is spoken to. The secret is no part of them. */
import { z } from 'zod'
import { HeaderNameSchema } from '@nexgile/agent-spec/schema'

/** The protocol came without sessions in its newer version. An older server has to be greeted first. */
export const NEWER = '2026-07-28'
export const OLDER = '2025-11-25'

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/

export const McpSettingsSchema = z
  .strictObject({
    url: z
      .string()
      .max(2000)
      .superRefine((value, ctx) => {
        const problem = addressProblem(value)
        if (problem !== null) ctx.addIssue({ code: 'custom', message: problem })
      })
      .describe('The address of the server: "https://tools.example.com/mcp".'),
    /** Left out: the newer one is tried first. */
    protocol: z.enum([NEWER, OLDER]).optional(),
    /** How the secret of the connection is sent. */
    sign_in: z.union([z.enum(['none', 'bearer']), z.strictObject({ header: HeaderNameSchema.refine((name) => !/^(mcp-.*|accept|content-type)$/i.test(name), 'This header belongs to the protocol.') })]),
    /** `off`: an address with "http:" on another machine, without encryption. */
    tls: z.enum(['verify', 'off']).optional(),
  })
  .superRefine((value, ctx) => {
    if (!URL.canParse(value.url)) return
    const { protocol, hostname } = new URL(value.url)
    if (protocol === 'http:' && value.tls !== 'off' && !LOOPBACK.test(hostname)) ctx.addIssue({ code: 'custom', message: 'This address is not encrypted. Write "https:", or "tls: off" when everybody on the way may read along.', path: ['url'] })
  })
export type McpSettings = z.infer<typeof McpSettingsSchema>

function addressProblem(value: string): string | null {
  const example = 'For example "https://tools.example.com/mcp".'
  if (!URL.canParse(value)) return `This is not a full address. ${example}`
  const { protocol, username, password, hash } = new URL(value)
  if (protocol !== 'https:' && protocol !== 'http:') return `An address of a server begins with "https:". ${example}`
  if (username !== '' || password !== '') return 'Take the name and the password out of the address. They are the secret of the connection.'
  if (hash !== '') return 'Leave out "#" and what comes after it.'
  return null
}

/** What a person has to repair in the settings, or null. */
export function mcpSettingsProblem(settings: unknown): string | null {
  const result = McpSettingsSchema.safeParse(settings)
  if (result.success) return null
  const [issue] = result.error.issues
  return `${issue!.path.length > 0 ? `"${issue!.path.join('.')}": ` : ''}${issue!.message}`
}
