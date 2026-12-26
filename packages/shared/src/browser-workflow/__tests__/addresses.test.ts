/** A recording never holds a password, code or token, also not inside a page's address (#1121). */

import { describe, expect, it } from 'bun:test'
import { addressPattern, navigateStep, withheldValues, withoutSecrets } from '../addresses'
import { buildJourneyTest } from '../journey-test'
import type { RecordedStep } from '../types'

describe('withoutSecrets', () => {
  it.each([
    // The address, what is recorded of it, and what was left out
    ['https://a.example/thanks?street=Canal+St&pw=made-up', 'https://a.example/thanks?street=Canal+St&pw=', ['pw']],
    ['https://a.example/#access_token=made-up&state=1', 'https://a.example/#access_token=&state=1', ['access_token']],
    ['https://a.example/#/reset?resetToken=made-up', 'https://a.example/#/reset?resetToken=', ['resetToken']],
    ['https://a.example/back?code=made-up&state=made-up', 'https://a.example/back?code=&state=', ['code', 'state']],
    ['https://a.example/f?X-Amz-Date=1&X-Amz-Signature=made-up', 'https://a.example/f?X-Amz-Date=1&X-Amz-Signature=', ['X-Amz-Signature']],
    ['https://a.example/in?next=%2Fthanks%3Fpw%3Dmade-up&lang=de', 'https://a.example/in?next=&lang=de', ['next']],
    ['https://kim:made-up@a.example/x', 'https://a.example/x', ['password']],
  ])('%s', (url, recorded, withheld) => {
    expect(withoutSecrets(url)).toEqual({ url: recorded, withheld })
  })

  it.each([
    'https://a.example/search?keyword=socks&author=Kim&monkey=1',
    'https://a.example/street?code=8001', // a post code, not a one-time code
    'https://a.example/orders?state=open',
    'https://a.example/x?password=', // nothing was typed
    'https://a.example/@kim:a/x?a=b',
    'http://a.example',
    'file:///tmp/a%20b.html#part',
    'not an address',
  ])('leaves %s as it is', (url) => {
    expect(withoutSecrets(url)).toEqual({ url, withheld: [] })
  })

  it('knows the fields the person filled in as secret by the name the page gave them', () => {
    const fields = new Set(['Geheim 1', 'gw'])
    expect(withoutSecrets('https://a.example/?Geheim+1=made-up&gw=made%2Dup&page=2', fields)).toEqual({ url: 'https://a.example/?Geheim+1=&gw=&page=2', withheld: ['Geheim 1', 'gw'] })
    expect(navigateStep('https://a.example/?q=1', 7, fields)).toEqual({ type: 'navigate', url: 'https://a.example/?q=1', at: 7 })
  })

  it('names what is missing in words', () => {
    expect(withheldValues(['pw'])).toBe('the value of "pw"')
    expect(withheldValues(['a', 'b', 'c'])).toBe('the values of "a", "b" and "c"')
  })
})

describe('a recorded test with such an address', () => {
  const steps: RecordedStep[] = [
    navigateStep('http://localhost:4311/reset?token=made-up', 0),
    { type: 'fill', target: { role: 'password field', name: 'Password', selector: 'input[name="pw"]' }, value: '', secret: true, at: 1 },
    { type: 'click', target: { role: 'button', name: 'Send' }, at: 2 },
    { ...navigateStep('http://localhost:4311/thanks.html?street=Canal+St&pw=made-up&page=(2)', 3, new Set(['pw'])), caused: true },
  ]

  it('never writes the value, and still checks the rest of the address', () => {
    const { file } = buildJourneyTest({ name: 'Leak form', steps })
    expect(file).not.toContain('made-up')
    expect(file).toContain([
      '  // Recorded without the value of "token": a password, code or token is never written here.',
      "  await page.goto('/reset?token=')",
    ].join('\n'))
    const pattern = /toHaveURL\(\/(.+)\/\)/.exec(file)?.[1]
    const fits = new RegExp(pattern!)
    expect(fits.test('http://localhost:4311/thanks.html?street=Canal+St&pw=another-1&page=(2)')).toBe(true)
    expect(fits.test('https://staging.a.example/thanks.html?street=Canal+St&pw=&page=(2)')).toBe(true)
    expect(fits.test('http://localhost:4311/thanks.html?street=Market+St&pw=x&page=(2)')).toBe(false)
    expect(fits.test('http://localhost:4311/thanksXhtml?street=Canal+St&pw=x&page=(2)')).toBe(false)
    expect(fits.test('http://localhost:4311/thanks.html?street=Canal+St&pw=x&page=(2)&more=1')).toBe(false)
    // The file is TypeScript that can be read
    expect(() => new Bun.Transpiler({ loader: 'ts' }).transformSync(file)).not.toThrow()
  })

  it("fits every environment's account: the email it reads from a variable is not checked in the address", () => {
    const { file } = buildJourneyTest({
      name: 'Clerks',
      steps: [
        navigateStep('http://localhost:8451/', 0),
        { type: 'fill', target: { role: 'text box', name: 'Email' }, value: 'Clerk@riverbend.test', at: 1 },
        { type: 'fill', target: { role: 'password field', name: 'Password' }, value: '', secret: true, at: 2 },
        { type: 'fill', target: { role: 'text box', name: 'District' }, value: 'north', at: 3 },
        { type: 'click', target: { role: 'button', name: 'Sign in' }, at: 4 },
        { ...navigateStep('http://localhost:8451/home?email=clerk%40riverbend.test&pw=made-up&district=north', 5, new Set(['pw'])), caused: true },
        { type: 'click', target: { role: 'link', name: 'My page' }, at: 6 },
        { ...navigateStep('http://localhost:8451/me?user=clerk%40riverbend.test', 7), caused: true },
      ],
    })
    expect(file).toContain("getByRole('textbox', { name: 'Email', exact: true }).fill(process.env.E2E_CLERK_EMAIL!)")
    expect(file).not.toContain('riverbend')
    const [home, me] = [...file.matchAll(/toHaveURL\(\/(.+)\/\)/g)].map(match => new RegExp(match[1]!))
    expect(home!.test('https://staging.a.example/home?email=other%40b.test&pw=x&district=north')).toBe(true)
    expect(home!.test('https://staging.a.example/home?email=other%40b.test&pw=x&district=south')).toBe(false)
    expect(me!.test('https://staging.a.example/me?user=other%40b.test')).toBe(true)
    expect(me!.test('https://staging.a.example/you?user=other%40b.test')).toBe(false)
  })

  it('keeps the address of another site whole', () => {
    expect(new RegExp(addressPattern('https://pay.example/ok?token=', ['token']).slice(1, -1)).test('https://pay.example/ok?token=1')).toBe(true)
    expect(new RegExp(addressPattern('https://pay.example/ok?token=', ['token']).slice(1, -1)).test('https://other.example/ok?token=1')).toBe(false)
  })
})
