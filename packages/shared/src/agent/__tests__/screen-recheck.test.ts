import { describe, expect, it } from 'bun:test'
import type { AgentEvent } from '@nexgile/core/types'
import { SCREEN_FIX_ROUNDS, SCREEN_LOOK_NOTE } from '../../modes/prompts/screen-fix-rule.ts'
import { browserScreenshotResult } from '../browser-screenshot-result.ts'
import { PAGE_FILE, ScreenCheckRecorder, findDefectLeftAlone, isLocalAppUrl } from '../screen-recheck.ts'

let next = 0
function call(recorder: ScreenCheckRecorder, toolName: string, input: unknown, isError = false): void {
  const toolUseId = `t${++next}`
  recorder.observe({ type: 'tool_start', toolName, toolUseId, input } as AgentEvent)
  recorder.observe({ type: 'tool_result', toolName, toolUseId, result: 'ok', isError } as AgentEvent)
}

describe('ScreenCheckRecorder (BRW-15 look again)', () => {
  it('leaves a session that never used the browser alone', () => {
    const recorder = new ScreenCheckRecorder()
    call(recorder, 'Edit', { file_path: '/app/src/Header.tsx' })
    expect(recorder.sendBack('Done.')).toBeUndefined()
  })

  it('sends the agent back when a page file changed after its last screenshot, once per change', () => {
    const recorder = new ScreenCheckRecorder()
    call(recorder, 'mcp__session__browser_tool', { command: 'navigate http://localhost:5173' })
    call(recorder, 'mcp__session__browser_tool', { command: 'screenshot' })
    call(recorder, 'Edit', { file_path: '/app/src/Header.tsx' })
    call(recorder, 'Write', { file_path: '/app/server/index.ts' })
    const first = recorder.sendBack('Done.')
    expect(first).toContain('You changed `/app/src/Header.tsx` after your last screenshot')
    expect(first).not.toContain('index.ts')
    // The same change does not send it back twice
    expect(recorder.sendBack('Done.')).toBeUndefined()
    // A new screenshot after the change clears it
    call(recorder, 'browser_tool', { command: 'snapshot; screenshot' })
    expect(recorder.sendBack('Done.')).toBeUndefined()
  })

  it('says no screenshot was taken when the agent opened the app but never took one', () => {
    const recorder = new ScreenCheckRecorder()
    call(recorder, 'browser_tool', { command: 'navigate http://localhost:3000' })
    call(recorder, 'edit', { path: 'src/styles.css' })
    expect(recorder.sendBack('Done.')).toContain('took no screenshot after changing `src/styles.css`')
  })

  it('a failed screenshot does not count', () => {
    const recorder = new ScreenCheckRecorder()
    call(recorder, 'browser_tool', { command: 'screenshot' })
    call(recorder, 'MultiEdit', { file_path: 'a.vue' })
    call(recorder, 'browser_tool', { command: 'screenshot' }, true)
    expect(recorder.sendBack('Done.')).toContain('`a.vue`')
  })

  it(`sends it back at most ${SCREEN_FIX_ROUNDS} times a session`, () => {
    const recorder = new ScreenCheckRecorder()
    call(recorder, 'browser_tool', { command: 'screenshot' })
    let sent = 0
    for (let i = 0; i < SCREEN_FIX_ROUNDS + 2; i++) {
      call(recorder, 'Edit', { file_path: `page${i}.html` })
      if (recorder.sendBack('Done.')) sent++
    }
    expect(sent).toBe(SCREEN_FIX_ROUNDS)
  })

  it('sends it back once for a defect its reply leaves alone', () => {
    const recorder = new ScreenCheckRecorder()
    call(recorder, 'browser_tool', { command: 'screenshot' })
    const words = 'The heading is fixed. There are two pre-existing layout defects on this page that I did not touch.'
    expect(recorder.sendBack(words)).toContain('Your reply names a defect a screenshot showed and leaves it as it is')
    expect(recorder.sendBack(words)).toBeUndefined()
  })
})

describe('findDefectLeftAlone', () => {
  it('finds a defect left alone and ignores a fixed one or CSS\'s "fixed"', () => {
    expect(findDefectLeftAlone('The Save button is covered by a banner, which I left as it is.')).toContain('covered')
    expect(findDefectLeftAlone('I fixed the text that was cut off.')).toBeUndefined()
    expect(findDefectLeftAlone('The header overlaps the menu by its fixed 140px width; I did not touch it.')).toContain('overlaps')
    expect(findDefectLeftAlone('All pages look right.')).toBeUndefined()
  })
})

describe('page files and local pages', () => {
  it('knows what a page shows', () => {
    for (const file of ['a.tsx', 'b.css', 'c.vue', 'd.html', 'e.component.ts', 'f.svelte']) expect(PAGE_FILE.test(file)).toBe(true)
    for (const file of ['a.ts', 'b.js', 'README.md', 'server.py']) expect(PAGE_FILE.test(file)).toBe(false)
  })

  it('knows the app running here', () => {
    for (const url of ['http://localhost:5173/', 'http://127.0.0.1:8080', 'file:///tmp/a.html', 'http://192.168.1.4', 'http://app.localhost']) expect(isLocalAppUrl(url)).toBe(true)
    for (const url of ['https://example.com', 'about:blank', undefined, 'nonsense']) expect(isLocalAppUrl(url)).toBe(false)
  })

  it('a screenshot of the app running here tells a model that checks screens to look at all of it', () => {
    const image = { data: Buffer.from('x').toString('base64'), mimeType: 'image/png' }
    const vision = { seesImages: true, model: 'm', checksScreens: true }
    expect(browserScreenshotResult({ text: 'Screenshot captured', image, vision, pageUrl: 'http://localhost:5173/' }).text).toContain(SCREEN_LOOK_NOTE)
    expect(browserScreenshotResult({ text: 'Screenshot captured', image, vision, pageUrl: 'https://example.com/' }).text).not.toContain(SCREEN_LOOK_NOTE)
    expect(browserScreenshotResult({ text: 'Screenshot captured', image, vision: { seesImages: true, model: 'm' }, pageUrl: 'http://localhost:5173/' }).text).not.toContain(SCREEN_LOOK_NOTE)
  })
})
