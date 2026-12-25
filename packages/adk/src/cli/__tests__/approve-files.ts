import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { entryDigest, keyOf } from '@nexgile/agent-ontology/entry'
import { EMPTY_DISK, joinFiles, pathOf } from '../../map/index.ts'
import { readFolder } from '../folder.ts'

/** Writes into the files of a package that a person has approved these entries, for a test that needs approved ones. */
export async function approveFiles(folder: string, fits: (key: string) => boolean): Promise<void> {
  const { files } = readFolder(folder, { cwd: folder, env: {}, ask: null, windows: false, listen: null, untilStopped: () => new AbortController().signal })
  const joined = await joinFiles(files, EMPTY_DISK, '2026-12-25T00:00:00Z')
  if (!joined.ok) throw new Error(JSON.stringify(joined.problems))
  for (const entry of joined.disk.map.entries) {
    if (!fits(keyOf(entry))) continue
    const path = join(folder, pathOf(entry.kind, entry.content.id))
    const approved = { by: 'person:mia@acme.test', at: '2026-12-25T00:00:00Z', digest: await entryDigest(entry), tested: false }
    writeFileSync(path, readFileSync(path, 'utf8').replace(/^state: draft$/m, `state: approved\napproved: ${JSON.stringify(approved)}`))
  }
}
