/**
 * DOR-4: Cowork answers in Slack and Microsoft Teams with this folder, in a server that has only a part of the Runtime. What the folder may import stands in
 * `SELF_CONTAINED` (scripts/ci/agent-packages-scope.ts); here, that the server has all of it.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SELF_CONTAINED } from '../ci/agent-packages-scope.ts'

const ROOT = join(import.meta.dir, '../..')
const FOLDER = 'packages/agent-runtime/src/chat'
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8')

describe('the chat programs without the rest of the Runtime', () => {
  test('are in the image of the server, at their place', () => {
    const image = read('infra/Dockerfile.api')
    expect(image).toMatch(new RegExp(`^COPY ${FOLDER} ${FOLDER}$`, 'm'))
    expect(image).toContain('ln -s ../../packages/agent-runtime node_modules/@nexgile/agent-runtime')
  })

  test('need no package that the server does not have', () => {
    const { dependencies } = JSON.parse(read('apps/platform-api/package.json')) as { dependencies: Record<string, string> }
    const may = SELF_CONTAINED.find(({ path }) => path === FOLDER)!.may.filter((name) => !name.startsWith('node:'))
    expect(may.length).toBeGreaterThan(2)
    // a single file of another package comes with the package that it is in
    const packageOf = (name: string): string => /^packages\/[^/]+(?=\/)/.exec(name)?.[0].replace('packages/', '@nexgile/') ?? name
    expect(may.filter((name) => !(packageOf(name) in dependencies))).toEqual([])
  })
})
