/** The library as a worker: in Bun from its source, and in Node.js as one file, which is how a container has it. */
import { join } from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { afterAll } from 'bun:test'
import { started, workerTests } from './worker-tests.ts'

const probe = join(import.meta.dir, 'probe.ts')
workerTests('TypeScript in Bun', (env) => started([process.execPath, probe], env))

const folder = mkdtempSync(join(tmpdir(), 'worker-build-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))
const built = await Bun.build({ entrypoints: [probe], outdir: folder, naming: 'probe.mjs', target: 'node', format: 'esm' })
if (!built.success) throw new AggregateError(built.logs, 'The worker could not be built')
workerTests('TypeScript in Node.js', (env) => started(['node', join(folder, 'probe.mjs')], env))
