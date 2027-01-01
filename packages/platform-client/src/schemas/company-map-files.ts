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
 *
 * What a program keeps in code, one entry after the other (the kind `company-map` of the settings API, and the Terraform provider, work with these):
 *
 * GET    /entries                   companyMapFiles.entries   company_map.read     what the map says, as far as the code is concerned
 * GET    /entries/:kind/:entryId    companyMapFiles.entry     company_map.read     one of them
 * PUT    /entries/:kind/:entryId    companyMapFiles.keep      company_map.write    what its file says now: a draft, or it waits beside what a person wrote
 * DELETE /entries/:kind/:entryId    companyMapFiles.leave     company_map.write    it is not in the code any more: what counts stays until a person takes it out
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { COMPANY_MAP_KINDS, COMPANY_MAP_LIMITS } from './company-map.ts'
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
  /** What is kept in code, on a page. */
  page: 100,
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

/**
 * How an entry stands to what the code said last. `approved`, `outdated`: somebody approved what is here. `waits`: the code said this, and nobody has approved it yet. `in_work`: the code said this, and a
 * person writes on with it. What they write is not told before it counts.
 */
export const COMPANY_MAP_KEPT_STATES = ['approved', 'outdated', 'waits', 'in_work'] as const
export type CompanyMapKeptState = (typeof COMPANY_MAP_KEPT_STATES)[number]

/** Everything that stands in the file of an entry. */
const Content = z.record(z.string().max(100), z.unknown())
export const CompanyMapKept = z.strictObject({
  kind: z.enum(COMPANY_MAP_KINDS), id: z.string(), title: z.string(), area: z.string().nullable(),
  /** Its path, as in the archive. */
  file: z.string(),
  state: z.enum(COMPANY_MAP_KEPT_STATES),
  content: Content,
  /** Of the whole content, also of words of a document that the caller may not read and that are left out of it. */
  digest: z.string(),
  /** When the code said this last. Null: it said nothing about it yet. */
  saidAt: Timestamp.nullable(),
})
export type CompanyMapKept = z.infer<typeof CompanyMapKept>

const FILES = '/api/v1/orgs/:orgId/company-map/files' as const
const ENTRY = `${FILES}/entries/:kind/:entryId` as const
const params = z.strictObject({ orgId: Id })
/** Of `curl --data-binary @map.zip`, of a browser, and of a script. */
const ARCHIVE = { contentTypes: ['application/zip', 'application/gzip'], timeoutSeconds: 110 } as const
const sends = { auth: 'session_or_token', scopes: ['company_map:write'], scope: 'org', rawBody: ARCHIVE, maxBodyBytes: L.archiveBytes, params } as const
const ofEntry = params.extend({ kind: z.enum(COMPANY_MAP_KINDS), entryId: z.string().min(1).max(64) })
const one = { auth: 'session_or_token', scope: 'org', path: ENTRY, params: ofEntry } as const
const Again = z.enum(['true', 'false']).default('false').transform((text) => text === 'true')

export const COMPANY_MAP_FILE_ROUTES = {
  'companyMapFiles.get': defineRoute({
    id: 'companyMapFiles.get', auth: 'session_or_token', scopes: ['company_map:read'], scope: 'org', answerSeconds: 110, method: 'GET', path: FILES, params,
    query: z.strictObject({ as: z.enum(['zip', 'tar.gz']).default('zip') }), response: { kind: 'stream', contentTypes: ['application/zip', 'application/gzip'] },
  }),
  'companyMapFiles.compare': defineRoute({ ...sends, id: 'companyMapFiles.compare', method: 'POST', repeatable: true, path: `${FILES}/compare`, response: CompanyMapFilesCompared }),
  'companyMapFiles.take': defineRoute({ ...sends, id: 'companyMapFiles.take', method: 'POST', path: FILES, query: z.strictObject({ seen: Seen, again: Again }), response: CompanyMapFilesTaken }),
  'companyMapFiles.entries': defineRoute({
    id: 'companyMapFiles.entries', auth: 'session_or_token', scopes: ['company_map:read'], scope: 'org', method: 'GET', path: `${FILES}/entries`, params,
    query: z.strictObject({ limit: z.coerce.number().int().min(1).max(L.page).default(L.page), cursor: z.string().max(200).optional() }),
    response: z.strictObject({ items: z.array(CompanyMapKept).max(L.page), nextCursor: z.string().max(200).nullable() }),
  }),
  'companyMapFiles.entry': defineRoute({ ...one, scopes: ['company_map:read'], id: 'companyMapFiles.entry', method: 'GET', response: CompanyMapKept }),
  'companyMapFiles.keep': defineRoute({ ...one, scopes: ['company_map:write'], id: 'companyMapFiles.keep', method: 'PUT', body: z.strictObject({ content: Content }), response: CompanyMapKept, maxBodyBytes: COMPANY_MAP_LIMITS.entryBytes }),
  /** `waits`: it counts on until a person takes it out. */
  'companyMapFiles.leave': defineRoute({ ...one, scopes: ['company_map:write'], id: 'companyMapFiles.leave', method: 'DELETE', response: z.strictObject({ waits: z.boolean() }) }),
} as const
