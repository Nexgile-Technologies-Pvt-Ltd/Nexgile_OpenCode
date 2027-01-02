/** The settings of a connection of the kind `sharepoint`: which sites are searched, where files are put, and how each person signs in. The secret of the client is no part of them. */
import { z } from 'zod'
import { addressSchema, encryptionProblem, PerDaySchema, PersonSignInSchema, problemIn, signInAddresses, TlsSchema } from '../settings.ts'
import { Sites } from './sites.ts'

const EXAMPLE = 'https://example.sharepoint.com/sites/handbook'
const EXAMPLE_FOLDER = `${EXAMPLE}/Shared%20Documents/Claims`
/** Microsoft Graph, version 1.0. Another cloud of Microsoft has another one: https://learn.microsoft.com/en-us/graph/deployments (read on 25 December 2026). */
export const GRAPH = 'https://graph.microsoft.com/v1.0'
/** All of them stand in each search, and a search may have 4,096 characters. */
const MOST_SITE_CHARACTERS = 2_000

const READS = ['Sites.Read.All', 'Files.Read.All']
const WRITES = ['Sites.ReadWrite.All', 'Files.ReadWrite.All']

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
    /** For the calls about files of a package (docs/agents/file-places.md): the library, or a folder in it, below which all of them stay. */
    files: z
      .strictObject({
        folder: addressSchema(EXAMPLE_FOLDER).refine((value) => !/[?#"]|%22/.test(value), 'Leave out "?" and what comes after it.').refine((value) => !/\/forms\/[^/]+\.aspx$/i.test(value), 'This is the address of a page of the library. Write the one of the library itself: leave out "/Forms/" and what comes after it.'),
        /** Without it, files are only listed and fetched. */
        may_write: z.boolean().default(false),
      })
      .optional(),
    /** SharePoint is read only for a person, with this person's own rights. */
    sign_in: z.strictObject({ person: PersonSignInSchema }, { error: 'SharePoint is read with the account of each person: { person: { authorize_url: ..., token_url: ..., client_id: ..., scope: ... } }.' }),
    /** Without it, Microsoft Graph of the public cloud. */
    url: addressSchema(GRAPH).default(GRAPH),
    tls: TlsSchema.optional(),
    /** Calls at the same time. The others wait. */
    at_once: z.int().min(1).max(200).optional(),
    /** Calls that begin within one second. Without it, as many as there are. */
    per_second: z.int().min(1).max(1000).optional(),
    /** Calls of the Runtime in a day at most. */
    per_day: PerDaySchema.optional(),
  })
  .superRefine(({ sites, url, sign_in, tls, files }, ctx) => {
    const addresses: Array<[string[], string]> = [...(files ? [[['files', 'folder'], files.folder] as [string[], string]] : []), ...sites.map((site, i): [string[], string] => [['sites', String(i)], site]), ...signInAddresses(sign_in), [['url'], url]]
    for (const [path, address] of addresses) {
      const problem = encryptionProblem(address, tls)
      if (problem !== null) ctx.addIssue({ code: 'custom', message: problem, path })
    }
    if (files && !new Sites(sites).mayHold(files.folder)) ctx.addIssue({ code: 'custom', message: 'This folder is in none of the sites that "sites" names.', path: ['files', 'folder'] })
    const at = ['sign_in', 'person', 'scope']
    const permissions = permissionsIn(sign_in.person.scope ?? '')
    const more = permissions.filter((one) => /write|manage|fullcontrol/i.test(one))
    if (files?.may_write) {
      if (!permissions.some((one) => WRITES.includes(one))) ctx.addIssue({ code: 'custom', message: 'Without a permission to write, no file is put there. Write "offline_access Sites.ReadWrite.All", or leave out "may_write".', path: at })
      else if (more.some((one) => !WRITES.includes(one))) ctx.addIssue({ code: 'custom', message: 'To put files there, this connection needs no more than "offline_access Sites.ReadWrite.All".', path: at })
    } else if (more.length > 0) ctx.addIssue({ code: 'custom', message: 'This connection only reads, so it must not ask for more. Write "offline_access Sites.Read.All".', path: at })
    else if (!permissions.some((one) => READS.includes(one))) ctx.addIssue({ code: 'custom', message: 'Without a permission to read, nothing is found. Write "offline_access Sites.Read.All".', path: at })
  })
export type SharePointSettings = z.infer<typeof SharePointSettingsSchema>

/** What a person has to repair in the settings, or null. */
export const sharePointSettingsProblem = (settings: unknown): string | null => problemIn(SharePointSettingsSchema, settings)
