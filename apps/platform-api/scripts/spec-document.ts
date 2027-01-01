#!/usr/bin/env bun
/**
 * A spec document's setup and its other people for SPC-03's journeys of the web suite (`apps/web/e2e/specs/`), on the
 * local stack. The suite runs `carets` and `write` with the stack's env, as here, and has the others done by a program that stays
 * (`documentTexts` of `apps/web/e2e/support/admin.ts`, `scripts/e2e-program.ts`):
 *
 *   bun --env-file=../../infra/.env.local scripts/spec-document.ts seed --org <org id> --document <id> --file <path.md>
 *   … seed-all --org <org id> --file <path.json> [--links yes]
 *   … lock --org <org id> --document <id> --lock approved|none
 *   … carets --as <email,email,…> --org <slug> --project <key> --spec <slug> --doc <kind> [--count 20] [--seconds 60] [--base http://localhost:5180]
 *   … write --as <email> --org <slug> --project <key> --spec <slug> --doc <kind> --text <line> [--base …]
 *
 * - `seed`: the document's text before anyone opened it (no API writes a document's text; SPC-02 builds its first
 *   state from the stored Markdown). It refuses a document that was opened already, whose text is its CRDT state.
 * - `seed-all`: the same for many documents in one go (a whole project's), the file being `[{ "document": <id>, "markdown": … }]`.
 *   With `--links yes` their links and blocks are read out too, as SPC-09 does after a revision of an opened document.
 * - `lock`: SPC-07 approves documents; until then this sets the stored lock, which tickets asked for afterwards carry.
 * - `carets`: `--count` connections (split over the people of `--as`: SPC-02 allows 20 per person) whose carets move
 *   to another place every 100 ms; it prints `ready <n>` once all are in the document and stops after `--seconds` or
 *   at SIGTERM.
 * - `write`: one connection of `--as` appends a paragraph `--text` in its own copy and sends it, as a console in the
 *   page could; it prints one JSON line: the connection's last status, that the paragraph was in its copy (`sent`),
 *   and whether the stored text changed.
 *
 * It never prints a ticket or a cookie.
 */
import { SPEC_COLLAB_FIELD, type SpecDocumentKind } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { ConfigError } from '../src/config.ts'
import { connectClient, parseArgs, remoteStack, until, type Client } from './collab-harness.ts'
import { isTextCommand, TextArgumentsError, textsJob, withDatabase } from './spec-texts.ts'

const USAGE = `Usage: bun scripts/spec-document.ts seed --org <org id> --document <id> --file <path.md>
       bun scripts/spec-document.ts seed-all --org <org id> --file <path.json> [--links yes]
       bun scripts/spec-document.ts lock --org <org id> --document <id> --lock approved|none
       bun scripts/spec-document.ts carets --as <email,…> --org <slug> --project <key> --spec <slug> --doc <kind> [--count 20] [--seconds 60] [--base <url>]
       bun scripts/spec-document.ts write --as <email> --org <slug> --project <key> --spec <slug> --doc <kind> --text <line> [--base <url>]`

const KINDS = new Set(['requirements', 'design', 'tasks', 'bugfix'])
/** SPC-02 allows this many open connections per person. */
const PER_PERSON = 20

const fail = (message: string): never => {
  console.error(`spec-document.ts: ${message}\n${USAGE}`)
  process.exit(2)
}

/** Every text of the document, to put carets in. */
function texts(doc: Y.Doc): Y.XmlText[] {
  const out: Y.XmlText[] = []
  const walk = (node: Y.XmlFragment | Y.XmlElement) => {
    for (const child of node.toArray()) {
      if (child instanceof Y.XmlText) out.push(child)
      else if (child instanceof Y.XmlElement) walk(child)
    }
  }
  walk(doc.getXmlFragment(SPEC_COLLAB_FIELD))
  return out
}

function moveCaret(client: Client, step: number): void {
  const all = texts(client.provider.doc())
  if (all.length === 0) return
  const text = all[(step * 7 + client.provider.doc().clientID) % all.length]!
  const at = text.length === 0 ? 0 : (step * 13 + client.provider.doc().clientID) % (text.length + 1)
  const position = Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(text, at))
  client.provider.awareness.setLocalStateField('cursor', { anchor: position, head: position })
}

