/**
 * Live co-editing as the web app does it (OPS-08's L6, SPC-02): each editor is `@nexgile/spec-editor`'s own
 * `createCollabProvider` on a Bun WebSocket that sends the person's cookie and the web origin, with a new single-use
 * ticket from `specs.collab.ticket` for each connection, exactly as the browser's editor gets one.
 *
 * - **Targets** (`ensureCoeditTarget`): a spec project `LOADC` in each organisation (made once), the load people as its
 *   editors, and per run one spec for each document under load (its first document is edited), deleted at the end.
 * - **Edits**: every editor owns one paragraph of the document, `Load editor <n> wrote <seq>.`, and each edit
 *   replaces its text through the adapter's ProseMirror transaction (`yjsAdapter.edit`), as typing over a line does.
 *   The document stays the same size however long a run lasts.
 * - **Propagation** (`EditTracker`): an edit is timed from the moment it is made to the moment the last of the
 *   document's other editors holds it (what the server's `specs_collab_propagation_seconds` measures, plus both
 *   sockets and the client). A receiver that sees a later edit of the same editor first holds the earlier one too
 *   (the later text replaced it), so a merged update still counts.
 * - **Convergence** (`docHash`): at the end each client's Markdown and state vector are hashed and compared with a
 *   fresh read-only client's, which is the server's copy.
 */
import { createHash } from 'node:crypto'
import { createCollabProvider, SPEC_COLLAB_FIELD, yjsAdapter, type CollabProvider, type CollabSocket, type CollabStatus, type CollabTicket, type SpecDocumentKind } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { call, callOk, type Session } from '../../tests/isolation/helpers/http.ts'
import type { IsolationTarget } from '../../tests/isolation/helpers/target.ts'
import type { OrgRef } from './local.ts'

export const COEDIT_PROJECT_KEY = 'LOADC'
/** The origin of the driver's own edits (a receiver ignores its own). */
export const LOCAL_EDIT = 'load-editor'

type Page<T> = { items: T[]; nextCursor: string | null }

export interface CoeditDocument {
  org: OrgRef
  specId: string
  id: string
  kind: SpecDocumentKind
}

export interface CoeditTarget {
  org: OrgRef
  projectId: string
  documents: CoeditDocument[]
}

/** The organisation's `LOADC` project (made when missing), `people` as its editors and `documents` new specs. */
export async function ensureCoeditTarget(target: IsolationTarget, org: OrgRef, people: readonly Session[], documents: number, runLabel: string): Promise<CoeditTarget> {
  const base = `/api/v1/orgs/${org.id}`
  const projects = await callOk<Page<{ id: string; key: string }>>(target, org.owner, 'GET', `${base}/spec-projects?limit=100`)
  let project = projects.items.find((p) => p.key === COEDIT_PROJECT_KEY)
  if (!project) project = await callOk<{ id: string; key: string }>(target, org.owner, 'POST', `${base}/spec-projects`, { name: 'Load test co-editing', key: COEDIT_PROJECT_KEY, visibility: 'organisation' }, 201)
  for (const p of people) await callOk(target, org.owner, 'PUT', `${base}/spec-projects/${project.id}/members/${p.userId}`, { role: 'editor' })
  const out: CoeditDocument[] = []
  for (let i = 0; i < documents; i++) {
    const spec = await callOk<{ id: string; documents: Array<{ id: string; kind: SpecDocumentKind }> }>(
      target,
      org.owner,
      'POST',
      `${base}/spec-projects/${project.id}/specs`,
      { name: `Load co-editing ${runLabel} ${i + 1}`, type: 'feature', description: 'OPS-08 L6: every editor rewrites its own line once a second.' },
      201,
    )
    const doc = spec.documents[0]
    if (!doc) throw new Error(`the spec made for co-editing has no document (${spec.id})`)
    out.push({ org, specId: spec.id, id: doc.id, kind: doc.kind })
  }
  return { org, projectId: project.id, documents: out }
}

/** Deletes the run's specs (and so their documents). Answers what could not be deleted. */
export async function cleanCoeditTarget(target: IsolationTarget, t: CoeditTarget): Promise<string[]> {
  const problems: string[] = []
  for (const d of t.documents) {
    const a = await call(target, t.org.owner, 'DELETE', `/api/v1/orgs/${t.org.id}/specs/${d.specId}`)
    if (a.status >= 300 && a.status !== 404) problems.push(`spec ${d.specId}: ${a.status} ${a.text.slice(0, 120)}`)
  }
  return problems
}

