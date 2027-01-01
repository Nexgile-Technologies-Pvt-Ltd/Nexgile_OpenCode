/** `boxes template` (APP-4, #2149): the template of the sealed box in an account at E2B, here a made-up one. */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { TEMPLATE_BASE, templateSteps } from '@nexgile/agent-runtime/outside-places'
import { PLACE_KEYS, startFakePlaces } from '../../../../infra/dev/fake-places.ts'
import { BOXES_USAGE, readBoxesCommand } from '../boxes-command.ts'
import { boxFiles, readTemplateCommand, type TemplateCommand, templateCommand } from '../boxes-template.ts'

const places = startFakePlaces()
afterAll(() => places.close())
beforeEach(() => places.e2b.works())
const command = (more: Partial<TemplateCommand> = {}): TemplateCommand => ({ ...readTemplateCommand(['--address', places.e2bUrl])!, ...more })
async function run(asked: TemplateCommand, { env = { E2B_API_KEY: PLACE_KEYS.e2b[0] }, stopped = new AbortController().signal, longestMs = 5_000 }: { env?: Record<string, string>; stopped?: AbortSignal; longestMs?: number } = {}) {
  const said = { out: [] as string[], err: [] as string[] }
  const code = await templateCommand(asked, { out: (line) => void said.out.push(line), err: (line) => void said.err.push(line) }, env, stopped, { everyMs: 1, longestMs })
  return { code, out: said.out.join('\n'), err: said.err.join('\n') }
}

describe('its words', () => {
  test('have usual values, and the wrong ones are no command', () => {
    expect(readBoxesCommand(['template'])).toEqual({ what: 'template', isShown: false, name: 'nexgile-agent-box', memoryMb: 1152, processors: 1, address: 'https://api.e2b.app' })
    expect(readBoxesCommand(['template', '--name', 'our-box', '--memory', '2048', '--processors', '2', '--address', 'https://e2b.example.com/', '--settings', 'runtime.yaml', '--dockerfile']))
      .toEqual({ what: 'template', isShown: true, name: 'our-box', memoryMb: 2048, processors: 2, address: 'https://e2b.example.com', settings: 'runtime.yaml' })
    for (const wrong of [['--name', 'Our box'], ['--name', ''], ['--memory', '100'], ['--memory', '1e3'], ['--memory', '-1'], ['--processors', '0'], ['--processors', '1.5'], ['--address', 'e2b.app'], ['--address', 'file:///etc'], ['--settings', ''], ['--key', 'e2b_1'], ['more']]) {
      expect([wrong, readBoxesCommand(['template', ...wrong])]).toEqual([wrong, null])
    }
    expect(BOXES_USAGE).toContain('boxes template [--name <name>]')
  })
})

describe('it makes the template', () => {
  test('of the box as it is in this release, says what goes on, and at the end what to do with it', async () => {
    const { code, out, err } = await run(command({ name: 'our-box', memoryMb: 2048, processors: 2 }))
    expect({ code, out }).toEqual({ code: 0, out: 'The template "our-box" is ready, with 2048 MB and 2 processors for each machine. An administrator writes its name on the page "Sealed box" of an area.' })
    expect(err).toContain('[builder 7/7] RUN')
    expect([...places.e2b.builds.values()].at(-1)).toMatchObject({ name: 'our-box', memoryMb: 2048, processors: 2, base: TEMPLATE_BASE, state: 'ready', steps: templateSteps(boxFiles()) })
    // the key stands in no line and in no address
    expect(out + err + JSON.stringify(places.e2b.seen)).not.toContain(PLACE_KEYS.e2b[0])
  })

  test('without a key, with a wrong one, and in an account without money', async () => {
    const asked = places.e2b.seen.length
    expect(await run(command(), { env: {} })).toMatchObject({ code: 2, err: expect.stringContaining('E2B_API_KEY is empty.') })
    expect(places.e2b.seen).toHaveLength(asked)
    expect(await run(command(), { env: { E2B_API_KEY: 'e2b_nobody' } })).toMatchObject({ code: 1, out: '', err: expect.stringMatching(/key/) })
    places.e2b.accounts[0]!.isBlocked = true
    expect(await run(command())).toMatchObject({ code: 1, err: expect.stringContaining('is blocked') })
    places.e2b.accounts[0]!.isBlocked = false
  })

  test('says why E2B could not, and why it does not take so much memory', async () => {
    places.e2b.buildFails = 'step 2 failed: no matching distribution'
    expect(await run(command())).toMatchObject({ code: 1, out: '', err: expect.stringContaining('E2B could not make the template "nexgile-agent-box": step 2 failed: no matching distribution') })
    expect(await run(command({ memoryMb: 60_000 }))).toMatchObject({ code: 1, err: expect.stringContaining("Memory can't be higher than 8192 MiB") })
  })

  test('an answer that is lost is no end, and one that never comes back is', async () => {
    const done = run(command({ name: 'slow-box' }))
    places.e2b.fail('away', 0)
    expect((await done).code).toBe(0)
    let asked = 0
    const { answer } = places.e2b
    places.e2b.answer = async function (request, path) {
      if (path.includes('/status')) this.fail('away', ++asked < 4 ? 1 : 0)
      return answer.call(this, request, path)
    }
    try {
      expect(await run(command({ name: 'lost-box' }))).toMatchObject({ code: 0 })
      expect(asked).toBeGreaterThan(4)
      places.e2b.answer = async function (request, path) {
        if (path.includes('/status')) this.fail('away')
        return answer.call(this, request, path)
      }
      expect(await run(command({ name: 'gone-box' }))).toMatchObject({ code: 1, err: expect.stringContaining('something is wrong there (503)') })
    } finally {
      places.e2b.answer = answer
    }
  })

  test('ends when it takes too long, and when somebody stops it', async () => {
    expect(await run(command(), { longestMs: 0 })).toMatchObject({ code: 1, err: expect.stringContaining('is not ready after 0 minutes') })
    expect(await run(command(), { stopped: AbortSignal.abort() })).toMatchObject({ code: 1, out: '' })
  })

  test('writes for a reader what comes into the account, and asks nobody', async () => {
    const asked = places.e2b.seen.length
    const { code, out, err } = await run(command({ isShown: true }), { env: {} })
    expect([code, err, places.e2b.seen.length]).toEqual([0, '', asked])
    expect(out.startsWith(`FROM ${TEMPLATE_BASE}\nUSER root\nRUN mkdir -p /box`)).toBe(true)
  })

  test('over settings that cannot be read it says which file', async () => {
    expect(await run(command({ settings: '/nowhere/runtime.yaml' }))).toMatchObject({ code: 2, err: expect.stringContaining('/nowhere/runtime.yaml') })
  })
})
