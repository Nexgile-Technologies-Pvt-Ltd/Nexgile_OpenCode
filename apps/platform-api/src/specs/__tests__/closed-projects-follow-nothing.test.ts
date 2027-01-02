/**
 * #2546: a project that is archived, or whose system was switched off, stays as it was: no push to its repositories changes it. Every follower of pushes finds its projects by itself, so each of
 * them has to leave such a project out, and the next one could forget it. This test knows each follower in the code of projects, and where it leaves them out. A new one fails here until it says so.
 */
import { expect, test } from 'bun:test'
import { join } from 'node:path'

const SRC = join(import.meta.dir, '../..')
/** Each follower of pushes, and the file that chooses the projects. */
const FOLLOWERS: Record<string, string> = {
  'automations/offers/chances.ts': 'automations/offers/chances.ts',
  'automations/triggers/code-push.ts': 'automations/triggers/store.ts',
  'drift/differences/follow-code.ts': 'drift/differences/follow-code.ts',
  'specs/code-imports/routes.ts': 'specs/code-imports/comparison.ts',
  'specs/code-sorts/pushes.ts': 'specs/code-sorts/store.ts',
  'specs/design-docs/push-rechecks.ts': 'specs/design-docs/push-rechecks.ts',
  'specs/impact/pushes.ts': 'specs/impact/pushes.ts',
  'specs/new-code/pushes.ts': 'specs/new-code/pushes.ts',
  'specs/open-points/oddity-follow.ts': 'specs/open-points/oddity-follow.ts',
  'specs/recovery/pushes.ts': 'specs/recovery/store.ts',
  'specs/release-fixes/pushes.ts': 'specs/release-fixes/pushes.ts',
  'specs/repo-sync/pushes.ts': 'specs/repo-sync/pushes.ts',
  'specs/rule-evidence/pushes.ts': 'specs/rule-evidence/pushes.ts',
}
const LEAVES_OUT = /not \$\{(?:readOnlyRow|ofClosedProject)\(/

test('every follower of pushes in the code of projects leaves out the projects that cannot be changed', async () => {
  const found: string[] = []
  for (const part of ['specs', 'drift', 'automations', 'feedback', 'incidents']) {
    for await (const path of new Bun.Glob('**/*.ts').scan({ cwd: join(SRC, part) })) {
      if (path.includes('__tests__')) continue
      if (/\.subscribe\([^)]*events: \[?(?:\.\.\.)?PUSH_EVENTS/.test(await Bun.file(join(SRC, part, path)).text())) found.push(`${part}/${path}`)
    }
  }
  expect(found.sort()).toEqual(Object.keys(FOLLOWERS).sort())
  for (const [follower, where] of Object.entries(FOLLOWERS)) expect([follower, LEAVES_OUT.test(await Bun.file(join(SRC, where)).text())]).toEqual([follower, true])
})