/** The line editor `n` owns, after its edit `seq` (0: before any edit). */
export const editorLine = (n: number, seq: number) => `Load editor ${n} wrote ${seq}.`
const LINE = /Load editor (\d+) wrote (\d+)\./g

/** Every editor line in a text (the document's XML), as editor → seq. */
export function linesIn(text: string): Map<number, number> {
  const out = new Map<number, number>()
  for (const m of text.matchAll(LINE)) out.set(Number(m[1]), Number(m[2]))
  return out
}

/** A document's Markdown and state vector, hashed: clients holding the same updates hash the same. */
export function docHash(doc: Y.Doc, kind: SpecDocumentKind): string {
  const h = createHash('sha256')
  h.update(yjsAdapter.toMarkdown(doc, kind))
  h.update('\u0000')
  // the state vector lists clients in an order of its own: sort it
  const sv = [...Y.decodeStateVector(Y.encodeStateVector(doc))].sort((a, b) => a[0] - b[0])
  h.update(JSON.stringify(sv))
  return h.digest('hex')
}

/** Replaces the text of editor `n`'s paragraph with `editorLine(n, seq)`; false when the paragraph is not there. */
export function rewriteLine(doc: Y.Doc, kind: SpecDocumentKind, n: number, seq: number): boolean {
  const prefix = `Load editor ${n} wrote `
  let found = false
  yjsAdapter.edit(
    doc,
    kind,
    (tr) => {
      tr.doc.descendants((node, pos) => {
        if (found) return false
        if (node.type.name === 'paragraph' && node.textContent.startsWith(prefix)) {
          tr.insertText(editorLine(n, seq), pos + 1, pos + 1 + node.content.size)
          found = true
          return false
        }
        return true
      })
    },
    LOCAL_EDIT,
  )
  return found
}

/** Adds a paragraph for each of `editors` that has none yet (the first editor seeds the document). */
export function seedLines(doc: Y.Doc, kind: SpecDocumentKind, editors: number): void {
  const have = linesIn(doc.getXmlFragment(SPEC_COLLAB_FIELD).toString())
  const missing = Array.from({ length: editors }, (_, i) => i + 1).filter((n) => !have.has(n))
  if (missing.length === 0) return
  const md = yjsAdapter.toMarkdown(doc, kind).replace(/\s+$/, '')
  yjsAdapter.applyMarkdown(doc, `${md}\n\n${missing.map((n) => editorLine(n, 0)).join('\n\n')}\n`, kind, LOCAL_EDIT)
}

interface Pending {
  seq: number
  at: number
  waiting: Set<number>
}

/**
 * Edits waiting for their receivers, per document and editor. `sent` names the receivers an edit waits for (the
 * document's other editors); `seen` is a receiver holding an editor's line at `seq`, which covers every earlier edit
 * of that editor. An edit is done once no receiver is left; its time goes to `done`.
 */
export class EditTracker {
  private readonly pending = new Map<string, Pending[]>()
  private readonly lastSeen = new Map<string, number>()
  outstanding = 0

  constructor(private readonly done: (ms: number) => void) {}

  sent(doc: number, editor: number, seq: number, at: number, receivers: Iterable<number>): void {
    const waiting = new Set(receivers)
    if (waiting.size === 0) return
    const key = `${doc}:${editor}`
    const list = this.pending.get(key) ?? []
    list.push({ seq, at, waiting })
    this.pending.set(key, list)
    this.outstanding++
  }

  seen(doc: number, receiver: number, editor: number, seq: number, at: number): void {
    const seenKey = `${doc}:${receiver}:${editor}`
    if ((this.lastSeen.get(seenKey) ?? -1) >= seq) return
    this.lastSeen.set(seenKey, seq)
    const list = this.pending.get(`${doc}:${editor}`)
    if (!list) return
    for (let i = 0; i < list.length; ) {
      const p = list[i]!
      if (p.seq > seq) break
      p.waiting.delete(receiver)
      if (p.waiting.size === 0) {
        list.splice(i, 1)
        this.outstanding--
        this.done(at - p.at)
      } else i++
    }
  }
}

export interface Editor {
  /** 1-based within its document. */
  n: number
  person: Session
  provider: CollabProvider
  closes: number[]
  status(): CollabStatus
}

