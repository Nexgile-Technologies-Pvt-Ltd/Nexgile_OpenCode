/** DBR-10: the words and the pictures that the runner keeps of a turn that goes through a program. */
import { describe, expect, test } from 'bun:test'
import { programPictureName } from '@nexgile/shared/specs/program-picture'
import { SPEC_PROGRAM_LIMITS } from '@nexgile/shared/specs/test-execution-runner'
import { ProgramPages, type ProgramBrowser } from './program-pages'

const SLUG = 'specs-test-x'

function world() {
  const state = { words: 'Main menu' as unknown, dialog: null as string | null, shots: 0, hang: false, fail: false }
  const browser = {
    async evaluate() {
      if (state.fail) throw new Error('Target closed')
      return state.hang ? new Promise(() => {}) : state.words
    },
    async pageCardsAsync() { return { card: state.dialog === null ? null : { type: 'dialog', message: state.dialog } } },
    async screenshot() { return { imageBuffer: Buffer.from(`shot ${++state.shots}`), imageFormat: 'jpeg' as const } },
  } as unknown as ProgramBrowser
  const pages = new ProgramPages(browser, 's1', 'b1', SLUG, 40)
  const start = (tool: string, input: unknown, toolUseId = 'u1') => pages.on({ type: 'tool_start', toolName: `mcp__${SLUG}__${tool}`, toolUseId, input })
  const end = (tool: string, isError = false, toolUseId = 'u1') => pages.on({ type: 'tool_result', toolName: `mcp__${SLUG}__${tool}`, toolUseId, isError })
  const browsed = () => pages.on({ type: 'tool_result', toolName: 'mcp__session__browser_tool', isError: false })
  return { state, pages, start, end, browsed }
}
const settle = () => Bun.sleep(5)

describe('what the runner keeps of a program', () => {
  test('each page once, in order, and the words of a dialog while it is open', async () => {
    const { state, pages, browsed } = world()
    pages.read()
    await settle()
    browsed()
    await settle()
    state.words = 'New invoice'
    state.dialog = 'Are you sure?'
    browsed()
    await settle()
    state.dialog = null
    browsed()
    expect((await pages.done()).pages).toEqual(['Main menu', 'Are you sure?', 'New invoice'])
  })

  test('the picture of a call that the platform took, the newest one of the same screen, and none of a call it refused', async () => {
    const { pages, start, end } = world()
    start('record_screen', { name: 'New invoice' })
    end('record_screen')
    start('record_screen', { name: 'new invoice' }, 'u2')
    end('record_screen', false, 'u2')
    start('record_try', { screen: 'New invoice', field: 'Amount', value: '1' }, 'u3')
    end('record_try', true, 'u3')
    start('note_program', { kind: 'wish', text: 'x' }, 'u4')
    end('note_program', false, 'u4')
    const { pictures } = await pages.done()
    expect(pictures.map((p) => [p.name, p.buffer.toString(), p.format])).toEqual([[programPictureName('record_screen', { name: 'New invoice' })!, 'shot 2', 'jpeg']])
  })

  test('a page that is gone or answers too late has no words, and what comes after it is still read', async () => {
    const { state, pages, browsed } = world()
    state.hang = true
    browsed()
    await Bun.sleep(60)
    state.hang = false
    state.fail = true
    browsed()
    await settle()
    state.fail = false
    for (const nothing of ['', '  ', null, 7]) {
      state.words = nothing
      browsed()
      await settle()
    }
    state.words = 'Customers'
    browsed()
    expect((await pages.done()).pages).toEqual(['Customers'])
  })

  test('events that are none, and what is too much, change nothing', async () => {
    const { state, pages, browsed } = world()
    for (const e of [null, undefined, 'x', {}, { type: 'text_delta', toolName: 'x' }, { type: 'tool_result' }]) pages.on(e)
    state.words = 'x'.repeat(SPEC_PROGRAM_LIMITS.pageChars + 5)
    browsed()
    const { pages: kept, pictures } = await pages.done()
    expect([kept.length, kept[0]!.length, pictures.length]).toEqual([1, SPEC_PROGRAM_LIMITS.pageChars, 0])
  })
})
