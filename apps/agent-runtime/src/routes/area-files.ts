/**
 * All files of an area (FIL-7): the list with search and filter, as a page and as a file, what deletes them with a reason, how much room they take, for
 * how long they stay, and the holds that keep a case for a legal case. docs/agents/files.md#all-files-of-an-area is the page.
 */
import { type Deletion, FILE_COLUMNS, type FileLine, filesCsv, type ListedFile, MOST_FILES_DELETED, TIGHT } from '@nexgile/agent-runtime/area-files'
import { LARGE_KINDS, MEMORY_OF_READING } from '@nexgile/agent-runtime/documents'
import { opensFiles } from '@nexgile/agent-runtime/secrets'
import { type AreaFilesFilter, getRecordTime, namesOfIds, pageOf } from '@nexgile/agent-runtime/store'
import { CSV_LANGUAGES, CSV_SEPARATORS } from '@nexgile/agent-runtime/usage'
import { KIND_WORDS } from '@nexgile/agent-spec/file-kinds'
import { ARCHIVE_LIMITS } from '@nexgile/file-readers/archive'
import { z } from 'zod'
import { givesParts } from '../area-settings/link-places.ts'
import { download } from '../http/downloads.ts'
import { HttpError } from '../http/errors.ts'
import { Cursor, cursorOf, Id, reason, Search, Time } from '../http/fields.ts'
import { inForm } from '../http/newer-words.ts'
import { route } from '../http/routes.ts'
import { openTo } from '../inbox/given-file.ts'
import { rolesOf } from '../runs/may-see.ts'
import { titlesIn, packagesForTitles } from '../runs/workflow-titles.ts'
import type { Runtime } from '../runtime.ts'
import { CHANGERS, READERS, zoneOf } from './memory-shared.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'

const FILES = '/api/v1/areas/:area/files'
const HOLDS = '/api/v1/areas/:area/holds'
const FEATURE = { feature: 'files' } as const
/** For how long files stay is for whoever sets it too. */
const SEES_TIME = { kind: 'roles', roles: ['operator', 'auditor', 'administrator'] } as const
const Reason = reason('says nothing: write why, for the record')
const DAY_MS = 86_400_000
/** So many lines of the file with commas come from the database at once. */
const LINES_AT_ONCE = 1000

const FILTER = {
  /** None but these, with commas between them: for whoever wants to know what became of some that they have seen. An address with more than 100 can be too long for a server on the way. */
  ids: z.string().max(10_000).transform((text) => text.split(',')).pipe(z.array(Id).min(1).max(MOST_FILES_DELETED)).optional(),
  /** Letters of its name, the beginning of the key of its case, or letters of the name of whoever gave it. */
  search: Search.optional(),
  kind: z.enum(KIND_WORDS).optional(),
  /** `came`: somebody or a system brought it. `written`: an agent or a workflow made it here. */
  origin: z.enum(['came', 'written']).optional(),
  olderThanDays: z.coerce.number().int().min(1).max(36_500).optional(),
  /** `held`: its case has to stay for a legal case. `personal`: an agent has read it, and the checks of the content found personal data. `bank`: the same with numbers of accounts and cards. */
  only: z.enum(['held', 'personal', 'bank']).optional(),
  /** The SHA-256 of a file that somebody has in their hand, in small letters: every file here with exactly these bytes. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/, 'is no SHA-256 in small letters').optional(),
  /** What a file says about itself, such as `nexgile-file:…`: every version of the one that an agent or a workflow wrote here, also when this copy was changed since (docs/agents/written-by-ai.md). */
  mark: z.string().min(1).max(200).transform((text) => text.replace(/^nexgile-file:/, '')).optional(),
}
const Filter = z.object(FILTER)
const filterOf = ({ ids, olderThanDays, search, kind, origin, only, sha256, mark }: z.output<typeof Filter>, now: Date): AreaFilesFilter => ({
  ...(ids && { ids }), ...(search !== undefined && { search }), ...(kind && { kind }), ...(origin && { origin }), ...(only && { only }), ...(sha256 && { digest: sha256 }), ...(mark && { mark }), ...(olderThanDays !== undefined && { before: new Date(now.getTime() - olderThanDays * DAY_MS) }),
})

/** How many are written down, and never which. */
function passwordsIn({ areaSettings }: Runtime, area: string): { written: number; ask: { role: string; hours: number } | null } {
  const { ask, hours } = areaSettings.of(area, 'filePasswords')
  return { written: Object.values(areaSettings.of(area, 'secrets')).filter(opensFiles).length, ask: ask === undefined ? null : { role: ask, hours } }
}

