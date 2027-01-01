/**
 * PRQ-3 (#2317): the same line in the words of GitLab, Azure DevOps, Bitbucket Cloud and Bitbucket Data Center, and none when the difference does not have it.
 * That the hosts read these places as the same lines is tried on 100 made-up changes for each in ../../__tests__/review-hosts.integration.ts. Pure.
 */
import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import type { Place } from '../../diff.ts'
import { threadContextOf } from '../azure-devops.ts'
import { inlineOf } from '../bitbucket-cloud.ts'
import { anchorOf } from '../bitbucket-server.ts'
import { spanOf } from '../connected.ts'
import { numbersOf, positionOf } from '../gitlab.ts'

const [BEFORE, NOW] = ['src/old name.ts', 'src/Größe.ts']
/** Line 2 was changed, 4 is new, the old 5 is gone; the second part begins at 20. */
const PATCH = ['@@ -1,5 +1,5 @@', ' one', '-two', '+zwei', ' three', '+new', ' four', '-five', '@@ -20,2 +20,2 @@ function x() {', ' twenty', '-last', '\\ No newline at end of file', '+letzte\r', '\\ No newline at end of file'].join('\n')
const at = (side: Place['side'], line: number, startLine: number | null = null): Place => ({ side, line, startLine })
const code = createHash('sha1').update(NOW).digest('hex')

const gitlab = (place: Place | null) => positionOf({ base_sha: 'b', start_sha: 's', head_sha: 'h', files: new Map([[NOW, { old_path: BEFORE, new_path: NOW, lines: numbersOf(PATCH) }]]) }, { path: NOW, place })
const azure = (place: Place | null) => threadContextOf({ change: { path: NOW } as never, patch: PATCH }, place)
const cloud = (place: Place | null) => inlineOf(PATCH, { path: NOW, place })
const server = (place: Place | null) => anchorOf({ path: NOW, previousPath: BEFORE, patch: PATCH }, place)

test('a line that came, one that went, and one that stayed', () => {
  const git = { position_type: 'text', base_sha: 'b', start_sha: 's', head_sha: 'h', old_path: BEFORE, new_path: NOW }
  const there = { diffType: 'EFFECTIVE', path: NOW, srcPath: BEFORE }
  expect(gitlab(at('new', 4))).toEqual({ ...git, new_line: 4 })
  expect(azure(at('new', 4))).toEqual({ filePath: `/${NOW}`, rightFileStart: { line: 4, offset: 1 }, rightFileEnd: { line: 4, offset: 4 } })
  expect(cloud(at('new', 4))).toEqual({ path: NOW, to: 4 })
  expect(server(at('new', 4))).toEqual({ ...there, line: 4, lineType: 'ADDED', fileType: 'TO' })

  expect(gitlab(at('old', 5))).toEqual({ ...git, old_line: 5 })
  expect(azure(at('old', 5))).toEqual({ filePath: `/${NOW}`, leftFileStart: { line: 5, offset: 1 }, leftFileEnd: { line: 5, offset: 5 } })
  expect(cloud(at('old', 5))).toEqual({ path: NOW, from: 5 })
  expect(server(at('old', 5))).toEqual({ ...there, line: 5, lineType: 'REMOVED', fileType: 'FROM' })

  // GitLab wants both numbers of a line that stayed, else it is at another place
  expect(gitlab(at('new', 5))).toEqual({ ...git, new_line: 5, old_line: 4 })
  expect(server(at('new', 5))).toEqual({ ...there, line: 5, lineType: 'CONTEXT', fileType: 'TO' })
  // the return of a Windows line ending is no letter of it
  expect(azure(at('new', 21))).toMatchObject({ rightFileEnd: { line: 21, offset: 'letzte'.length + 1 } })
})

test('several lines', () => {
  expect(gitlab(at('new', 4, 2))).toMatchObject({ new_line: 4, line_range: { start: { line_code: `${code}_3_2`, type: 'new', new_line: 2 }, end: { line_code: `${code}_4_4`, type: 'new', new_line: 4 } } })
  expect(gitlab(at('new', 4, 3))).toMatchObject({ line_range: { start: { line_code: `${code}_3_3`, new_line: 3, old_line: 3 } } })
  expect(azure(at('new', 4, 2))).toEqual({ filePath: `/${NOW}`, rightFileStart: { line: 2, offset: 1 }, rightFileEnd: { line: 4, offset: 4 } })
  expect(cloud(at('new', 4, 2))).toEqual({ path: NOW, to: 4, start_to: 2 })
  expect(cloud(at('old', 5, 4))).toEqual({ path: NOW, from: 5, start_from: 4 })
  // Data Center marks one line
  expect(server(at('new', 4, 2))).toMatchObject({ line: 4 })
})

test('a file as a whole, also one that was renamed', () => {
  expect(gitlab(null)).toMatchObject({ position_type: 'file', old_path: BEFORE, new_path: NOW })
  expect(azure(null)).toEqual({ filePath: `/${NOW}` })
  expect(cloud(null)).toEqual({ path: NOW })
  expect(server(null)).toEqual({ diffType: 'EFFECTIVE', path: NOW, srcPath: BEFORE })
  expect(anchorOf({ path: NOW, previousPath: null, patch: PATCH }, null)).toEqual({ diffType: 'EFFECTIVE', path: NOW })
})

describe('a line that the difference does not have', () => {
  test.each([
    ['after the end', at('new', 99)],
    ['between its parts', at('new', 12)],
    ['of zero', at('new', 0)],
    ['of the other side', at('old', 6)],
    ['that begins in the part before', at('new', 20, 4)],
  ])('%s gets no place', (_, place) => {
    expect([azure(place), cloud(place), server(place), spanOf(PATCH, place)]).toEqual([null, null, null, null])
    // GitLab takes a comment over two parts, and no finding has such a place (`placeOf` in diff.ts)
    if (place.startLine === null) expect(gitlab(place)).toBeNull()
  })
  test('nor has a file without a difference any but the whole file', () => {
    const [none, path] = [null, NOW]
    expect([threadContextOf({ change: { path } as never, patch: none }, at('new', 1)), inlineOf(none, { path, place: at('new', 1) }), anchorOf({ path, previousPath: null, patch: none }, at('new', 1))]).toEqual([null, null, null])
    expect(positionOf({ base_sha: 'b', start_sha: 's', head_sha: 'h', files: new Map() }, { path, place: at('new', 1) })).toBeNull()
  })
})
