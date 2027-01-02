/** The settings of a connection of the kind `a2a`: where the card of the other agent lies, how the Runtime signs in, what may be used, and what the other side may be told. The secret is no part of them. */
import { z } from 'zod'
import { HeaderNameSchema } from '@nexgile/agent-spec/schema'
import { CONTENT_SHAPES, type JsonObject } from '../../contracts/index.ts'
import { HttpTokenServiceSchema } from '../http/sign-ins/settings.ts'
import { addressSchema, AuthoritySchema, encryptionProblem, line, NumberHeaderSchema, PerDaySchema, problemIn, sameHeader, signInAddresses, TlsSchema } from '../settings.ts'

const EXAMPLE = 'https://freight.example.com/.well-known/agent-card.json'

/** What a skill does over there. A person says it: the card of the other agent does not. */
export const SKILL_WAYS = ['reads', 'changes'] as const
export type SkillWay = (typeof SKILL_WAYS)[number]

export const USUAL_SECONDS = 60
export const USUAL_DAYS = 7

export const A2aSettingsSchema = z
  .strictObject({
    url: addressSchema(EXAMPLE).describe(`The address of the card of the other agent: "${EXAMPLE}".`),
    /** Where the agent itself lies. Without it, only an address with the same host as the card is asked: a card that changes does not lead our texts and our secret away. */
    agent_at: addressSchema('https://agents.example.com').describe('The host at which the agent works, when it is another one than that of its card.').optional(),
    /** How the secret of the connection is sent. `oauth`: the program gets a token with it, for itself. */
    sign_in: z.union(
      [
        z.enum(['none', 'bearer']),
        z.strictObject({ header: HeaderNameSchema.refine((name) => !/^(accept|content-type|a2a-.*)$/i.test(name), 'This header belongs to the protocol.') }),
        z.strictObject({ basic: z.strictObject({ user: line.refine((name) => !name.includes(':'), 'A name with ":" cannot be sent.') }) }),
        z.strictObject({ oauth: HttpTokenServiceSchema }),
      ],
      { error: 'Say how the Runtime signs in: none, bearer, { header: X-Api-Key }, { basic: { user: ... } } or { oauth: { token_url: ..., client_id: ... } }.' },
    ),
    client_certificate: z.literal(true, { error: 'Write "client_certificate: true", or leave it out.' }).optional(),
    tls: TlsSchema.optional(),
    ca: AuthoritySchema.optional(),
    /** Only a card with a right signature is used. One with a wrong signature is never used. */
    signed: z.literal(true, { error: 'Write "signed: true", or leave it out.' }).optional(),
    /** Which skills may be used, and what each of them does. */
    skills: z.record(z.string().min(1).max(200), z.enum(SKILL_WAYS, { error: 'Say what the skill does: "reads" or "changes".' })).optional(),
    /** So long one question stays on the line. A run whose question takes longer waits without holding anything. */
    seconds: z.int().min(5).max(600).meta({ usual: USUAL_SECONDS }).optional(),
    /** So long a run waits for an answer. Then the task is given up over there too. */
    days: z.int().min(1).max(90).meta({ usual: USUAL_DAYS }).optional(),
    /** Texts that go to the other agent within one minute, from all runs of the area together. */
    a_minute: z.int().min(1).max(10_000).optional(),
    /** What the other side is not told: a sign stands in its place, and what comes back with the sign has the value again. */
    hide: z.array(z.enum(CONTENT_SHAPES)).max(CONTENT_SHAPES.length).optional(),
    /** The other agent may call us when it is done. Without it, the Runtime asks from time to time. */
    call_back: z.literal(true, { error: 'Write "call_back: true", or leave it out.' }).optional(),
    at_once: z.int().min(1).max(200).optional(),
    per_second: z.int().min(1).max(1000).optional(),
    /** Calls of the Runtime in a day at most. */
    per_day: PerDaySchema.optional(),
    number_header: NumberHeaderSchema.optional(),
  })
  .superRefine(({ url, agent_at: agentAt, sign_in, client_certificate: shows, tls, number_header }, ctx) => {
    const same = sameHeader(sign_in, number_header)
    if (same !== null) ctx.addIssue({ code: 'custom', message: same, path: ['number_header'] })
    if (shows && tls === 'off') ctx.addIssue({ code: 'custom', message: 'A certificate is shown while the line is encrypted, and "tls: off" is for one without encryption.', path: ['client_certificate'] })
    if (shows && URL.canParse(url) && new URL(url).protocol === 'http:') ctx.addIssue({ code: 'custom', message: 'A certificate can only be shown to an address that begins with "https:".', path: ['url'] })
    if (!shows && typeof sign_in === 'object' && 'oauth' in sign_in && sign_in.oauth.client_in === 'certificate') ctx.addIssue({ code: 'custom', message: 'Then the connection has to show a certificate: write "client_certificate: true".', path: ['sign_in', 'oauth', 'client_in'] })
    const addresses: Array<[string[], string]> = [[['url'], url], ...(agentAt === undefined ? [] : [[['agent_at'], agentAt] as [string[], string]]), ...signInAddresses(sign_in)]
    for (const [path, address] of addresses) {
      const problem = encryptionProblem(address, tls)
      if (problem !== null) ctx.addIssue({ code: 'custom', message: problem, path })
    }
  })
export type A2aSettings = z.infer<typeof A2aSettingsSchema>

/** What a person has to repair in the settings, or null. */
export const a2aSettingsProblem = (settings: unknown): string | null => problemIn(A2aSettingsSchema, settings)

/** Why an administrator does not let this skill be used in this way, or null. Nothing is open by itself: whoever adds the agent says of each skill what it does. */
export function notAllowed({ skills = {} }: { skills?: Readonly<Record<string, unknown>> }, way: 'read' | 'write', { skill }: JsonObject): string | null {
  const does = Object.hasOwn(skills, String(skill)) ? skills[String(skill)] : undefined
  if (does === undefined) return `An administrator of the area has not allowed the skill "${String(skill)}" of this agent.`
  return way === 'read' && does !== 'reads' ? `The skill "${String(skill)}" changes something, so it can only be an action, with a limit or an approval.` : null
}