const Kept = z.object({
  /**
   * `day`: it goes at the time `at`, by the next round. `hold`: its case has to stay for a legal case. `open`: its case is not over. `base`: a knowledge
   * base has it. `always`: it goes with the record of its run, which nobody has set a time for. `deleting`: nobody can open it any more, and its bytes go now.
   */
  why: z.enum(['day', 'hold', 'open', 'base', 'always', 'deleting']),
  at: Time.nullable(),
})
const Listed = z.object({
  id: Id,
  /** Null: it is deleted. */
  name: z.string().nullable(),
  type: z.string(),
  size: z.number(),
  addedAt: Time,
  who: z.object({
    /** `outside`: a person without an account. `system`: a connection of the area. `source`: a source of a knowledge base. */
    kind: z.enum(['person', 'outside', 'key', 'event', 'system', 'source', 'agent', 'workflow']),
    /** Null: nobody knows it any more. */
    name: z.string().nullable(),
  }),
  /** A model made this picture for an agent. */
  isDrawn: z.boolean(),
  /** It says itself that words of a model stand in it (docs/agents/written-by-ai.md): all of them, or a part. Null: none do, or a file of this kind cannot say it. */
  aiWords: z.enum(['all', 'part']).nullable(),
  /** It was handed in as a link, and its bytes are not here: how people call the system in which it lies. It counts for no room, and `files.content` does not give it. */
  staysIn: z.string().nullable(),
  case: z.object({
    id: Id,
    /** Null: its personal data is deleted. */
    key: z.string().nullable(),
    run: Id.nullable(),
    /** Somebody tried a draft with it. It goes after 30 days. */
    isTry: z.boolean(),
  }).nullable(),
  package: z.string().nullable(),
  workflow: z.object({ id: z.string(), title: z.string().nullable() }).nullable(),
  base: z.object({ id: z.string(), title: z.string().nullable() }).nullable(),
  kept: Kept,
  /** The kinds of personal data that the checks of the content found when an agent read it, never a value. Empty: none, or no agent has read it. */
  personal: z.array(z.string()),
  /** So many other cases have a file with the same bytes. Each has its own copy, so deleting one leaves the others. 100: so many or more. */
  sameElsewhere: z.int(),
  /** Whether the caller may open it (`files.content`). */
  mayOpen: z.boolean(),
})
const Page = z.object({ files: z.array(Listed), next: z.string().nullable(), timeZone: z.string() })

const TimeOfFiles = z.object({
  /** So many days after the end of its case a file goes. Null: with the record of its run. */
  days: z.int().nullable(),
  /** What the settings say since less than a week. */
  next: z.object({ days: z.int(), from: Time }).nullable(),
  /** So many days after the end of a run its record goes, and every file of it at the latest. Null: never. */
  recordDays: z.int().nullable(),
})

type Titles = ReturnType<typeof titlesIn>
const SOURCE = 'source:'

const linksIn = ({ areaSettings }: Runtime, area: string) => ({
  places: Object.entries(areaSettings.of(area, 'linkPlaces')).map(([place, { title, connection, below = null, looksItself = false }]) => ({ place, title, connection, below, looksItself })),
  over: Object.entries(areaSettings.of(area, 'connections')).filter(([, connection]) => givesParts(connection)).map(([connection, { kind }]) => ({ connection, needsFolder: kind !== 'http' })),
})

function whoOf({ givenBy: { kind, id }, isOutside, package: pkg, workflow }: ListedFile, names: Awaited<ReturnType<typeof namesOfIds>>, titles: Titles): z.input<typeof Listed>['who'] {
  switch (kind) {
    case 'person':
      return isOutside ? { kind: 'outside', name: null } : { kind, name: names.people[id] ?? null }
    case 'api':
      return { kind: 'key', name: names.keys[id] ?? null }
    case 'event':
      return { kind, name: id }
    case 'connection':
      return id.startsWith(SOURCE) ? { kind: 'source', name: null } : { kind: 'system', name: id }
    case 'agent':
      return { kind, name: (pkg && titles.agent(pkg, id)) ?? id }
    case 'workflow':
      return { kind, name: (pkg && workflow && titles.workflow(pkg, workflow)) ?? workflow ?? id }
    default:
      // one that only a newer version of the Runtime knows
      return { kind, name: null }
  }
}

const namesFor = (runtime: Runtime, area: string, files: readonly ListedFile[]) => {
  const of = (kind: ListedFile['givenBy']['kind']) => [...new Set(files.flatMap(({ givenBy, isOutside }) => (givenBy.kind === kind && !isOutside ? [givenBy.id] : [])))]
  return runtime.store.inArea(area, (tx) => namesOfIds(tx, { people: of('person'), keys: of('api') }), 'area_files.names')
}

