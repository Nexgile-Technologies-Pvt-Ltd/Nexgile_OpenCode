/** Every kind of setting is read by a token, of a person and of the organisation (CLI-10), against PostgreSQL. */
import { expect, test } from 'bun:test'
import { SETTINGS_KIND_NAMES } from '@nexgile/platform-client'
import { ctx, EVERYTHING, every, openSettingsWorld, token } from './settings-world.ts'

openSettingsWorld()

test('every kind can be read by a token of an owner, and by one of the organisation', async () => {
  const [mine, ours] = [await token(ctx.members.A.owner, EVERYTHING), await token(ctx.members.A.owner, EVERYTHING, { role: 'admin' })]
  const problems: string[] = []
  for (const who of [mine, ours]) {
    for (const kind of SETTINGS_KIND_NAMES) {
      try {
        await every(who, kind)
      } catch (err) {
        problems.push(`${who === mine ? 'person' : 'service'} ${kind}: ${(err as Error).message.slice(0, 400)}`)
      }
    }
  }
  // a token of the organisation is an admin at most, and with whose rights people of the domain come in is an owner's
  expect(problems).toEqual([expect.stringContaining('"right":"org.sso.manage"')])
}, 120_000)
