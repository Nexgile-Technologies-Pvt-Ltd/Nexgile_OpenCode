/**
 * A person's own computer that lets the cloud use folders (CLI-7), as a program of its own that a test tells what to do and can kill: the desktop app's `LocalFolders`
 * without its windows. `bun folders-program.ts <address> <home>`, with the sign-in in `COMPUTER_TOKEN`. One JSON object on each line of its input says what the person
 * there does; each line that it prints is what the app shows from then on.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { LocalFoldersState, ShareFoldersRequest } from '@nexgile/shared/local-folders'
import { LocalFolders } from '../bridge'

type Says = { do: 'share'; request: ShareFoldersRequest } | { do: 'answers'; says: 'yes' | 'no' | 'nothing' } | { do: 'stop' } | { do: 'sleeps' } | { do: 'wakes' }

const [address, home] = process.argv.slice(2) as [string, string]
const secretFile = join(home, 'app', 'secret')
let answers: 'yes' | 'no' | 'nothing' = 'nothing'
const tell = (line: Record<string, unknown>) => { process.stdout.write(`${JSON.stringify(line)}\n`) }
const answer = ({ questions }: LocalFoldersState) => {
  const says = answers
  if (says !== 'nothing') for (const { id } of questions) queueMicrotask(() => local.answer(id, says))
}

const local = new LocalFolders({
  dir: join(home, 'app'), home, clientName: 'desktop-test', places: () => [], isManagedOff: () => false, ruleOf: () => null,
  account: { address: () => address, token: async () => process.env.COMPUTER_TOKEN!, organisations: async () => [] },
  secret: { get: async () => (existsSync(secretFile) ? readFileSync(secretFile, 'utf8') : null), set: async (secret) => writeFileSync(secretFile, secret, { mode: 0o600 }), delete: async () => rmSync(secretFile, { force: true }) },
  changed: (state) => {
    tell({ state })
    answer(state)
  },
  log: { info: () => {}, warn: (message: string) => console.error(message) },
})

async function does(what: Says): Promise<unknown> {
  switch (what.do) {
    case 'share': return local.share(what.request)
    case 'answers':
      answers = what.says
      answer(local.state())
      return true
    case 'stop': return local.stop()
    case 'sleeps': return local.sleeps()
    case 'wakes': return local.wakes()
  }
}

await local.start()
tell({ state: local.state() })
createInterface({ input: process.stdin })
  .on('line', (line) => { void does(JSON.parse(line) as Says).then((did) => tell({ did: did ?? true }), (error: unknown) => tell({ failed: String(error) })) })
  .on('close', () => { void local.close().finally(() => process.exit(0)) })
