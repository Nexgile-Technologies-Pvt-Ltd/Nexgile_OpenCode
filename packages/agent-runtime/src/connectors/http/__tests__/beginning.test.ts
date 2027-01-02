/** The beginning of an answer, as operators see it on the page of a schedule (STP-6, #2174): enough to see what the service said, and nothing secret. */
import { describe, expect, test } from 'bun:test'
import { beginningOf } from '../beginning.ts'

const M = 'MARKED7f3k9q2x8w'
const shown = (text: string, isCut = false) => beginningOf(text, isCut).begins

describe('the beginning of an answer', () => {
  test('is the text as the service wrote it, when nothing in it is secret', () => {
    for (const text of ['{ "exported" : 12 }', 'Service Unavailable', '<p>No <b>way</b></p>', '[1,2,3]', '{"tokens_used":1200,"token_type":"Bearer","key":"DE-4711","secretary":"Eva"}', 'Grüße aus Köln', '{"password_expired":true,"token":null}']) expect(shown(text)).toBe(text)
    expect(beginningOf(null, false)).toEqual({ begins: null, isCut: false })
    expect(beginningOf(' \n ', false)).toEqual({ begins: null, isCut: false })
  })

  test('is cut after 500 signs, and before an emoji that stands across this place', () => {
    const { begins, isCut } = beginningOf(`${'x'.repeat(499)}🧾 and more`, false)
    expect([begins!.length, isCut, begins!.isWellFormed()]).toEqual([499, true, true])
    expect(beginningOf('x'.repeat(30_000), false)).toMatchObject({ isCut: true })
    expect(beginningOf('short', true)).toEqual({ begins: 'short', isCut: true })
  })

  // the same secret in every form in which services hand it out
  const forms: Array<[string, string]> = [
    ['JSON', `{"token":"${M}"}`], ['a list in JSON', `[{"access_token":"${M}","expires_in":300}]`], ['below another name', `{"data":{"auth":{"clientSecret":"${M}"}}}`],
    ['JSON that was cut', `{"user":"eva","token":"${M}`], ['JSON that was cut behind it', `{"token":"${M}","rows":[{"id":1},{"id"`], ['JSON in a text of JSON', JSON.stringify({ message: JSON.stringify({ api_key: M }) })],
    ['JSON in JSON in JSON, cut', JSON.stringify({ a: JSON.stringify({ b: JSON.stringify({ password: M }) }) }).slice(0, -4)], ['with a space', `{ "refresh_token" : "${M}" }`], ['with single quotes', `{'token': '${M}'}`],
    ['a form', `access_token=${M}&token_type=bearer`], ['lines', `status: ok\npassword: ${M}\n`], ['a header', `Authorization: Bearer ${M}`], ['XML', `<login><password>${M}</password></login>`], ['XML with a prefix', `<ns:apiKey xmlns:ns="x">${M}</ns:apiKey>`],
    ['CDATA', `<token><![CDATA[${M}]]></token>`], ['CDATA that was cut', `<token><![CDATA[${M}`], ['an address', `see https://eva:${M}@shop.example.com/x`], ['a value that stands below the name', `{"password":{"value":"${M}"}}`],
    ['the same, cut', `{"password":{"value":"${M}"`], ['in capitals', `{"API_KEY":"${M}"}`],
  ]
  for (const [name, text] of forms) {
    test(`hides a secret: ${name}`, () => {
      const begins = shown(text, true)!
      expect(begins).not.toContain(M)
      expect(begins).toContain('•••')
    })
  }

  test('hides one wherever the answer is cut', () => {
    const text = JSON.stringify({ id: 7, session: { access_token: M, user: 'eva' }, note: 'x'.repeat(40) })
    for (let end = 1; end <= text.length; end++) {
      const begins = shown(text.slice(0, end), end < text.length) ?? ''
      // of the marked word, not even a part of four signs
      for (let at = 0; at + 4 <= M.length; at++) if (begins.includes(M.slice(at, at + 4))) throw new Error(`${end}: ${begins}`)
    }
  })

  test('takes no time for a text that is made to be slow', () => {
    for (const text of ['\\'.repeat(100_000), `"${'\\"'.repeat(50_000)}`, 'token='.repeat(20_000), '<token '.repeat(15_000), `${'a.'.repeat(50_000)}:`, '{"token":['.repeat(10_000), ' '.repeat(99_999)]) {
      const begun = performance.now()
      beginningOf(text, true)
      expect(performance.now() - begun).toBeLessThan(250)
    }
  })
})
