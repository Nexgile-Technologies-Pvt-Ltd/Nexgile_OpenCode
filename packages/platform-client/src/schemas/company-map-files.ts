/**
 * The company map as files (USE-9, docs/cloud/company-map-as-code.md): one archive with a file for each entry, in the format of a package, out and in again. The same map gives the same bytes.
 *
 * Out comes what was approved, as far as the caller may see it. In comes nothing but drafts: whatever a file says about an approval, people decide. A file is the entry of its own name. What a person
 * wrote or approved is not overwritten: a program's change waits beside it, and a person who has compared the two takes theirs as their draft.
 *
 * Bringing in goes in two steps. `compare` says what would change, and gives `seen`. `take` needs the same files and this `seen`, and refuses (409 `changed`) when the map says something else by then.
 * With one mistake in the files nothing comes in, and `compare` names all of them.
 *
 * Under /api/v1/orgs/:orgId/company-map/files:
 *
 * GET    /          companyMapFiles.get       company_map.read     the archive
 * POST   /compare   companyMapFiles.compare   company_map.write    what these files would change; it changes nothing
 * POST   /          companyMapFiles.take      company_map.write    brings them in
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { COMPANY_MAP_KINDS } from './company-map.ts'
import { STUDIO_MAP_LIMITS, StudioMapChange } from './studio-map.ts'

export const COMPANY_MAP_FILE_LIMITS = {
  /** Bytes of the archive that somebody sends, and of everything in it once it is unpacked. */
  archiveBytes: 32 * 1024 * 1024,
  unpackedBytes: 64 * 1024 * 1024,
  /** Everything that an archive holds, also folders and what is no entry. */
  archiveEntries: 60_000,
  /** In one answer: entries that the files change, mistakes, and files that are none of the map. */
  entries: 500,
  mistakes: 200,
  others: 50,
} as const
const L = COMPANY_MAP_FILE_LIMITS

const Count = z.number().int().min(0)
const Seen = z.string().regex(/^sha256:[0-9a-f]{64}$/)

/**
 * What a file does to its entry. `new`, `changed`: it comes in as a draft, or waits beside what a person wrote. `same`: the entry says this, and nothing happens. `waits`: the same change came in before
 * and waits for somebody. `older`: the map said exactly this before, and says something newer now: the file was not brought up to date, so it is left. `refused`: somebody rejected exactly this. `out`:
 * the entry was taken out of the map, and stays out. With `again` the `older` and the `refused` ones come in, too.
 */
export const COMPANY_MAP_FILE_RESULTS = ['new', 'changed', 'same', 'waits', 'older', 'refused', 'out'] as const
export type CompanyMapFileResult = (typeof COMPANY_MAP_FILE_RESULTS)[number]

const Counts = z.strictObject({
  new: Count, changed: Count, same: Count, waits: Count, older: Count, refused: Count, out: Count,
  /** Entries that belong to another area by the head of the files. Nobody has to approve that, and only a person moves them. */
  areas: Count,
  /** Entries of the map, as far as the caller sees them, that have no file here. They stay. */
  missing: Count,
})

export const CompanyMapFileMistake = z.strictObject({
  file: z.string(), line: Count.nullable(), column: Count.nullable(),
  /** `in.erp.key`. Empty: it is about the whole file. */
  field: z.string(), message: z.string(),
})
export type CompanyMapFileMistake = z.infer<typeof CompanyMapFileMistake>

export const CompanyMapFilesCompared = z.strictObject({
  /** For `take`. Null while there is a mistake, and when nothing would change. */
  seen: Seen.nullable(),
  /** Files that are an entry. */
  files: Count,
  counts: Counts,
  /** What is not `same`: first what changes something. */
  entries: z.array(z.strictObject({
    kind: z.enum(COMPANY_MAP_KINDS), id: z.string(), title: z.string(), file: z.string(), becomes: z.enum(COMPANY_MAP_FILE_RESULTS),
    /** It would wait beside the entry, until somebody takes it: a program sent it, or somebody else is writing on that entry. */
    beside: z.boolean(),
    /** What is different from what the entry says now. To a token: from what counts. */
    changes: z.array(StudioMapChange).max(STUDIO_MAP_LIMITS.changes),
  })).max(L.entries),
  /** All of them, also those that are not in the answer any more. */
  mistakesTotal: Count,
  mistakes: z.array(CompanyMapFileMistake).max(L.mistakes),
  /** Files beside the map, such as a README: they are left alone. */
  othersTotal: Count,
  others: z.array(z.string()).max(L.others),
  /** So many files say a state or an approval. It is not taken: only people approve. */
  saysState: Count,
})
export type CompanyMapFilesCompared = z.infer<typeof CompanyMapFilesCompared>

export const CompanyMapFilesTaken = z.strictObject({ counts: Counts })
export type CompanyMapFilesTaken = z.infer<typeof CompanyMapFilesTaken>

const FILES = '/api/v1/orgs/:orgId/company-map/files' as const
const params = z.strictObject({ orgId: Id })
/** Of `curl --data-binary @map.zip`, of a browser, and of a script. */
const ARCHIVE = { contentTypes: ['application/zip', 'application/gzip'], timeoutSeconds: 110 } as const
const sends = { auth: 'session_or_token', scopes: ['company_map:write'], scope: 'org', rawBody: ARCHIVE, maxBodyBytes: L.archiveBytes, params } as const
const Again = z.enum(['true', 'false']).default('false').transform((text) => text === 'true')

export const COMPANY_MAP_FILE_ROUTES = {
  'companyMapFiles.get': defineRoute({
    id: 'companyMapFiles.get', auth: 'session_or_token', scopes: ['company_map:read'], scope: 'org', answerSeconds: 110, method: 'GET', path: FILES, params,
    query: z.strictObject({ as: z.enum(['zip', 'tar.gz']).default('zip') }), response: { kind: 'stream', contentTypes: ['application/zip', 'application/gzip'] },
  }),
  'companyMapFiles.compare': defineRoute({ ...sends, id: 'companyMapFiles.compare', method: 'POST', repeatable: true, path: `${FILES}/compare`, response: CompanyMapFilesCompared }),
  'companyMapFiles.take': defineRoute({ ...sends, id: 'companyMapFiles.take', method: 'POST', path: FILES, query: z.strictObject({ seen: Seen, again: Again }), response: CompanyMapFilesTaken }),
} as const
