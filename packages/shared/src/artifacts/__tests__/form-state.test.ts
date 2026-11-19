/**
 * The form-state script, run in a real browser as the viewer runs it: a page in a sandboxed frame
 * (scripts, no same origin), asked for its state, then the next version drawn with it. Skipped
 * where no Chromium is installed.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { FORM_STATE_GET, FORM_STATE_REPLY, FORM_STATE_RESTORED, isEmptyFormState, withFormStateScript, type FormState } from '../form-state'

type Browser = import('playwright').Browser
// The callbacks below run in the page; this package has no DOM types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const window: any, document: any
let browser: Browser | null = null
beforeAll(async () => {
  try {
    const { chromium } = await import('playwright')
    browser = await chromium.launch()
  } catch {
    browser = null
  }
})
afterAll(async () => {
  await browser?.close()
})

const V1 = `<!doctype html><html><body>
<input id="name" value="">
<input name="email" value="a@b.c">
<input type="password" id="secret" value="">
<input value="no key">
<textarea id="notes"></textarea>
<select id="size"><option value="s">S</option><option value="m">M</option></select>
<input type="checkbox" id="agree">
<input type="radio" name="plan" value="basic" checked><input type="radio" name="plan" value="pro">
<input id="dropped" value="">
<p id="echo"></p>
<script>document.getElementById('name').addEventListener('input', function (e) { document.getElementById('echo').textContent = e.target.value })</script>
</body></html>`

/** Runs `html` in a sandboxed frame; `act` types into it; returns what the frame posted. */
async function inFrame(html: string, act?: (frame: import('playwright').Frame) => Promise<void>) {
  const page = await browser!.newPage()
  await page.setContent('<iframe sandbox="allow-scripts" style="width:600px;height:400px"></iframe>')
  await page.evaluate((srcdoc) => {
    window.posted = []
    window.addEventListener('message', (e: { data: unknown }) => window.posted.push(e.data))
    document.querySelector('iframe').srcdoc = srcdoc
  }, html)
  const frame = await (await page.waitForSelector('iframe')).contentFrame()
  await frame!.waitForLoadState()
  await act?.(frame!)
  return { page, frame: frame! }
}

describe('html form state (ART-39)', () => {
  it('collects what the person changed and puts it back in the next version', async () => {
    if (!browser) return
    const { page } = await inFrame(withFormStateScript(V1), async (frame) => {
      await frame.fill('#name', 'Ada')
      await frame.fill('[name=email]', 'ada@example.com')
      await frame.fill('#secret', 'hunter2')
      await frame.fill('input[value="no key"]', 'typed')
      await frame.fill('#notes', 'Line one')
      await frame.selectOption('#size', 'm')
      await frame.check('#agree')
      await frame.check('input[value=pro]')
      await frame.fill('#dropped', 'gone soon')
    })
    const state = (await page.evaluate(
      ([GET, REPLY]) =>
        new Promise((resolve) => {
          window.addEventListener('message', (e: { data: { type?: string; nonce?: string; state: FormState } }) => e.data?.type === REPLY && e.data.nonce === 'n1' && resolve(e.data.state))
          document.querySelector('iframe').contentWindow.postMessage({ type: GET, nonce: 'n1' }, '*')
        }),
      [FORM_STATE_GET, FORM_STATE_REPLY],
    )) as FormState
    expect(state.fields).toEqual({
      '#name': 'Ada',
      'name:email': 'ada@example.com',
      '#notes': 'Line one',
      '#size': 'm',
      '#agree': true,
      'name:plan:basic': false,
      'name:plan:pro': true,
      '#dropped': 'gone soon',
    })
    expect(state.unkeyed).toBe(1)
    await page.close()

    const v2 = V1.replace('<input id="dropped" value="">', '').replace('<p id="echo">', '<h1>Version 2</h1><p id="echo">')
    const next = await inFrame(withFormStateScript(v2, state))
    await next.page.waitForFunction((type) => window.posted.some((m: { type: string }) => m.type === type), FORM_STATE_RESTORED)
    const restored = await next.page.evaluate((type) => window.posted.find((m: { type: string }) => m.type === type) as unknown, FORM_STATE_RESTORED)
    expect(restored).toEqual({ type: FORM_STATE_RESTORED, restored: 7, missing: ['#dropped'], unkeyed: 1 })
    expect(await next.frame.inputValue('#name')).toBe('Ada')
    expect(await next.frame.textContent('#echo')).toBe('Ada') // the page's own input handler ran
    expect(await next.frame.inputValue('#size')).toBe('m')
    expect(await next.frame.isChecked('#agree')).toBe(true)
    expect(await next.frame.isChecked('input[value=pro]')).toBe(true)
    expect(await next.frame.inputValue('#secret')).toBe('')
    await next.page.close()
  }, 30_000)

  it('puts the script at the end of the body, and treats no change as empty', () => {
    expect(withFormStateScript('<html><body><p>x</p></body></html>')).toMatch(/<p>x<\/p><script data-nexgile-form-state>[\s\S]*<\/script><\/body><\/html>$/)
    expect(withFormStateScript('<p>x</p>')).toMatch(/^<p>x<\/p><script data-nexgile-form-state>/)
    expect(withFormStateScript('<body></body>', { fields: { '#a': '</script><b>' }, unkeyed: 0 })).not.toContain('</script><b>')
    expect(isEmptyFormState({ fields: {}, unkeyed: 0 })).toBe(true)
    expect(isEmptyFormState(null)).toBe(true)
  })
})