async function stackOf(args: ReturnType<typeof parseArgs>, emails: string[]) {
  const doc = args.str('doc') ?? ''
  if (!KINDS.has(doc)) fail('--doc must be requirements, design, tasks or bugfix')
  return remoteStack({ base: args.str('base') ?? 'http://localhost:5180', emails, org: args.str('org') ?? fail('--org'), project: args.str('project') ?? fail('--project'), spec: args.str('spec') ?? fail('--spec'), doc: doc as SpecDocumentKind })
}

async function carets(args: ReturnType<typeof parseArgs>): Promise<void> {
  const emails = (args.str('as') ?? fail('--as <email,…>')).split(',').map((e) => e.trim()).filter(Boolean)
  const count = Math.floor(args.num('count', 20))
  if (count > emails.length * PER_PERSON) fail(`${count} connections need ${Math.ceil(count / PER_PERSON)} people (${PER_PERSON} each)`)
  const stack = await stackOf(args, emails)
  const target = stack.documents[0]!
  const clients = Array.from({ length: count }, (_, i) => connectClient(stack, stack.people[i % stack.people.length]!, target))
  const stop = () => {
    for (const c of clients) c.provider.destroy()
    process.exit(0)
  }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
  await until(() => clients.every((c) => { const s = c.provider.status(); return s === 'synced' || s === 'read-only' }), 'every connection in the document', 30_000, 50)
  let step = 0
  const timer = setInterval(() => {
    step++
    for (const c of clients) moveCaret(c, step)
  }, 100)
  for (const c of clients) moveCaret(c, 0)
  console.log(`ready ${count}`)
  await Bun.sleep(args.num('seconds', 60) * 1000)
  clearInterval(timer)
  stop()
}

async function write(args: ReturnType<typeof parseArgs>): Promise<void> {
  const email = args.str('as') ?? fail('--as <email>')
  const text = args.str('text') ?? fail('--text <line>')
  const stack = await stackOf(args, [email])
  const target = stack.documents[0]!
  const before = await stack.markdown(target.id)
  const client = connectClient(stack, stack.people[0]!, target)
  await until(() => { const s = client.provider.status(); return s === 'synced' || s === 'read-only' || s === 'denied' }, 'the document', 30_000, 50)
  // a read connection's first state arrives after `read-only`
  await Bun.sleep(500)
  const doc = client.provider.doc()
  const fragment = doc.getXmlFragment(SPEC_COLLAB_FIELD)
  if (fragment.length === 0) throw new Error('the document arrived empty')
  doc.transact(() => {
    const p = new Y.XmlElement('paragraph')
    p.insert(0, [new Y.XmlText(text)])
    fragment.push([p])
  })
  const local = Y.encodeStateVector(doc)
  // longer than SPC-02's materialisation (2 s after the last change)
  await Bun.sleep(4000)
  const after = await stack.markdown(target.id)
  const status = client.provider.status()
  client.provider.destroy()
  // `local`: the paragraph is in this connection's copy (what it tried to send)
  console.log(JSON.stringify({ status, sent: local.length > 0 && yjsTextOf(doc).includes(text), changed: after !== before, stored: after.includes(text) }))
}

const yjsTextOf = (doc: Y.Doc) => doc.getXmlFragment(SPEC_COLLAB_FIELD).toString()

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2)
  if (isTextCommand(command)) {
    try {
      console.log(await withDatabase(textsJob(command, rest)))
      return
    } catch (e) {
      if (e instanceof TextArgumentsError || e instanceof ConfigError) fail(e.message)
      throw e
    }
  }
  let args: ReturnType<typeof parseArgs>
  try {
    args = parseArgs(rest, USAGE)
  } catch (e) {
    return fail(e instanceof Error ? e.message.split('\n')[0]! : 'bad arguments')
  }
  if (command === 'carets') return carets(args)
  if (command === 'write') return write(args)
  fail(command ? `unknown command ${command.slice(0, 40)}` : 'name a command')
}

await main().catch((e) => {
  console.error(`spec-document.ts: ${e instanceof Error ? e.message : String(e)}`)
  process.exit(1)
})
process.exit(0)
