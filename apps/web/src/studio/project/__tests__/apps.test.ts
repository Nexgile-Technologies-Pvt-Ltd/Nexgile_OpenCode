import { expect, test } from 'bun:test'
import type { AppCatalogue } from '@nexgile/agent-spec/apps'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { appsOf } from '../apps'

const bytes = (text: string) => new TextEncoder().encode(text)
const connections = (...apps: string[]) => bytes(`connections:\n${apps.map((app, index) => `  place-${index}:\n    title: Place ${index}\n    kind: app\n    app: ${app}\n    access: person\n`).join('')}`)

/** What was asked of the catalogue. */
async function asked(files: PackageFiles): Promise<string[]> {
  let names: string[] = []
  await appsOf(files, async (wanted) => {
    names = [...wanted]
    return {} as AppCatalogue
  })
  return names
}

/** Reading a workflow of 5,000 lines at each change held the letters back while somebody wrote in it (#1865). */
class OnlyConnections extends Map<string, Uint8Array> {
  override get(path: string): Uint8Array | undefined {
    if (path !== 'connections.yaml') throw new Error(`${path} was read`)
    return super.get(path)
  }
  override [Symbol.iterator](): never { throw new Error('all files were read') }
  override entries(): never { throw new Error('all files were read') }
  override values(): never { throw new Error('all files were read') }
  override forEach(): never { throw new Error('all files were read') }
}

test('the systems come from the file of the connections, and no other file is read for them', async () => {
  const files = new OnlyConnections().set('workflows/long.yaml', bytes('steps: []')).set('connections.yaml', connections('slack', 'jira', 'slack'))
  expect(await asked(files)).toEqual(['jira', 'slack'])
})

test('a mistake in another file, or no head of the package, takes no system away', async () => {
  const files = new Map([['agent-package.yaml', bytes('title: [')], ['workflows/refund.yaml', bytes('steps: 3')], ['connections.yaml', connections('slack')]])
  expect(await asked(files)).toEqual(['slack'])
})

test('without connections, or while their file cannot be read, nothing is asked of the catalogue', async () => {
  expect(await asked(new Map())).toEqual([])
  expect(await asked(new Map([['connections.yaml', bytes('connections: [')]]))).toEqual([])
  expect(await asked(new Map([['connections.yaml', connections()]]))).toEqual([])
})
