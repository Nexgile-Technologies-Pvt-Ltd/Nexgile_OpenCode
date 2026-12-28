/** The example "letters", whose workflows keep values from one run for the next one (docs/agents/kept-values.md), as the active release of an area. */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fillKept, type GivenKept } from '@nexgile/agent-runtime/kept-values'
import type { TestReleaseOptions } from '@nexgile/agent-runtime/releases/testing'
import type { Program } from '../program.ts'
import { installedRelease } from './installed-release.ts'

const LETTERS = resolve(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/letters')
export const lettersFiles = (): Map<string, Uint8Array> => new Map([...new Bun.Glob('**/*').scanSync(LETTERS)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(LETTERS, file)))]))

export async function activeLetters(program: Program, { area = 'finance', change }: { area?: string; change?: TestReleaseOptions['change'] } = {}): Promise<string> {
  const releaseId = await installedRelease(program, { files: lettersFiles(), ...(change && { change }) }, area)
  const result = await program.runtime.releases.activate({ areaId: area, releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (result.kind === 'refused') throw new Error(result.message)
  return releaseId
}

const VALUES = {
  'last-letter': { workflow: 'letters-of-a-day', isLong: false },
  seen: { workflow: 'letters-of-a-day', isLong: true },
  customers: { workflow: 'one-letter', isLong: false },
  'letters-of-customer': { workflow: 'one-letter', isLong: false },
}

/** What runs before would have left, under its name. Of a long list, what stands in it. */
export async function keep({ runtime: { store, clock, content, settings } }: Program, name: keyof typeof VALUES, value: GivenKept['value'], { key = null, area = 'finance' }: { key?: string | null; area?: string } = {}): Promise<void> {
  const { workflow, isLong } = VALUES[name]
  const given = { package: 'letters', workflow, name, key, value: isLong ? null : value, entries: isLong ? (value as string[]) : [], keepMs: 86_400_000 }
  await fillKept({ store, clock, content, keys: settings.encryptionKeys }, area, [given])
}
