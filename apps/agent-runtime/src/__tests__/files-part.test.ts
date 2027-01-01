/** Whether a file must be read before it goes to a system, and whether a model may see its pictures: that depends on the rules of the run, which its package can make stricter (SAF-1). */
import { expect, test } from 'bun:test'
import { type ContentPolicy, DEFAULT_CONTENT_POLICY, NOTHING_ASKED, parseContentPolicy, policyOfPackage, withPackage } from '@nexgile/agent-runtime/content-checks'
import type { ContentOf } from '@nexgile/agent-runtime/contracts'
import { createFiles } from '../files-part.ts'
import { parseSettings } from '../settings.ts'
import { ENV, SOUND } from './sound-settings.ts'

/** The run `strict` is of a package that says no to addresses, the others are not. */
const files = (area: ContentPolicy, isAskedOutside = false) => createFiles({
  settings: parseSettings(SOUND.replace(/^( {4})timeZone: /m, '$1files: { pictures: { toModels: checked } }\n$1timeZone: '), { folder: '/tmp', env: ENV }),
  store: {}, record: {}, clock: { now: Date.now }, log: { warn() {} }, links: { systems: {} },
  policyOf: async (_areaId: string, { about, release }: Partial<Pick<ContentOf, 'about' | 'release'>>) =>
    about?.run === 'strict' || release === 'strict' ? withPackage(area, policyOfPackage({ data: [{ kinds: ['email'], places: ['to_model', 'to_system'], then: 'refuse' }] })) : area,
  companyLooks: () => isAskedOutside,
} as unknown as Parameters<typeof createFiles>[0]).files

test('a file is read before it goes to a system when the package, the area or a server of the company holds something back or hides something there', async () => {
  const asked = (one: ReturnType<typeof files>) => Promise.all(['strict', 'other'].map((runId) => one.rulesForSystems({ areaId: 'finance', caseId: 'case-1', runId })))
  // what is only hidden in a text cannot be hidden in a file, so somebody looks there too
  expect(await asked(files(DEFAULT_CONTENT_POLICY))).toEqual(['holds_back', 'hides'])
  expect(await asked(files(parseContentPolicy({ places: { to_system: { iban: 'ask' } } })))).toEqual(['holds_back', 'holds_back'])
  expect(await asked(files(NOTHING_ASKED))).toEqual(['holds_back', 'nothing'])
  expect(await asked(files(parseContentPolicy({ own: [{ name: 'Projects', words: ['Falcon'], then: 'hide' }] }, NOTHING_ASKED)))).toEqual(['holds_back', 'hides'])
  expect(await asked(files(NOTHING_ASKED, true))).toEqual(['holds_back', 'holds_back'])
})

test('a model sees the pictures that nobody has read only when neither the package nor the area keeps anything from it', async () => {
  const open = parseContentPolicy({ places: { to_model: { ...DEFAULT_CONTENT_POLICY.places.to_model, ...Object.fromEntries(Object.keys(DEFAULT_CONTENT_POLICY.places.to_model).map((kind) => [kind, 'let_through'])) } } })
  const shown = async (area: ContentPolicy, of: Partial<ContentOf>) => (await files(area).shownToModels({ areaId: 'finance', caseId: 'case-1', ...of } as ContentOf)).unread
  expect(await Promise.all([{}, { about: { run: 'other' } }, { about: { run: 'strict' } }, { release: 'strict' }].map((of) => shown(open, of)))).toEqual([true, true, false, false])
  expect(await shown(DEFAULT_CONTENT_POLICY, {})).toBe(false)
})
