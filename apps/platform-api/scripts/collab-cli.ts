#!/usr/bin/env bun
/**
 * A small co-editing client for the manual check of SPC-02. It signs in as `--as` through the development sign-in
 * (`GET /api/v1/auth/sign-in?loginHint=<email>`, following the redirects with its own cookies), finds the document
 * with SPC-01's by-key and by-slug lookups, asks for a ticket and connects. Each line typed is appended to the
 * document (as Markdown: `# Title` is a heading); the lines other people add, change or remove are printed as they
 * arrive. Lines typed while offline wait in memory and go out after it reconnects.
 *
 *   bun run cloud:dev
 *   bun apps/platform-api/scripts/collab-cli.ts --as editor@acme.test --org acme-dev --project NEX --spec demo --doc requirements [--base http://localhost:5180]
 *
 * Output: `* <state>` when the connection changes (`connecting`, `synced`, `offline`, `read-only`, `signed-out`, …),
 * `+ <line>` and `- <line>` for other people's changes. A read-only person's line is not added: it prints
 * `* read-only` instead. At the end of the input (Ctrl+D, or a pipe that closes) it waits until its lines are sent.
 * It never prints the ticket or the cookie.
 */
import { createInterface } from 'node:readline'
import { createCollabProvider, yjsAdapter, type CollabSocket, type CollabStatus, type SpecDocumentKind } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { parseArgs, remoteStack, until } from './collab-harness.ts'

const USAGE = `Usage: bun apps/platform-api/scripts/collab-cli.ts --as <email> [--org acme-dev] [--project NEX] [--spec demo] [--doc requirements] [--base http://localhost:5180]`

const args = parseArgs(process.argv.slice(2), USAGE)
const AS = args.str('as')
if (!AS) {
  console.error(USAGE)
  process.exit(2)
}
const BASE = args.str('base') ?? 'http://localhost:5180'
const KIND = (args.str('doc') ?? 'requirements') as SpecDocumentKind
const LOCAL = 'collab-cli'

const STATES: Record<CollabStatus, string> = {
  connecting: 'connecting',
  connected: 'connected',
  synced: 'synced',
  offline: 'offline (lines wait and go out after it reconnects)',
  'read-only': 'read-only',
  denied: 'denied (no access to this document)',
  'too-large': 'too-large (the document is over its size limit)',
  'signed-out': 'signed-out (sign in again as the same person to send the lines)',
  'offline-stale': 'offline-stale (edits waited longer than allowed)',
  unreadable: 'unreadable (the server cannot read the stored document; it cannot be opened)',
}

const linesOf = (doc: Y.Doc) => yjsAdapter.toMarkdown(doc, KIND).split('\n').filter((l) => l.trim() !== '')

/** Lines in `now` but not in `before` (+), and the other way round (-), counting repeats. */
function diff(before: readonly string[], now: readonly string[]): string[] {
  const count = new Map<string, number>()
  for (const l of before) count.set(l, (count.get(l) ?? 0) + 1)
  const added: string[] = []
  for (const l of now) {
    const n = count.get(l) ?? 0
    if (n > 0) count.set(l, n - 1)
    else added.push(`+ ${l}`)
  }
  const removed = [...count].flatMap(([l, n]) => Array.from({ length: n }, () => `- ${l}`))
  return [...removed, ...added]
}

async function main(): Promise<number> {
  const stack = await remoteStack({ base: BASE, emails: [AS as string], org: args.str('org') ?? 'acme-dev', project: args.str('project') ?? 'NEX', spec: args.str('spec') ?? 'demo', doc: KIND })
  const person = stack.people[0]!
  const target = stack.documents[0]!
  let shown: string[] | null = null
  let printTimer: ReturnType<typeof setTimeout> | null = null

  // other people's changes, a moment after they stop (a browser sends one update per keystroke)
  const showChanges = () => {
    printTimer = null
    const now = linesOf(provider.doc())
    if (shown) for (const line of diff(shown, now)) console.log(line)
    shown = now
  }
  let readBaseline: ReturnType<typeof setTimeout> | null = null
  const start = (how: 'synced' | 'read-only') => {
    if (readBaseline) clearTimeout(readBaseline)
    readBaseline = null
    shown = linesOf(provider.doc())
    const what = `${target.kind} of ${args.str('spec') ?? 'demo'}, ${shown.length} lines`
    console.log(how === 'synced' ? `* synced: ${what}; type a line and press Enter to add it` : `* read-only: ${what}; other people's changes are shown, your lines are not added`)
  }
  const onUpdate = (_update: Uint8Array, origin: unknown) => {
    // a read connection hears `read-only` before the document: what the first update brings is the start
    if (readBaseline) return start('read-only')
    // our own lines are never printed (the input loop shows what came before them first)
    if (origin === LOCAL || shown === null) return
    printTimer ??= setTimeout(showChanges, 200)
  }

  const provider = createCollabProvider({
    documentId: target.id,
    doc: new Y.Doc(),
    kind: KIND,
    getTicket: () => stack.ticket(person, target.id),
    createSocket: (url) => new WebSocket(url, { headers: { origin: stack.origin, cookie: person.cookie } } as unknown as string[]) as unknown as CollabSocket,
    onStatus: (s) => {
      if (s === 'synced' && shown === null) start('synced')
      // an empty document brings no update: start after a moment
      else if (s === 'read-only' && shown === null) readBaseline ??= setTimeout(() => start('read-only'), 1000)
      else if (s !== 'connected') console.log(`* ${STATES[s]}`)
    },
    onDocReplaced: (doc) => {
      doc.on('update', onUpdate)
      console.log('* the document was reloaded from the server (rights changed); lines not sent were kept aside')
      shown = null
    },
  })
  provider.doc().on('update', onUpdate)

  const stop = () => {
    provider.destroy()
    process.exit(0)
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)

  const input = createInterface({ input: process.stdin, terminal: false })
  input.on('line', (raw) => {
    const line = raw.replace(/\r$/, '')
    if (line.trim() === '') return
    const status = provider.status()
    if (status === 'read-only' || status === 'denied' || status === 'too-large') {
      console.log(`* ${status}: the line was not added`)
      return
    }
    // other people's changes first, so that what is shown afterwards includes this line
    if (printTimer) {
      clearTimeout(printTimer)
      showChanges()
    }
    const doc = provider.doc()
    const markdown = yjsAdapter.toMarkdown(doc, KIND)
    yjsAdapter.applyMarkdown(doc, `${markdown.replace(/\n*$/, '')}\n\n${line}\n`, KIND, LOCAL)
    if (shown !== null) shown = linesOf(doc)
  })
  await new Promise<void>((done) => input.once('close', () => done()))
  // the end of the input: send what is left
  try {
    await until(() => provider.status() === 'synced' && provider.pendingUpdates() === 0, 'the lines to be sent', 30_000)
  } catch {
    console.log(`* ${provider.pendingUpdates()} edits not sent yet (${STATES[provider.status()]})`)
    provider.destroy()
    return 1
  }
  // a moment for the last frame to leave the socket
  await Bun.sleep(300)
  provider.destroy()
  return 0
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    console.error(`collab-cli failed: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  })
