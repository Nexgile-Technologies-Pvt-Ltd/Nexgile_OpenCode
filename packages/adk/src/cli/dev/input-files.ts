/** The files with which a run of `dev` begins (FIL-1): those of a recording, and what a test gives in its input. */
import { filesOfTest } from '@nexgile/agent-spec/places'
import { type AgentPackage, type PackageTest, pathText } from '@nexgile/agent-spec/schema'
import { wrongUse } from '../exit.ts'
import type { Person } from './people.ts'

export interface NewFile {
  name: string
  type?: string
  bytes: Uint8Array
}

/** Hands a file in, as the page of a start does. Gives its number, which the input names. What is wrong with it, the start says. */
export async function giveFile(person: Person, { name, type, bytes }: NewFile): Promise<string> {
  const { id } = await person.call<{ id: string }>('/api/v1/areas/:area/files', { method: 'POST', query: { name, type, size: String(bytes.byteLength) }, body: bytes, contentType: 'application/octet-stream' })
  return id
}

/** The input of a test, with the numbers of its files. `file` holds nothing but its name and its text, and that text is what is handed in. */
export async function withFilesOfTest(person: Person, pkg: AgentPackage, test: PackageTest, takesFiles: boolean): Promise<PackageTest['input']> {
  const given = filesOfTest(test, pkg).flatMap(({ path, file }) => (path[0] === 'input' && isMadeUp(file) ? [{ path, file }] : []))
  if (given.length === 0) return test.input
  const [first] = given
  if (!takesFiles) throw wrongUse(`The test ${test.id} gives a file in its input, at ${pathText(first!.path)}. Write "features: [files]" into your settings, .nexgile-dev.yaml, and a run can begin with one.`)
  const nameless = given.find(({ file }) => file.text === undefined)
  if (nameless) throw wrongUse(`The test ${test.id} gives only the name of ${nameless.file.name}, at ${pathText(nameless.path)}, so there is nothing to hand in. Begin the run in the Console, with a file of yours.`)
  const input = structuredClone(test.input)
  for (const { path, file } of given) put(input, path.slice(1), await giveFile(person, { name: file.name, bytes: new TextEncoder().encode(file.text) }))
  return input
}

const isMadeUp = (file: unknown): file is { name: string; text?: string } => typeof file === 'object' && file !== null

function put(input: unknown, path: ReadonlyArray<string | number>, id: string): void {
  let at = input as Record<string | number, unknown>
  for (const part of path.slice(0, -1)) at = at[part] as typeof at
  at[path.at(-1)!] = id
}
