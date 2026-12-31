/**
 * KNW-3 (#1942): which code sees the private areas of everybody (`privateAreas: 'platform'` and `openPrivateAreas(…)`), and which code
 * lets a model read the area of the person it answers (`withPrivateArea(…)`), packages/db/src/db.ts and reader.ts. The database shows an
 * area to its person alone (the policy `private_area`, docs/adr/0036-private-areas.md); these words take that away, so each file that uses one is
 * here, with what of an area leaves it: nothing but a number, or something that only its person gets. A new row needs a second pair of eyes,
 * and a line in the test that asks as an owner of the organisation (apps/platform-api/src/specs/private-areas/__tests__/).
 *
 * Jobs that see every knowledge file (`files: 'platform'`) see those of private areas too: they are in `knowledge-file-readers.test.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..', '..')
const API = 'apps/platform-api/src'
const EVERYBODYS = /\bprivateAreas:\s*'platform'|\bopenPrivateAreas\(/
const FOR_A_MODEL = /\bwithPrivateArea\(/

const SEES_EVERY_AREA: Record<string, string> = {
  // co-editing: a room holds a page for everybody who has it open, and each of them was let in by their ticket
  'specs/collab/materialize.ts': 'what follows a change of a page (its links, marks, the job that indexes a note), kept with the page',
  'specs/collab/persistence.ts': 'loads a page into its room, and asks which open pages changed in another process',
  'specs/collab/rights.ts': 'asks for each open connection whether its person may still read and write the page: in an area that is its person',
  'specs/collab/room.ts': 'stores what was typed, the text of the page and its versions',
  'specs/collab/service.ts': 'stores a change that the server makes; who asked for it was let through to the page before',
  'specs/collab/socket.ts': 'uses up the ticket of a connection, which only somebody who reads the page got',
  // requests: a number, or the state of a row that is not shown
  'specs/org-knowledge-project.ts': 'gives the key of an area to a project of people that asks for it; the area gets another, and nothing is answered',
  'knowledge/files.ts': 'the space in use, for the limits',
  'knowledge/object-class.ts': 'the class of an object whose upload ends; nothing of it is answered',
  'knowledge/labels/store.ts': 'takes a deleted label from every file that has it; how many of them are private is not said',
  'knowledge/meetings/store.ts': 'the meetings of people (KNW-6): whether a file came by somebody else too, whose sign-in can still read a meeting of the project, and the names of a deleted one, which are taken away; nobody is told whose meetings they are',
  'knowledge/readers/objects.ts': 'finds the stored files of private areas, to leave them out of what is exported for others',
  'specs/one-page/join.ts': 'a feature takes over what belongs to its second page, also what somebody keeps in an area of their own and that names it (DPH-7): it names the feature then, and nothing of it is answered',
  'specs/suggestions.ts': 'a finding in a private page whose change for a page of the project was decided there: it is settled, rejected or open again, and its person alone reads that',
  // what becomes of an area without its person
  'knowledge/tree/deleting.ts': 'job: deletes for good what was deleted together 30 days ago, also in an area (KNW-2)',
  'specs/jobs.ts': 'deletes for good what was deleted 30 days ago, also in an area, and the areas of a project with it',
  'specs/private-areas/hand-over.ts': 'gives the area of somebody who left to a colleague, by support (`private-area hand-over`)',
  'specs/private-areas/leaving.ts': 'notes since when its person has had no role on the project, and deletes the area 30 days later',
  'knowledge/recordings/store.ts': 'how many recordings of the organisation wait, for the limit: the same number for everyone',
}

const LETS_A_MODEL_READ_IT: Record<string, string> = {
  'mcp/tools/define.ts': 'a tool that is called for a person who alone reads the answer: a chat of theirs, or a program they connected (`answersItsPersonAlone`)',
  'specs/agent-chat/summary.ts': 'how much of their own chat the agent gets with a person\'s next question: two percentages and the id of a message, for that person alone',
  'specs/agent-chat/turns.ts': 'what a person gives to their own question to the agent; an answer of an automation is shut out',
  'specs/several-answers/sources.ts': 'what a person points at with their own question to several models; what else is found for it leaves their area out',
}

const uses = (pattern: RegExp): string[] =>
  [...new Bun.Glob('**/*.ts').scanSync({ cwd: resolve(ROOT, API) })]
    .map((path) => path.replaceAll('\\', '/'))
    .filter((path) => !path.includes('__tests__/') && pattern.test(readFileSync(resolve(ROOT, API, path), 'utf8')))
    .sort()

describe('code that sees private areas which are not its reader\'s', () => {
  test('is listed here with its reason, and each row is still in use', () => {
    expect(uses(EVERYBODYS)).toEqual(Object.keys(SEES_EVERY_AREA).sort())
    expect(uses(FOR_A_MODEL)).toEqual(Object.keys(LETS_A_MODEL_READ_IT).sort())
  })

  test('is only in platform-api', () => {
    const elsewhere = ['packages/*/src/**/*.ts', 'apps/web/src/**/*.ts', 'scripts/*.ts', 'infra/**/*.ts']
      .flatMap((pattern) => [...new Bun.Glob(pattern).scanSync({ cwd: ROOT })])
      .map((path) => path.replaceAll('\\', '/'))
      // where the words are defined
      .filter((path) => !path.startsWith('packages/db/src/'))
      .filter((path) => !/(?:^|\/)(?:__tests__|node_modules)\//.test(path) && [EVERYBODYS, FOR_A_MODEL].some((pattern) => pattern.test(readFileSync(resolve(ROOT, path), 'utf8'))))
    expect(elsewhere).toEqual([])
  })

  test('each way to say it is found, and shutting an area is not one', () => {
    for (const text of ["{ name: 'x', privateAreas: 'platform' }", 'tx.openPrivateAreas(() => 1)', "asPlatform(fn, { privateAreas: 'platform' })"]) expect([text, EVERYBODYS.test(text)]).toEqual([text, true])
    for (const text of ["privateAreas: 'nobody'", 'withoutPrivateArea(fn)', "files: 'platform'"]) expect([text, EVERYBODYS.test(text) || FOR_A_MODEL.test(text)]).toEqual([text, false])
    expect(FOR_A_MODEL.test('withPrivateArea(() => answer())')).toBe(true)
  })
})
