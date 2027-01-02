/**
 * People who work in a project while an agent writes in it, for the tests by chance (beside-people.integration.ts): each of them does one thing after the
 * other, chosen by chance, until `stop`. `check` says afterwards what must hold: nothing that a person wrote is gone, and all work has an end.
 */
import { expect } from 'bun:test'
import type { DesignMap } from '@nexgile/platform-client'
import { createCollabProvider, SPEC_COLLAB_FIELD, yjsAdapter, type CollabProvider, type CollabSocket, type CollabTicket, type SpecDocumentKind } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { BASE, type OrgsWorld, type Person } from '../../../../test/helpers/two-orgs.ts'
import { startServers, type WebSocketRouteRegistry } from '../../../server.ts'
import { applyServerChange, readLiveDocument } from '../../collab/index.ts'
import { pageTakesEnv } from '../../page-takes/env.ts'
import { goOnTaking } from '../../page-takes/take.ts'
import { goOnTakingBack } from '../../page-takes/undo.ts'

export const pick = <T,>(of: readonly T[]): T => of[Math.floor(Math.random() * of.length)]!
export const pause = (most: number) => Bun.sleep(Math.random() * most)

export interface Doc {
  id: string
  kind: SpecDocumentKind
  name: string
  title: string
  markdown: string
}

/** What happened, for all rounds of a test. */
export class Seen {
  problems: string[] = []
  counts: Record<string, number> = {}
  count(what: string, how: number | string): void {
    const key = `${what} ${how}`.slice(0, 200)
    this.counts[key] = (this.counts[key] ?? 0) + 1
  }
  end(rounds: number): void {
    console.log(`${rounds} rounds ${JSON.stringify(this.counts, null, 1)}`)
    for (const one of new Set(this.problems)) console.log(`PROBLEM ${one}`)
    expect([...new Set(this.problems)].map((one) => one.slice(0, 300))).toEqual([])
  }
}

export const documentsOf = async (w: OrgsWorld, projectId: string, gone = false): Promise<Doc[]> =>
  (await w.t.admin`select id, kind, name, title, markdown from spec_documents where project_id = ${projectId} and (deleted_at is not null) = ${gone} order by created_at`) as Doc[]

/** The clock goes on by itself, so that what is done one after the other has different times, and what PostgreSQL dates itself is a day later still. */
export function clockGoesOn(w: OrgsWorld): void {
  let ahead = w.clock.now - Date.now()
  Object.defineProperty(w.clock, 'now', { get: () => Date.now() + ahead, set: (at: number) => (ahead = at - Date.now()) })
}
export async function datesOfTheDatabase(w: OrgsWorld): Promise<void> {
  const later = Math.round((w.clock.now - Date.now()) / 1000) + 86_400
  // in a trigger and not as a default: some queries name the time themselves (`clock_timestamp()`). What the service dates by its own clock stays
  for (const [table, column] of [['spec_document_updates', 'created_at'], ['spec_document_versions', 'created_at'], ['spec_activity', 'at']])
    await w.t.admin.unsafe(`
      create or replace function ${table}_later() returns trigger language plpgsql as $$ begin
        if new.${column} < clock_timestamp() + interval '1 minute' then new.${column} := new.${column} + interval '${later} seconds'; end if;
        return new;
      end $$;
      create or replace trigger a_day_later before insert on ${table} for each row execute function ${table}_later()`)
}

/** Where people open pages, to type in them. */
export function pagesToOpen(w: OrgsWorld, webSockets: WebSocketRouteRegistry) {
  const app = w.app({ config: { port: 0, internalPort: 0 } })
  const servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
  return {
    socket: (who: Person) => (url: string) => new WebSocket(url.replace(/^wss?:\/\/[^/]+/, `ws://127.0.0.1:${servers.public.port}`), { headers: { origin: BASE, cookie: who.cookie } } as unknown as string[]) as unknown as CollabSocket,
    close: () => servers.forceClose(),
  }
}
export type PagesToOpen = ReturnType<typeof pagesToOpen>