function shown(file: ListedFile, who: z.input<typeof Listed>['who'], titles: Titles, mayOpen: boolean): z.input<typeof Listed> {
  const { id, name, type, size, addedAt, caseId, caseKey, runId, isTry, package: pkg, workflow, baseId, baseTitle, kept, personal, sameElsewhere, isDrawn, aiWords, staysIn } = file
  return {
    id, name, type, size, addedAt, who, isDrawn, aiWords, staysIn, package: pkg, personal, sameElsewhere, mayOpen,
    case: caseId === null ? null : { id: caseId, key: caseKey, run: runId, isTry },
    workflow: workflow === null ? null : { id: workflow, title: titles.workflow(pkg!, workflow) },
    base: baseId === null ? null : { id: baseId, title: baseTitle },
    kept: { why: kept.why, at: kept.why === 'day' ? kept.at : null },
  }
}

/** Every file that fits, page by page as the caller takes them: a million of them do not wait in the memory. */
async function* linesOf(runtime: Runtime, area: string, filter: AreaFilesFilter, csv: ReturnType<typeof filesCsv>, titles: Titles, first: readonly ListedFile[]): AsyncGenerator<string> {
  yield csv.head
  for (let files = first; files.length > 0; ) {
    const names = await namesFor(runtime, area, files)
    yield files.map((file) => csv.line({
      id: file.id, name: file.name, type: file.type, size: file.size, case: file.caseKey, run: file.runId, package: file.package, workflow: file.workflow && ((file.package && titles.workflow(file.package, file.workflow)) ?? file.workflow),
      origin: file.givenBy.kind === 'agent' || file.givenBy.kind === 'workflow' ? 'written' : 'came', who: whoOf(file, names, titles).name, addedAt: file.addedAt, kept: file.kept, personal: file.personal, sameElsewhere: file.sameElsewhere,
    } satisfies FileLine)).join('')
    if (files.length < LINES_AT_ONCE) return
    files = await runtime.files.ofArea.list(area, filter, { after: files.at(-1)!, limit: LINES_AT_ONCE })
  }
}

const WHY_LEFT: Record<Deletion['left'][number]['why'], string> = {
  gone: 'It is not there any more.',
  open: 'Its case is not over. It can be deleted when the case has ended.',
  held: 'Its case has to stay for a legal case. Nothing deletes it before the hold has ended.',
  base: 'It is a document of a knowledge base. Take it out there.',
  try: 'It belongs to a try of a draft, and goes with it after 30 days.',
}

/** What stands in the list and in the file with commas is the same. */
async function first(runtime: Runtime, area: string, query: z.output<typeof Filter>, page: Parameters<Runtime['files']['ofArea']['list']>[2]) {
  const filter = filterOf(query, runtime.clock.now())
  const [files, packages] = await Promise.all([runtime.files.ofArea.list(area, filter, page), packagesForTitles(runtime, area)])
  return { filter, files, titles: titlesIn(packages) }
}

