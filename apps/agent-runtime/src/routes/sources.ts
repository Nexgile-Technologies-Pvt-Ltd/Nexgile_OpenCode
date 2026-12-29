/**
 * Entries of the business map whose source is not as it was: a column is gone, a description is another one, the last day comes or is over
 * (docs/agents/map-watch.md). Its owner reads what has changed, and says that the entry is still right.
 */
import { namesOf } from '@nexgile/agent-runtime/people'
import { getPersonInArea, listFindings, listSourceLooks, type AreaTx, type FindingRow } from '@nexgile/agent-runtime/store'
import { confirmEntry, reasonOfFinding } from '@nexgile/agent-runtime/watch'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Id, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { personOf } from './people.ts'

/** A new version of a business system changes hundreds of entries at once. */
const MOST = 500

const EntryKind = z.enum(['object', 'link', 'number', 'example', 'rule', 'read', 'action'])
const Entry = z.object({ kind: EntryKind, id: z.string() })
/** `dates`: the last day of the entry comes or is over, and no source has a part in it. Its name is empty. */
const Source = z.object({ kind: z.enum(['database', 'service', 'document', 'dates']), /** The connection, or the document. */ name: z.string() })
/** `asked`: the entry is used until its owner answers, or until `until`. With `dates`, only a new version of the package answers. `waiting`: a whole table is away, and a second look comes at `until`. `stopped`: it is not used. */
const State = z.enum(['asked', 'waiting', 'stopped'])

const Changed = z.object({
  package: z.string(),
  entry: Entry,
  title: z.string(),
  /** A role, or `person:` and an id or an address. */
  owner: z.string(),
  source: Source,
  state: State,
  /** The first change in a sentence, and how many more there are. */
  why: z.string(),
  foundAt: Time,
  until: Time.nullable(),
  /** Whether the caller is the owner, and there is something to confirm. */
  mayConfirm: z.boolean(),
})
const User = z.object({ id: z.string(), title: z.string() })

async function namesNow(tx: AreaTx, caller: Caller): Promise<string[]> {
  const person = caller.kind === 'person' ? await getPersonInArea(tx, caller.id) : null
  return person?.active ? namesOf(person) : []
}

const sourceOf = ({ kind, source }: FindingRow) => ({ kind, name: source })
const mayConfirm = ({ kind, state, owner }: FindingRow, names: readonly string[]): boolean => kind !== 'dates' && state !== 'waiting' && names.includes(owner)

function entryOf(entry: string): z.infer<typeof Entry> {
  const at = entry.indexOf('/')
  return { kind: entry.slice(0, at) as z.infer<typeof EntryKind>, id: entry.slice(at + 1) }
}

const params = z.object({ area: z.string(), package: Id, kind: EntryKind, entry: Id })
const NOT_THERE = 'This entry is as its sources are, or there is no such entry. Read the list again.'

export const sourceRoutes = [
  route({
    id: 'sources.list_changes',
    method: 'GET',
    path: '/api/v1/areas/:area/source-changes',
    who: { kind: 'any_role' },
    summary: `The entries of the business map whose source is not as it was: those of the caller first, then the newest, ${MOST} at most. And the sources that could not be read at the last look.`,
    answer: z.object({ changes: z.array(Changed), more: z.boolean(), unseen: z.array(Source.extend({ /** The last look that saw it, or the first try. */ since: Time, tries: z.int() })) }),
    handle: ({ runtime, area, caller }) =>
      runtime.store.inArea(area, async (tx) => {
        const names = await namesNow(tx, caller)
        const findings = await listFindings(tx, { ownersFirst: names, limit: MOST + 1 })
        const unseen = (await listSourceLooks(tx)).filter(({ failures }) => failures > 0)
        return {
          changes: findings.slice(0, MOST).map((finding) => {
            const { package: name, entry, title, owner, state, foundAt, until } = finding
            return { package: name, entry: entryOf(entry), title, owner, source: sourceOf(finding), state, why: reasonOfFinding(finding), foundAt, until, mayConfirm: mayConfirm(finding, names) }
          }),
          more: findings.length > MOST,
          unseen: unseen.map(({ kind, source, unseenSince, failures }) => ({ kind, name: source, since: unseenSince, tries: failures })),
        }
      }, 'sources.list_changes'),
  }),
  route({
    id: 'sources.get_changes',
    method: 'GET',
    path: '/api/v1/areas/:area/source-changes/:package/:kind/:entry',
    who: { kind: 'any_role' },
    summary: 'What has changed about the sources of one entry, and who uses it.',
    params,
    answer: z.object({
      package: z.string(),
      entry: Entry,
      title: z.string(),
      owner: z.string(),
      usedBy: z.object({ workflows: z.array(User), agents: z.array(User) }),
      sources: z.array(
        z.object({
          source: Source,
          state: State,
          foundAt: Time,
          until: Time.nullable(),
          /** `broken`: a part is gone or of another sort. `maybe`: something else about it is another one. The texts name what a source said, and come from outside. */
          changes: z.array(z.object({ effect: z.enum(['broken', 'maybe']), place: z.string(), text: z.string() })),
          /** A confirmation names it, so that nobody confirms a change that they have not read. */
          seen: z.string(),
          mayConfirm: z.boolean(),
        }),
      ),
    }),
    handle: ({ runtime, area, params: { package: name, kind, entry }, caller }) =>
      runtime.store.inArea(area, async (tx) => {
        const findings = await listFindings(tx, { only: [{ package: name, entry: `${kind}/${entry}` }] })
        const [first] = findings
        if (!first) throw new HttpError('not_found', NOT_THERE)
        const names = await namesNow(tx, caller)
        return {
          package: name,
          entry: { kind, id: entry },
          title: first.title,
          owner: first.owner,
          usedBy: first.usedBy,
          sources: findings.map((finding) => ({
            source: sourceOf(finding), state: finding.state, foundAt: finding.foundAt, until: finding.until, seen: finding.seen, mayConfirm: mayConfirm(finding, names),
            changes: finding.changes.map(({ effect, place, text }) => ({ effect, place, text })),
          })),
        }
      }, 'sources.get_changes'),
  }),
  route({
    id: 'sources.confirm',
    method: 'POST',
    path: '/api/v1/areas/:area/source-changes/:package/:kind/:entry/confirm',
    who: { kind: 'any_role', people: true },
    summary: 'The owner of the entry says that it is still right. From then on it is compared with its source as it is now. The record of the area names the person.',
    params,
    body: z.strictObject({ source: z.strictObject({ kind: Source.shape.kind, name: z.string().max(1000) }), seen: z.string().min(1).max(100) }),
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, params: { package: name, kind, entry }, body: { source, seen }, caller }) {
      const { id: personId } = personOf(caller)
      const did = await confirmEntry(runtime, area, { package: name, entry: `${kind}/${entry}`, kind: source.kind, source: source.name, seen, personId })
      if (did === 'not_there') throw new HttpError('not_found', NOT_THERE)
      if (did === 'not_owner') throw new HttpError('forbidden', 'Only the owner of this entry can say that it is still right.')
      if (did === 'changed_again') throw new HttpError('conflict', 'The source has changed again. Read what is different now first.')
      if (did === 'needs_version') throw new HttpError('conflict', 'Nobody can confirm a last day. Only a new version of the package can name a later one.')
      runtime.log.info('entry_confirmed', { area, package: name, entry: `${kind}/${entry}`, by: personId })
    },
  }),
]
