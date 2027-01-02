/** The settings of a connection of the kind `mcp`: where the server is and how it is spoken to. The secret is no part of them. */
import { z } from 'zod'
import { MAX_ADDRESS } from '@nexgile/agent-spec/mcp'
import { HeaderNameSchema } from '@nexgile/agent-spec/schema'
import type { JsonObject } from '../../contracts/index.ts'
import { addressSchema, encryptionProblem, McpPersonSignInSchema, McpProgramSignInSchema, NumberHeaderSchema, PassOnSchema, problemIn, proofProblem, sameHeader, signInAddresses, TlsSchema } from '../settings.ts'

/** The protocol came without sessions in its newer version. An older server has to be greeted first. */
export const NEWER = '2026-07-28'
export const OLDER = '2025-11-25'

const chosen = (longest: number) => z.array(z.string().min(1).max(longest)).max(2_000).refine((names) => new Set(names).size === names.length, 'A name stands here twice.').optional()
/** What of a server may be used here. A list that is left out has nothing in it. */
export const McpAllowSchema = z.strictObject({
  /** Names of tools. */
  tools: chosen(200),
  /** Addresses, as the server lists them: "crm://price-list", "crm://invoices/{id}". */
  texts: chosen(MAX_ADDRESS),
  /** Names of prompts. */
  prompts: chosen(200),
})
export type McpAllow = z.infer<typeof McpAllowSchema>

export const McpSettingsSchema = z
  .strictObject({
    url: addressSchema('https://tools.example.com/mcp').describe('The address of the server: "https://tools.example.com/mcp".'),
    /** Left out: the newer one is tried first. */
    protocol: z.enum([NEWER, OLDER]).optional(),
    /** How the secret of the connection is sent. `oauth`: the program gets a token with it. `person`: each person agrees with an account of their own. */
    sign_in: z.union([z.enum(['none', 'bearer']), z.strictObject({ header: HeaderNameSchema.refine((name) => !/^(mcp-.*|accept|content-type)$/i.test(name), 'This header belongs to the protocol.') }), z.strictObject({ oauth: McpProgramSignInSchema }), z.strictObject({ person: McpPersonSignInSchema })]),
    tls: TlsSchema.optional(),
    /** Headers that the start of a run brings, and that go to the server with each call. */
    pass_on: PassOnSchema.optional(),
    /** Left out: whatever a package of the area names and its owner has approved. */
    allow: McpAllowSchema.optional(),
    number_header: NumberHeaderSchema.optional(),
  })
  .superRefine(({ url, sign_in, tls, pass_on, number_header }, ctx) => {
    const same = sameHeader(sign_in, number_header) ?? (pass_on?.some((name) => name.toLowerCase() === number_header?.toLowerCase()) ? `"${number_header}" comes with the start of a run already, in "pass_on".` : null)
    if (same !== null) ctx.addIssue({ code: 'custom', message: same, path: ['number_header'] })
    for (const [path, address] of [[['url'], url], ...signInAddresses(sign_in)] as Array<[string[], string]>) {
      const problem = encryptionProblem(address, tls)
      if (problem !== null) ctx.addIssue({ code: 'custom', message: problem, path })
    }
    const proof = proofProblem(sign_in)
    if (proof !== null) ctx.addIssue({ code: 'custom', message: proof[1], path: proof[0] })
  })
export type McpSettings = z.infer<typeof McpSettingsSchema>

/** What a person has to repair in the settings, or null. */
export const mcpSettingsProblem = (settings: unknown): string | null => problemIn(McpSettingsSchema, settings)

/** Why an administrator does not let this be used, or null. `operation`: of a call, as the package says it. */
export function notAllowed({ allow }: { allow?: unknown }, operation: JsonObject): string | null {
  if (allow === undefined) return null
  const { tools = [], texts = [], prompts = [] } = allow as McpAllow
  const refused = (what: string) => `An administrator of the area has not allowed ${what} of this server.`
  if (typeof operation.tool === 'string') return tools.includes(operation.tool) ? null : refused(`the tool "${operation.tool}"`)
  if (typeof operation.prompt === 'string') return prompts.includes(operation.prompt) ? null : refused(`the prompt "${operation.prompt}"`)
  const address = String(operation.resource)
  return texts.some((one) => one === address || isMadeFrom(address, one)) ? null : refused(`the text "${address}"`)
}

/** Whether `address` is `pattern` with values, or with other names in the places of its values. */
function isMadeFrom(address: string, pattern: string): boolean {
  const parts = pattern.split(/\{\w+\}/)
  // a place that takes more than one value, or a whole path, is compared letter by letter
  if (parts.length === 1 || parts.some((part) => /[{}]/.test(part))) return false
  return new RegExp(`^${parts.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(?:[^/?#{}]+|\\{\\w+\\})')}$`).test(address)
}