export const areaFileRoutes = [
  route({
    id: 'files.list',
    method: 'GET',
    path: FILES,
    who: READERS,
    ...FEATURE,
    summary: 'Every file that came into the area or was written in it, the newest first, with its case, who gave it, its size and until when it stays. Names and sizes alone: `mayOpen` says whether the caller may open one. As JSON or as a file with commas (CSV).',
    query: z.object({
      ...FILTER,
      /** `next` of the page before. */
      before: Cursor.optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
      /** `csv`: all files that fit, and not one page. */
      format: z.enum(['json', 'csv']).default('json'),
      /** Of a file for people: headings and words in this language, times of the area. Without it, the file is for programs: names of columns that never change, a comma, and times in UTC. */
      language: z.enum(CSV_LANGUAGES).optional(),
      /** What the spreadsheet of the person takes between two cells, by the region of their computer. Without it, `semicolon` for `de` and else `comma`. */
      separator: z.enum(CSV_SEPARATORS).optional(),
    }),
    answer: {
      own: `The page. With \`format=csv\` a file with one line for each file that fits, and these columns: ${FILE_COLUMNS.join(', ')}`, type: 'text/csv',
      json: { 200: Page },
    },
    async handle({ runtime, area, caller, query: { before, limit, format, language, separator, ...query }, requestId }) {
      // another copy of the Runtime may have changed how long files stay a moment ago
      await runtime.areaSettings.look()
      const timeZone = zoneOf(runtime, area)
      if (format === 'csv') {
        const { filter, files, titles } = await first(runtime, area, query, { limit: LINES_AT_ONCE })
        runtime.log.info('files_listed_as_csv', { area, by: caller.kind === 'nobody' ? null : caller.id })
        return new Response(download(linesOf(runtime, area, filter, filesCsv(language ?? null, timeZone, separator), titles, files)), { headers: { 'content-type': 'text/csv; charset=utf-8; header=present', 'content-disposition': `attachment; filename="files-${area}.csv"` } })
      }
      const { files: found, titles } = await first(runtime, area, query, { after: before && { addedAt: before.at, id: before.id }, limit: limit + 1 })
      const { page: files, last } = pageOf(found, limit)
      const [names, open] = await Promise.all([namesFor(runtime, area, files), openTo(runtime, area, caller, files.map(({ id }) => id))])
      return Response.json(await inForm(Page, {
        files: files.map((file) => shown(file, whoOf(file, names, titles), titles, open.has(file.id))), next: last ? cursorOf(last.addedAt, last.id) : null, timeZone,
      }, runtime, { route: 'files.list', request: requestId }))
    },
  }),
  route({
    id: 'files.space',
    method: 'GET',
    path: '/api/v1/areas/:area/files-space',
    who: SEES_TIME,
    ...FEATURE,
    summary: 'How many files the area has, how much room they take and may take, how large one may be and what it takes to read one, and for how long they stay after the end of their case. With a filter also how many files fit, for whoever sees the list.',
    query: Filter,
    answer: z.object({
      files: z.number(),
      bytes: z.number(),
      /** Null: the settings give the files no limit. */
      most: z.number().nullable(),
      /** From 80 % on. `full`: people and programs cannot hand in a file any more. */
      state: z.enum(['free', 'tight', 'full']),
      /** Those that the filter finds. Null: there is no filter. */
      found: z.object({ files: z.number(), bytes: z.number() }).nullable(),
      time: TimeOfFiles,
      /** So many bytes one file may have that a person, a program or an event brings, and all files of one start together. `start` null: nobody counts them. */
      sizes: z.object({ file: z.int(), start: z.int().nullable() }),
      /**
       * What it takes to read a large one, by its kind. `memory`: so many bytes the process has at most that reads one of 100 MB. `pages`: so many pages that are pictures are read of one file.
       * `inside`: so many bytes more than the archive itself all files in it may have together.
       */
      reading: z.array(z.object({ kind: z.enum(LARGE_KINDS), memory: z.int(), pages: z.int().nullable(), inside: z.int().nullable() })),
      /**
       * Files that open only with a password (docs/agents/locked-files.md). `written`: so many passwords are written down here, and each such file is tried with them. `ask`: whom a run asks when
       * none fits, and for how many hours it waits. Null: nobody is asked.
       */
      passwords: z.object({ written: z.int(), ask: z.object({ role: z.string(), hours: z.int() }).nullable() }),
      /** From where the area takes links to files that stay in their system (`linkPlaces`, `files.link`). */
      links: z.object({
        places: z.array(z.object({ /** Its name, for programs. */ place: z.string(), title: z.string(), connection: z.string(), /** The folder. Null: all of what the connection leads to. */ below: z.string().nullable(), looksItself: z.boolean() })),
        /** The connections over which files can be read in parts. `needsFolder`: a place has to say which folder. */
        over: z.array(z.object({ connection: z.string(), needsFolder: z.boolean() })),
      }),
      timeZone: z.string(),
    }),
    async handle({ runtime, area, caller, query }) {
      const { ofArea } = runtime.files
      const isFiltered = Object.values(query).some((value) => value !== undefined)
      const roles = rolesOf(caller, area)
      if (isFiltered && !READERS.roles.some((role) => roles.has(role))) throw new HttpError('forbidden', `This needs the role ${READERS.roles.join(' or ')} in this area.`)
      // another copy of the Runtime may have changed how long files stay a moment ago
      await runtime.areaSettings.look()
      const now = runtime.clock.now()
      const [{ files, bytes, most }, found, time, record] = await Promise.all([
        ofArea.space(area), isFiltered ? ofArea.space(area, filterOf(query, now)) : null, ofArea.time(area), runtime.store.inArea(area, (tx) => getRecordTime(tx, now), 'area_files.time'),
      ])
      return {
        files, bytes, most, state: most === null || bytes < most * TIGHT ? 'free' as const : bytes < most ? 'tight' as const : 'full' as const, found: found && { files: found.files, bytes: found.bytes },
        time: { ...time, recordDays: record?.days ?? null }, sizes: runtime.files.sizesOf(area),
        reading: LARGE_KINDS.map((kind) => ({ kind, memory: MEMORY_OF_READING[kind], pages: kind === 'scan' ? runtime.files.mostPages(area) : null, inside: kind === 'zip' ? ARCHIVE_LIMITS.allBytes : null })),
        passwords: passwordsIn(runtime, area), links: linksIn(runtime, area), timeZone: zoneOf(runtime, area),
      }
    },
  }),
  route({
    id: 'files.delete',
    method: 'POST',
    path: `${FILES}/deletions`,
    who: CHANGERS,
    ...FEATURE,
    summary: 'Deletes files whose case is over, for ever and with every copy of their text here. The record of each case stays and says who deleted which file, when and why. What cannot go stays, and the answer says why.',
    body: z.strictObject({ files: z.array(Id).min(1, 'names no file').max(MOST_FILES_DELETED), reason: Reason }),
    answer: z.object({
      deleted: z.array(Id),
      left: z.array(z.object({ file: Id, why: z.enum(['gone', 'open', 'held', 'base', 'try']), message: z.string() })),
      /** Of so many, the bytes are still there: the store is slow or away. Nobody can open them any more, and it goes on by itself. */
      deleting: z.int(),
    }),
    async handle({ runtime, area, caller, body }) {
      const by = personOf(caller)
      const { deleted, left, deleting } = await runtime.files.ofArea.delete(area, body.files, body.reason, by)
      if (deleted.length > 0) runtime.log.info('files_deleted', { area, files: deleted.length, left: left.length, by: by.id })
      return { deleted, left: left.map(({ id, why }) => ({ file: id, why, message: WHY_LEFT[why] })), deleting }
    },
  }),
  route({
    id: 'holds.list',
    method: 'GET',
    path: HOLDS,
    who: READERS,
    ...FEATURE,
    summary: 'What has to stay for a legal case, the newest first: cases with their files, and what agents remember about somebody.',
    answer: z.object({
      holds: z.array(z.object({
        id: Id,
        kind: z.enum(['case', 'memory']),
        /** The case, or the memory. */
        target: Id,
        /** The key of the case. Null: it is a memory. */
        case: z.string().nullable(),
        run: Id.nullable(),
        package: z.string().nullable(),
        /** So many files stay with the case. */
        files: z.int(),
        reason: z.string(),
        by: ChangedBy,
        at: Time,
      })),
      timeZone: z.string(),
    }),
    async handle({ runtime, area }) {
      const holds = await runtime.files.ofArea.holds(area)
      const names = await namesIn(runtime, area, holds.map(({ person }) => person))
      return { holds: holds.map(({ id, kind, target, about, runId, package: pkg, files, reason: why, person, at }) => ({ id, kind, target, case: about, run: runId, package: pkg, files, reason: why, by: { id: person, name: names.get(person) ?? null }, at })), timeZone: zoneOf(runtime, area) }
    },
  }),
  route({
    id: 'holds.put',
    method: 'POST',
    path: HOLDS,
    who: CHANGERS,
    ...FEATURE,
    summary: 'Keeps a case for a legal case: from now on nothing deletes its files, its record or its personal data, not by hand, not after their time and not by the command that forgets a person. Work goes on.',
    body: z.strictObject({ case: Id, reason: Reason }),
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, caller, body }) {
      const by = personOf(caller)
      const deed = await runtime.files.ofArea.hold(area, body.case, body.reason, by)
      if (deed === 'held') throw new HttpError('conflict', 'There is a hold on this case already.', { reason: 'held' })
      if (deed === 'gone') throw new HttpError('not_found', 'There is no such case, its data is deleted, or it is a try of a draft.')
      runtime.log.info('case_held', { area, case: body.case, by: by.id })
    },
  }),
  route({
    id: 'holds.end',
    method: 'POST',
    path: `${HOLDS}/:hold/end`,
    who: CHANGERS,
    ...FEATURE,
    summary: 'Ends a hold: what is past its time goes with the next round, within an hour.',
    params: z.object({ area: z.string(), hold: Id }),
    body: z.strictObject({ reason: Reason }),
    answer: null,
    async handle({ runtime, area, caller, params: { hold }, body }) {
      const by = personOf(caller)
      const deed = await runtime.files.ofArea.endHold(area, hold, body.reason, by)
      const ended = typeof deed === 'object' ? await runtime.memory.endHold(area, deed.memory, body.reason, by) : deed
      if (ended === 'gone') throw new HttpError('not_found', 'There is no such hold any more.')
      runtime.log.info('hold_ended', { area, hold, by: by.id })
    },
  }),
]
