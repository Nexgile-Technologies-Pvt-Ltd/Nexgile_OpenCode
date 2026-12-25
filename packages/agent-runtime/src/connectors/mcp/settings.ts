/** The settings of a connection of the kind `mcp`: where the server is and how it is spoken to. The secret is no part of them. */
import { z } from 'zod'
import { HeaderNameSchema } from '@nexgile/agent-spec/schema'
import { addressSchema, encryptionProblem, problemIn, TlsSchema } from '../settings.ts'

/** The protocol came without sessions in its newer version. An older server has to be greeted first. */
export const NEWER = '2026-07-28'
export const OLDER = '2025-11-25'

export const McpSettingsSchema = z
  .strictObject({
    url: addressSchema('https://tools.example.com/mcp').describe('The address of the server: "https://tools.example.com/mcp".'),
    /** Left out: the newer one is tried first. */
    protocol: z.enum([NEWER, OLDER]).optional(),
    /** How the secret of the connection is sent. */
    sign_in: z.union([z.enum(['none', 'bearer']), z.strictObject({ header: HeaderNameSchema.refine((name) => !/^(mcp-.*|accept|content-type)$/i.test(name), 'This header belongs to the protocol.') })]),
    tls: TlsSchema.optional(),
  })
  .superRefine(({ url, tls }, ctx) => {
    const problem = encryptionProblem(url, tls)
    if (problem !== null) ctx.addIssue({ code: 'custom', message: problem, path: ['url'] })
  })
export type McpSettings = z.infer<typeof McpSettingsSchema>

/** What a person has to repair in the settings, or null. */
export const mcpSettingsProblem = (settings: unknown): string | null => problemIn(McpSettingsSchema, settings)