/** The paragraph that says just this. */
function paragraph(at: Y.XmlFragment | Y.XmlElement, says: string): Y.XmlText | null {
  for (const node of at.toArray()) {
    const found = node instanceof Y.XmlText ? (node.toString() === says ? node : null) : node instanceof Y.XmlElement ? paragraph(node, says) : null
    if (found) return found
  }
  return null
}

/** `people`: the first is the owner. ACTIONS='move take' does just these. */
export function busyPeople({ w, orgId, people, projectId, runId, seen, pages }: { pages: PagesToOpen; w: OrgsWorld; orgId: string; people: readonly Person[]; projectId: string; runId: string; seen: Seen }) {
  const { problems } = seen
  const count = seen.count.bind(seen)
  const org = `/api/v1/orgs/${orgId}`
  const takes = pageTakesEnv(w.deps)
  const docs = (gone = false) => documentsOf(w, projectId, gone)

  // ---- what people did, to look for afterwards ----
  const written = new Map<string, string[]>()
  const titles = new Map<string, string[]>()
  const deleted = new Set<string>()
  const boxes = new Map<string, string>()
  const comments = new Map<string, string[]>()
  /** Pages of which somebody took an old version: what was written since is not there any more, and that is what they wanted. */
  const older = new Set<string>()
  /** Only in some rounds: the others can say of every sentence whether it is there. */
  const takesOldVersions = process.env.ACTIONS !== undefined || Math.random() < 0.3
  const confirmed = new Map<string, { page: string; rule: string; text: string }>()
  let marks = 0
  const story: string[] = []
  const tell = (line: string) => story.push(`${Math.round(performance.now())} ${line}`)

  const call = async (who: Person, what: string, method: string, path: string, body?: unknown) => {
    w.clock.now += 400
    const res = await w.call(who, method, `${org}${path}`, body)
    count(what, res.status < 300 ? 'ok' : `${res.status} ${res.body?.error?.details?.reason ?? res.body?.error?.code ?? ''}`)
    if (res.status >= 500) problems.push(`${what}: ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`)
    return res
  }
  const run = `/spec-projects/${projectId}/recovery-runs/${runId}`
  const actions: Record<string, (who: Person) => Promise<unknown>> = {
    async take(who) {
      const list = (await call(who, 'pages', 'GET', `${run}/pages`)).body
      const waiting = (list.items ?? []).filter((i: { state: string }) => i.state === 'waits')
      if (waiting.length === 0) return
      const some = Math.random() < 0.3 ? waiting : waiting.filter(() => Math.random() < 0.4)
      if (some.length === 0) return
      await call(who, 'take', 'POST', `/spec-projects/${projectId}/page-takes`, { of: { runId }, pages: some.map((i: { messageId: string; proposalId: string }) => ({ messageId: i.messageId, proposalId: i.proposalId })), withFlags: true })
    },
    async one(who) {
      const list = (await call(who, 'pages', 'GET', `${run}/pages`)).body
      const waiting = (list.items ?? []).filter((i: { state: string; chatId: string | null }) => i.state === 'waits' && i.chatId)
      if (waiting.length === 0) return
      const i = pick(waiting) as { chatId: string; messageId: string; proposalId: string }
      await call(who, 'take one', 'POST', `/agent-chats/${i.chatId}/messages/${i.messageId}/apply`, { proposalId: i.proposalId })
    },
    async takeBack(who) {
      if (Math.random() < 0.7) return
      const [last] = (await w.t.admin`select id from page_takes where project_id = ${projectId} and taken_by = ${who.userId} order by created_at desc limit 1`) as Array<{ id: string }>
      if (last) await call(who, 'take back', 'POST', `/spec-projects/${projectId}/page-takes/${last.id}/undo`)
    },
    async write(who) {
      const all = await docs()
      if (all.length === 0) return
      const d = pick(all)
      const mark = `Written by hand ${++marks}.`
      try {
        await applyServerChange(orgId, d.id, { kind: 'api', actorUserId: who.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, `${adapter.toMarkdown(doc, kind).trimEnd()}\n\n${mark}\n`, kind, 'api'))
        written.set(d.id, [...(written.get(d.id) ?? []), mark])
        count('write', 'ok')
        tell(`${mark} ${d.id}`)
      } catch (err) {
        count('write', (err as Error).message.slice(0, 60))
      }
    },
    /** Opens a page and types a sentence, one letter after the other; now and then the connection breaks. */
    async type(who) {
      const all = await docs()
      if (all.length === 0) return
      const d = pick(all)
      const first = `T${++marks}`
      const sockets: CollabSocket[] = []
      const provider: CollabProvider = createCollabProvider({
        documentId: d.id,
        doc: new Y.Doc(),
        kind: d.kind,
        getTicket: async () => {
          const res = await call(who, 'open', 'POST', `/documents/${d.id}/collab-ticket`)
          if (res.status !== 201) throw Object.assign(new Error(`no ticket: ${res.status}`), { status: res.status })
          return res.body as CollabTicket
        },
        createSocket: (url) => {
          const socket = pages.socket(who)(url)
          sockets.push(socket)
          return socket
        },
        backoff: { minMs: 20, maxMs: 100 },
      })
      const until = async (is: () => boolean, ms: number) => {
        for (const late = Date.now() + ms; !is() && Date.now() < late; ) await Bun.sleep(5)
        return is()
      }
      try {
        if (!(await until(() => provider.status() === 'synced', 3000))) return count('type', `not open: ${provider.status()}`)
        yjsAdapter.applyMarkdown(provider.doc(), `${yjsAdapter.toMarkdown(provider.doc(), d.kind).trimEnd()}\n\n${first}\n`, d.kind, 'editor')
        const typedIn = provider.doc()
        const line = paragraph(typedIn.getXmlFragment(SPEC_COLLAB_FIELD), first)
        if (!line) return problems.push(`${first} is not where it was typed`)
        for (const letter of ' typed by hand.') {
          line.insert(line.length, letter)
          if (Math.random() < 0.03) sockets.at(-1)?.close()
          await pause(25)
        }
        const mark = `${first} typed by hand.`
        // the page says "Saved" only then
        if (!(await until(() => provider.status() === 'synced' && provider.pendingUpdates() === 0, 5000))) return count('type', `not saved: ${provider.status()}`)
        // it lost the right to write for a moment and began again from the page as it is: it shows what was typed, to copy
        if (provider.doc() !== typedIn) return count('type', `began again, shows it: ${provider.unsentText()?.includes(line.toString())}`)
        count('type', 'saved')
        tell(`${mark} ${d.id}, with ${sockets.length} connections`)
        written.set(d.id, [...(written.get(d.id) ?? []), mark])
      } finally {
        provider.destroy()
      }
    },
    async rename(who) {
      const all = await docs()
      if (all.length === 0) return
      const d = pick(all)
      const title = `Named by hand ${++marks}`
      const res = await call(who, 'rename', 'PATCH', `/documents/${d.id}`, { title })
      if (res.status < 300) titles.set(d.id, [...(titles.get(d.id) ?? []), title])
    },
    async move(who) {
      const all = (await docs()).filter((d) => d.kind === 'feature')
      if (all.length < 2) return
      await call(who, 'move', 'PATCH', `/documents/${pick(all).id}/position`, { parentId: Math.random() < 0.4 ? null : pick(all).id })
    },
    async remove(who) {
      if (Math.random() < 0.7) return
      const all = (await docs()).filter((d) => d.name !== 'overview')
      if (all.length === 0) return
      const d = pick(all)
      if ((await call(who, 'delete', 'DELETE', `/documents/${d.id}`)).status < 300) deleted.add(d.id)
    },
    async oldVersion(who) {
      const all = await docs()
      if (all.length === 0 || !takesOldVersions) return
      const d = pick(all)
      const versions = ((await call(who, 'versions', 'GET', `/documents/${d.id}/versions`)).body.items ?? []) as Array<{ id: string }>
      if (versions.length === 0) return
      older.add(d.id)
      const [now] = (await w.t.admin`select revision::float8 as revision from spec_documents where id = ${d.id}`) as Array<{ revision: number }>
      await call(who, 'old version', 'POST', `/document-versions/${pick(versions).id}/restore`, { revision: now?.revision ?? 0 })
    },
    async bringBack(who) {
      const gone = (await docs(true)).filter((d) => deleted.has(d.id))
      if (gone.length === 0) return
      const d = pick(gone)
      if ((await call(who, 'bring back', 'POST', `/spec-projects/${projectId}/deleted-documents/${d.id}/restore`)).status < 300) deleted.delete(d.id)
    },
    async comment(who) {
      const all = await docs()
      if (all.length === 0) return
      const d = pick(all)
      const exact = /What feature \d+ is for\.|What it does\./.exec(d.markdown)?.[0]
      const body = `Asked by hand ${++marks}`
      const res = await call(who, 'comment', 'POST', `/documents/${d.id}/comment-threads`, { anchor: exact && Math.random() < 0.7 ? { type: 'quote', quote: { exact } } : { type: 'document' }, body })
      if (res.status < 300) comments.set(d.id, [...(comments.get(d.id) ?? []), body])
    },
    async confirm(who) {
      const all = (await docs()).filter((d) => d.kind === 'feature')
      if (all.length === 0) return
      const page = pick(all).id
      const rules = ((await call(who, 'rules', 'GET', `/documents/${page}/rules`)).body.items ?? []) as Array<{ id: string; text: string; state: string }>
      const rule = pick(rules.filter((r) => r.state === 'live'))
      if (!rule) return
      if ((await call(who, 'confirm a rule', 'PUT', `/documents/${page}/rules/${rule.id}/confirmation`, { text: rule.text })).status < 300) confirmed.set(rule.id, { page, rule: rule.id, text: rule.text })
    },
    async decide(who) {
      const some = (await w.t.admin`select id from spec_suggestions where project_id = ${projectId} and status = 'pending' order by random() limit 1`) as Array<{ id: string }>
      if (some[0]) await call(who, 'decide', 'POST', `/suggestions/${some[0].id}/${pick(['accept', 'reject'])}`)
    },
    async map(who) {
      const { body } = await call(who, 'map', 'GET', `/spec-projects/${projectId}/design-map`)
      const box = pick((body.boxes ?? []) as Array<{ id: string; name: string }>)
      if (!box) return
      const line = `Said by hand ${++marks}`
      const res = await call(who, 'change the map', 'POST', `/spec-projects/${projectId}/design-map/changes`, { what: 'words', box: box.id, line })
      if (res.status < 300) boxes.set(box.id, line)
      tell(`${line} at ${box.id}: ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`)
    },
    async ownPage(who) {
      if (Math.random() < 0.8) return
      const n = 1 + Math.floor(Math.random() * 40)
      const res = await call(who, 'own page', 'POST', `/spec-projects/${projectId}/documents`, { kind: 'feature', name: `feature-${n}`, title: `Feature ${n}` })
      if (res.status < 300) titles.set(res.body.id, [`Feature ${n}`])
    },
    async run(who) {
      if (Math.random() < 0.5) return
      await call(who, 'pause', 'POST', `${run}/pause`)
      await pause(60)
      await call(pick(people), 'continue', 'POST', `${run}/continue`)
    },
    async area(who) {
      const areas = ((await call(who, 'areas', 'GET', `${run}/areas?limit=200`)).body.items ?? []) as Array<{ id: string; version: number; state: string; leftOut?: boolean }>
      const a = pick(areas)
      if (!a) return
      await call(who, 'area', 'PATCH', `${run}/areas/${a.id}`, { version: a.version, ...pick([{ leftOut: true }, { leftOut: false }, { name: `Area by hand ${++marks}` }, { stopped: true }]) })
    },
    async report(who) {
      await call(who, 'report', 'GET', `${run}/report`)
      await call(who, 'work', 'GET', `${run}/work`)
    },
  }

  // ---- everything at once ----
  let over = false
  // ACTIONS='move take' does just these
  const names = (process.env.ACTIONS ?? Object.keys(actions).join(' ')).split(' ')
  const busy = people.map(async (who) => {
    while (!over) {
      const what = pick(names)
      await actions[what]!(who).catch((err: Error) => problems.push(`${what} threw: ${err.message.slice(0, 300)}`))
      await pause(50)
    }
  })
  const taking = (async () => {
    for (;;) {
      const open = (await w.t.admin`select id, state from page_takes where project_id = ${projectId} and state in ('working', 'undoing')`) as Array<{ id: string; state: string }>
      if (open.length === 0 && over) return
      for (const t of open) await (t.state === 'working' ? goOnTaking : goOnTakingBack)(takes, { orgId, takeId: t.id }).catch((err: Error) => problems.push(`taking ${t.state}: ${err.message.slice(0, 300)}`))
      await Bun.sleep(10)
    }
  })()

  /** They end what they do. */
  async function stop(): Promise<void> {
    over = true
    await Promise.all(busy)
  }
  /** What they took over or back is all written, and whoever hears of it is done. */
  async function taken(): Promise<void> {
    await taking
    await Bun.sleep(400)
    // the copy of a page that is read here follows what is typed; on a busy machine that takes a while
    const isBehind = async () => (await docs()).some((d) => !older.has(d.id) && (written.get(d.id) ?? []).some((s) => !d.markdown.includes(s)))
    for (let i = 0; i < 50 && (await isBehind()); i++) await Bun.sleep(100)
  }
  const goOn = () => call(people[0]!, 'continue', 'POST', `${run}/continue`)
  async function check(): Promise<void> {
    // ---- what must hold ----
    const [end] = (await w.t.admin`select state, pause from recovery_runs where id = ${runId}`) as Array<{ state: string; pause: unknown }>
    count('run', end!.state)
    if (!['done', 'stopped'].includes(end!.state)) problems.push(`the run is ${end!.state} ${JSON.stringify(end!.pause)}`)
    const jobs = (await w.t.admin`select kind, state, error from recovery_jobs where run_id = ${runId}`) as Array<{ kind: string; state: string; error: string | null }>
    if (jobs.some((j) => j.state === 'running')) problems.push(`answers without an end: ${JSON.stringify(jobs.filter((j) => j.state === 'running'))}`)
    for (const j of jobs) count(`answer ${j.kind}`, `${j.state} ${j.error ?? ''}`)
    const now = new Map((await docs()).map((d) => [d.id, d]))
    const gone = new Map((await docs(true)).map((d) => [d.id, d]))
    for (const [doc, sentences] of written) {
      const d = now.get(doc)
      if (!d) {
        if (!deleted.has(doc)) problems.push(`a page with a sentence of a person is gone, and nobody deleted it: ${gone.get(doc)?.title ?? 'for good'} ${JSON.stringify(story.filter((l) => l.includes(doc)))}`)
        continue
      }
      for (const s of older.has(doc) ? [] : sentences) {
        if (d.markdown.includes(s)) continue
        const live = await readLiveDocument(orgId, doc, ({ doc: page, adapter, kind }) => adapter.toMarkdown(page, kind))
        problems.push(`"${s}" is ${live?.includes(s) ? 'in the live page and not in its copy' : 'not in the page any more'}: ${d.title} ${JSON.stringify(d.markdown)} ${JSON.stringify(story.filter((l) => l.includes(doc)))}`)
      }
    }
    for (const [doc, said] of titles) {
      const d = now.get(doc)
      if (!d && !deleted.has(doc)) problems.push(`a page that a person named is gone, and nobody deleted it: ${said.at(-1)}`)
      if (d && !said.slice(-3).includes(d.title)) problems.push(`"${said.at(-1)}" is called ${d.title}`)
    }
    for (const doc of deleted) if (now.has(doc)) problems.push(`a deleted page is there again: ${now.get(doc)!.title}`)
    const map = (await call(people[0]!, 'map', 'GET', `/spec-projects/${projectId}/design-map`)).body as DesignMap
    for (const [box, line] of boxes) {
      const shown = map.boxes.find((b) => b.id === box)
      const inText = [...now.values()].some((d) => d.markdown.includes(line))
      const waits = ((await w.t.admin`select 1 from spec_suggestions where project_id = ${projectId} and (after_text like ${`%${line}%`} or before_text like ${`%${line}%`})`) as unknown[]).length > 0
      const where = shown?.line === line ? 'on its box' : map.boxes.some((b) => b.line === line) ? 'on another box' : inText ? 'in a text' : waits ? 'in a suggestion' : [...gone.values()].some((d) => d.markdown.includes(line)) ? 'in a deleted page' : 'nowhere'
      count('line of a person', where)
      if (where === 'nowhere' && older.size === 0) problems.push(`"${line}" of the box ${box} is nowhere ${JSON.stringify(story.filter((l) => l.includes(box)))}`)
    }
    const pages = (await call(people[0]!, 'pages', 'GET', `${run}/pages`)).body as { items: Array<{ state: string; title: string; created: { id: string } | null }> }
    for (const i of pages.items) count('page', i.state)
    for (const t of (await w.t.admin`select state, stays, problem ->> 'code' as problem from page_take_pages where project_id = ${projectId}`) as Array<{ state: string; stays: string[] | null; problem: string | null }>) {
      count('a press', `${t.state} ${(t.stays ?? []).join('+')}${t.problem ?? ''}`)
      if (t.problem === 'internal') problems.push('a page of a press could not be taken over, and nobody knows why')
    }
    const said = new Set(((await w.t.admin`select c.body from spec_comments c join spec_comment_threads t on t.id = c.thread_id where t.project_id = ${projectId}`) as Array<{ body: string }>).map((c) => c.body))
    for (const [doc, bodies] of comments) {
      if (!now.has(doc) && !deleted.has(doc)) problems.push(`a page with a comment of a person is gone, and nobody deleted it: ${gone.get(doc)?.title ?? 'for good'}`)
      else for (const body of bodies) if (!said.has(body)) problems.push(`the comment "${body}" is gone`)
    }
    for (const { page, rule, text } of confirmed.values()) {
      if (!now.has(page)) {
        if (!deleted.has(page)) problems.push(`a page with a rule that a person confirmed is gone, and nobody deleted it: ${gone.get(page)?.title ?? 'for good'}`)
        continue
      }
      const list = (await call(people[0]!, 'rules', 'GET', `/documents/${page}/rules`)).body.items as Array<{ id: string; state: string; text: string; certainty: { confirmation: { text: string; current: boolean } | null } | null }>
      const shown = list.find((r) => r.id === rule)
      count('a confirmed rule', shown ? `${shown.state} ${shown.certainty?.confirmation?.current}` : 'left the text')
      if (shown?.state === 'live' && !shown.certainty?.confirmation) problems.push(`nobody knows any more that "${text}" was confirmed: ${JSON.stringify(shown).slice(0, 400)}`)
    }
    const made = pages.items.flatMap((i) => (i.state === 'taken' && i.created ? [i.created.id] : []))
    if (new Set(made).size !== made.length) problems.push('two pages of the run say that they are the same document')
    const errors = w.lines.filter((l) => /"level":(50|60|"error"|"fatal")/.test(l))
    for (const line of errors) problems.push(`logged: ${line.slice(0, 500)}`)
    w.lines.length = 0
  }
  return { stop, goOn, taken, check }
}
