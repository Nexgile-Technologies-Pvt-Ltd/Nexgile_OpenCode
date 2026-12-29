/** A text that an agent always reads belongs to what was tested (LIB-3): whoever changes it, its place or how it is read has to run the tests again. */
import { expect, test } from 'bun:test'
import { edit } from '../../edit/index.ts'
import { bytesOfWords, type PackageFiles, readPackage } from '../../files/index.ts'
import { digestPackage } from '../../release/index.ts'
import type { AgentPackage, Json, StepPath } from '../../schema/index.ts'
import { checkReport, writeReport } from '../index.ts'
import { FILES, good, NOW, reportOf } from './made-up.ts'

const READER = 'agents/letter-reader.yaml'
const cases = good(5)

function set(files: PackageFiles, path: StepPath, value: Json): PackageFiles {
  const done = edit(files, { do: 'setField', file: READER, path, value })
  if (!done.ok) throw new Error(done.problem.message)
  return done.files
}
const skill = (name: string, body: string): [string, Uint8Array] => [`skills/${name}/SKILL.md`, bytesOfWords(`---\nname: ${name}\ndescription: Made up for a test\n---\n\n${body}\n`)]
async function whole(files: PackageFiles): Promise<{ package: AgentPackage; digest: string }> {
  const [read, digest] = [readPackage(files), await digestPackage(files)]
  if (!read.ok || !digest.ok) throw new Error('The package is broken')
  return { package: read.package.model, digest: digest.digest }
}

test('a word, the order, or only when it needs it: each one asks for new tests', async () => {
  const files = set(set(new Map([...FILES, skill('tone', 'Write short sentences.'), skill('rules', 'Never promise a date.')]), ['skills'], []), ['always_read'], ['tone', 'rules'])
  const tested = await whole(files)
  const report = writeReport({ ...(await reportOf({ cases })), package: { ...(await reportOf({ cases })).package, digest: tested.digest } })
  // the made-up report knows its own cases, so only what it says of the files counts here
  const codes = async (now: PackageFiles) => {
    const answer = await checkReport({ report, ...(await whole(now)), models: { main: 'made-up-large-2' }, now: NOW, locked: [] })
    return answer.ok ? [] : answer.reasons.map(({ code }) => code).filter((code) => code === 'another_package')
  }
  expect(await codes(files)).toEqual([])
  expect(await codes(new Map([...files, skill('tone', 'Write very short sentences.')]))).toEqual(['another_package'])
  expect(await codes(set(files, ['always_read'], ['rules', 'tone']))).toEqual(['another_package'])
  expect(await codes(set(files, ['always_read'], ['tone']))).toEqual(['another_package'])
  expect(await codes(set(set(files, ['always_read'], ['tone']), ['skills'], ['rules']))).toEqual(['another_package'])
})