/** A ticket as the web app gets one; throws with the status so the provider backs off (401: signed out). */
export async function collabTicket(target: IsolationTarget, who: Session, d: CoeditDocument): Promise<CollabTicket> {
  const res = await call(target, who, 'POST', `/api/v1/orgs/${d.org.id}/documents/${d.id}/collab-ticket`)
  if (res.status !== 201) throw Object.assign(new Error(`collab ticket ${res.status}`), { status: res.status })
  return res.json as CollabTicket
}

/**
 * The text of each part of the document a transaction changed: an edit's paragraph text, or the whole document when
 * the server's first state arrives. Reading only these, not the whole document after every update, is what lets one
 * driver process keep up with documents of 50 editors: each update reaches 49 others, and reading the whole document
 * each time cost 0.5 s of CPU a second for one such document (the rest of the driver's work on it, 0.28 s).
 */
export function changedTexts(tr: Y.Transaction): string[] {
  return [...tr.changed.keys()].flatMap((type) => (type instanceof Y.XmlFragment || type instanceof Y.Text ? [type.toString()] : []))
}

/**
 * One editor of document `d`: its provider, with `onRemote` called after each update that came from the server
 * (with the text of what it changed, `changedTexts`). The socket sends the cookie and the web origin as a browser
 * would.
 */
export function openEditor(target: IsolationTarget, d: CoeditDocument, n: number, person: Session, onRemote: (changed: readonly string[]) => void): Editor {
  const closes: number[] = []
  let current: Y.Doc | null = null
  const listen = (doc: Y.Doc) => {
    if (current === doc) return
    current = doc
    // the root defined as what it is, so a change to it reads as the document (an undefined root is a plain type)
    doc.getXmlFragment(SPEC_COLLAB_FIELD)
    doc.on('afterTransaction', (tr: Y.Transaction) => {
      if (tr.origin !== LOCAL_EDIT && tr.changed.size > 0) onRemote(changedTexts(tr))
    })
  }
  const doc = new Y.Doc()
  listen(doc)
  const provider = createCollabProvider({
    documentId: d.id,
    doc,
    kind: d.kind,
    getTicket: () => collabTicket(target, person, d),
    createSocket: (url) => {
      const ws = new WebSocket(url, { headers: { origin: target.web, cookie: person.cookie } } as unknown as string[])
      ws.addEventListener('close', (e) => closes.push((e as CloseEvent).code))
      return ws as unknown as CollabSocket
    },
    onDocReplaced: listen,
  })
  return { n, person, provider, closes, status: () => provider.status() }
}

/** Waits until every editor is `synced`, or throws naming those that are not after `timeoutMs`. */
export async function untilSynced(editors: readonly Editor[], timeoutMs: number): Promise<void> {
  const end = Date.now() + timeoutMs
  for (;;) {
    const notYet = editors.filter((e) => e.status() !== 'synced')
    if (notYet.length === 0) return
    if (Date.now() > end) {
      const byStatus = new Map<string, number>()
      for (const e of notYet) byStatus.set(e.status(), (byStatus.get(e.status()) ?? 0) + 1)
      const closes = [...new Set(notYet.flatMap((e) => e.closes))]
      throw new Error(`${notYet.length} of ${editors.length} editors not synced after ${timeoutMs / 1000} s (${[...byStatus].map(([s, k]) => `${k} ${s}`).join(', ')}${closes.length ? `; close codes ${closes.join(', ')}` : ''})`)
    }
    await Bun.sleep(100)
  }
}

/**
 * How the people are spread over the editors: document `d`'s editor `i` is person `(start of d + i) % people`, so
 * one document never has the same person twice while there are at least as many people as editors of the largest
 * document, and nobody holds more than `ceil(editors / people)` sockets (SPC-02 allows 20 per person and instance).
 */
export function personFor(docStart: number, i: number, people: number): number {
  return (docStart + i) % people
}

/** People enough for `editorsPerDoc` editors: the largest document's editors, and at most `perPerson` sockets each. */
export function peopleFor(editorsPerDoc: readonly number[], perPerson: number, available: number): number {
  const total = editorsPerDoc.reduce((a, b) => a + b, 0)
  const widest = Math.max(0, ...editorsPerDoc)
  return Math.min(available, Math.max(widest, Math.ceil(total / perPerson)))
}
