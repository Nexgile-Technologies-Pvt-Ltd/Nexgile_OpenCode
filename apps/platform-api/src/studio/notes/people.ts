/**
 * The people whom a note on a picture can name (FLW-8, docs/agents/notes.md): whoever may see the project, and nobody else. Whoever is named
 * hears of it as soon as the note is saved, once for each note.
 */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_NOTE_LIMITS as L, type StudioFileInput, type StudioNotePeople, type StudioSaved } from '@nexgile/platform-client'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import type { Notifier } from '../../notifications/notify.ts'
import { nearest, peopleWho, reaches } from '../access/store.ts'
import { openProject, type StudioActor } from '../projects/service.ts'
import { readFiles } from '../projects/store.ts'
import { packageReading } from '../reading/index.ts'
import { namesOf } from '../releases/store.ts'

/** Those whose name or address has the words, by name. */
export async function findPeople(tx: OrgTx, projectId: string, q: string): Promise<StudioNotePeople> {
  await openProject(tx, projectId)
  const [name, email] = [tx.fragment`coalesce(nullif(trim(u.display_name), ''), u.primary_email::text)`, tx.fragment`u.primary_email::text`]
  const rows = await tx.named('studio.notes.people')<{ id: string; name: string }>`
    select u.id, ${name} as name ${peopleWho(tx, q)} and ${reaches(tx, projectId, 'look')} order by ${nearest(tx, name, email, q)}, u.id limit ${L.found}`
  return { people: rows.map(({ id, name: called }) => ({ id, name: called.slice(0, 200) })) }
}

const NAMES_SOMEBODY = /@\[[^\n]{1,400}?\]\(user:/
/** What a note may say: longer names are cut in it as its author's. */
const sameName = (written: string, own: string) => written.trim() === own.trim().slice(0, PACKAGE_LIMITS.title).trim()

/** After a save by a person. Whoever may not see the project is not told (`resource` of the notice). A note that comes with a file names people too, and its author has asked them long ago: only what `actor` wrote is told. */
export async function tellNamed(env: { notifier: Notifier }, tx: OrgTx, actor: StudioActor & { userId: string }, projectId: string, { saved, version }: StudioSaved, sent: readonly StudioFileInput[]): Promise<void> {
  if (!saved) return
  const paths = sent.filter(({ path, content }) => path.startsWith('notes/') && NAMES_SOMEBODY.test(content)).map(({ path }) => path)
  if (paths.length === 0) return
  const texts = async (at: number | null) => (at === null ? [] : (await readFiles(tx, projectId, at, paths, { notes: true })).map(({ path, content }): [string, string] => [path, content]))
  const named = await packageReading().named({ before: await texts(version.previous), after: await texts(version.version) })
  const own = (await namesOf(tx, [actor.userId])).get(actor.userId) ?? null
  const told = named.filter(({ isNew, by }) => !isNew || (own !== null && sameName(by, own))).slice(0, L.told)
  if (told.length === 0) return
  const project = await openProject(tx, projectId)
  for (const { note, people: ids } of told) {
    await env.notifier.notify(tx, {
      type: 'studio.note.named', orgId: tx.orgId, recipients: ids.slice(0, L.people), actorId: actor.userId, dedupeKey: `studio:note:named:${projectId}:${note}:${version.version}`,
      payload: { projectId, noteId: note, name: project.title, actorName: own },
    })
  }
}
