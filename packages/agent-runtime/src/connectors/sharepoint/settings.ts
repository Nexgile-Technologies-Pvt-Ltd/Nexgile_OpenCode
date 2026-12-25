/** The settings of a connection of the kind `sharepoint`: which sites are searched, and how each person signs in. The secret of the client is no part of them. */
import { z } from 'zod'
import { addressSchema, encryptionProblem, PersonSignInSchema, problemIn, signInAddresses, TlsSchema } from '../settings.ts'

const EXAMPLE = 'https://example.sharepoint.com/sites/handbook'
/** Microsoft Graph, version 1.0. Another cloud of Microsoft has another one: https://learn.microsoft.com/en-us/graph/deployments (read on 25 December 2026). */
export const GRAPH = 'https://graph.microsoft.com/v1.0'
/** All of them stand in each search, and a search may have 4,096 characters. */
const MOST_SITE_CHARACTERS = 2_000

const READS = ['Sites.Read.All', 'Files.Read.All']

/** The permissions in a scope, without the address of Microsoft Graph in front of them. */
const permissionsIn = (scope: string): string[] => scope.split(' ').map((one) => one.slice(one.lastIndexOf('/') + 1)).filter((one) => one !== '')

export const SharePointSettingsSchema = z
  .strictObject({
    /** Nothing else is ever searched or read. A site below one of these is another site. */
    sites: z
      .array(addressSchema(EXAMPLE).refine((value) => !/[?"]|%22/.test(value), 'Leave out "?" and what comes after it.'))
      .min(1, `Name at least one site, such as "${EXAMPLE}".`)
      .max(20)
      .refine((sites) => sites.join('').length <= MOST_SITE_CHARACTERS, 'The addresses of the sites are too long together. Make a second connection for some of them.'),
    /** SharePoint is read only for a person, with this person's own rights. */
    sign_in: z.strictObject({ person: PersonSignInSchema }, { error: 'SharePoint is read with the account of each person: { person: { authorize_url: ..., token_url: ..., client_id: ..., scope: ... } }.' }),
    /** Without it, Microsoft Graph of the public cloud. */
    url: addressSchema(GRAPH).default(GRAPH),
    tls: TlsSchema.optional(),
    /** Calls at the same time. The others wait. */
    at_once: z.int().min(1).max(200).optional(),
    /** Calls that begin within one second. Without it, as many as there are. */
    per_second: z.int().min(1).max(1000).optional(),
  })
  .superRefine(({ sites, url, sign_in, tls }, ctx) => {
    const addresses: Array<[string[], string]> = [...sites.map((site, i): [string[], string] => [['sites', String(i)], site]), ...signInAddresses(sign_in), [['url'], url]]
    for (const [path, address] of addresses) {
      const problem = encryptionProblem(address, tls)
      if (problem !== null) ctx.addIssue({ code: 'custom', message: problem, path })
    }
    const at = ['sign_in', 'person', 'scope']
    const permissions = permissionsIn(sign_in.person.scope ?? '')
    if (permissions.some((one) => /write|manage|fullcontrol/i.test(one))) ctx.addIssue({ code: 'custom', message: 'This connection only reads, so it must not ask for more. Write "offline_access Sites.Read.All".', path: at })
    else if (!permissions.some((one) => READS.includes(one))) ctx.addIssue({ code: 'custom', message: 'Without a permission to read, nothing is found. Write "offline_access Sites.Read.All".', path: at })
  })
export type SharePointSettings = z.infer<typeof SharePointSettingsSchema>

/** What a person has to repair in the settings, or null. */
export const sharePointSettingsProblem = (settings: unknown): string | null => problemIn(SharePointSettingsSchema, settings)
