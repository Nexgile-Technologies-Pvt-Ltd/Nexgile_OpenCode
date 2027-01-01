/** What a person does with files for an assessor while an answer gets lost or somebody else does the same (GRD-3, END-5). */
import { createHash } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { PlatformApiError } from '@nexgile/platform-client'
import { IDS } from '../../../shell/__tests__/fake-fetch'
import { isTicked, sendsFiles } from '../papers/ticks'

const POINT = 'irap:Papers.1'
const plan = () => new File(['the plan'], 'Plan.pdf')
const lost = () => new PlatformApiError({ status: 0, code: 'network', message: 'No answer' } as never)

/** A service that keeps every file it is sent. `does`: what becomes of each request in turn. */
function service(...does: Array<'ok' | 'lost' | 'away' | 'refused'>) {
  const files: Array<{ name: string; digest: string; points: string[] }> = []
  const calls: string[] = []
  const call = async (id: string, input: { query?: { name: string; point: string } }, options?: { rawBody: { bytes: Uint8Array } }) => {
    const what = does.shift() ?? 'ok'
    calls.push(`${id.split('.').at(-1)} ${what}`)
    if (what === 'away') throw lost()
    if (what === 'refused') throw new PlatformApiError({ status: 422, code: 'validation_failed', message: 'Too many files' } as never)
    if (id === 'studio.rulePapers.addFile') files.push({ name: input.query!.name, digest: createHash('sha256').update(options!.rawBody.bytes).digest('hex'), points: [input.query!.point] })
    if (what === 'lost') throw lost()
    return { files }
  }
  return { files, calls, send: sendsFiles({ client: { call } as never, orgId: IDS.acme, set: 'irap' }, POINT) }
}

describe('a file is sent once', () => {
  test('when its answer gets lost, the page looks whether it has arrived', async () => {
    const { files, calls, send } = service('lost')
    await send(plan(), 'Plan.pdf')
    expect([files.length, calls]).toEqual([1, ['addFile lost', 'page ok']])
  })

  test('when nobody answers the look either, the next press looks again before it sends the file', async () => {
    const { files, calls, send } = service('lost', 'away')
    const file = plan()
    await expect(send(file, 'Plan.pdf')).rejects.toMatchObject({ code: 'network' })
    await Bun.sleep(5)
    await send(file, 'Plan.pdf')
    expect([files.length, calls]).toEqual([1, ['addFile lost', 'page away', 'page ok']])
  })

  test('a file that never arrived is sent again', async () => {
    const { files, calls, send } = service('away')
    const file = plan()
    await expect(send(file, 'Plan.pdf')).rejects.toMatchObject({ code: 'network' })
    await Bun.sleep(5)
    await send(file, 'Plan.pdf')
    expect([files.length, calls]).toEqual([1, ['addFile away', 'page ok', 'page ok', 'addFile ok']])
  })

  test('the same words under another name, at another point, or other words under the same name are another file', async () => {
    for (const other of [{ name: 'Old.pdf' }, { points: ['irap:Papers.2'] }, { digest: 'ab'.repeat(32) }]) {
      const { files, send } = service('away')
      files.push({ name: 'Plan.pdf', digest: createHash('sha256').update('the plan').digest('hex'), points: [POINT], ...other })
      await expect(send(plan(), 'Plan.pdf')).rejects.toMatchObject({ code: 'network' })
      await Bun.sleep(5)
    }
  })

  test('what the service refuses is said at once, and not looked for', async () => {
    const { calls, send } = service('refused')
    await expect(send(plan(), 'Plan.pdf')).rejects.toMatchObject({ code: 'validation_failed' })
    await Bun.sleep(5)
    expect(calls).toEqual(['addFile refused'])
  })
})

test('a tick is what the person did: a file that came meanwhile, and one that somebody else took away, stay as they are', () => {
  const ticks = new Map([['mine', true], ['not-this', false]])
  expect([isTicked(ticks, 'mine', false), isTicked(ticks, 'not-this', true)]).toEqual([true, false])
  expect([isTicked(ticks, 'came', true), isTicked(ticks, 'went', false)]).toEqual([true, false])
})
