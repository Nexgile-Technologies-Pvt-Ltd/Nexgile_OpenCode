import { describe, expect, it } from 'bun:test'
import { KNOWN_SECRET, Masker, personalDataIn, textsIn } from './looks'

/** Made here, so that no key stands in the repository. */
const key = (start: string, length: number) => start + 'a1B2c3D4e5'.repeat(10).slice(0, length)
const known = (text: string) => text.replaceAll('tulip-42', KNOWN_SECRET)

describe('what is masked', () => {
  it('is every secret of the workspace, every key and every password, and the rest stays as it is', () => {
    const mask = new Masker(known)
    expect(mask.all('The word is tulip-42, and tulip-42 again.')).toBe(`The word is ${KNOWN_SECRET}, and ${KNOWN_SECRET} again.`)
    expect(mask.count).toBe(2)
    const token = key('ghp_', 36)
    expect(mask.all(`git push https://me:${token}@host/x`)).not.toContain(token.slice(6))
    expect(mask.all('Nothing here, not even password rules: at least 12 characters')).toBe('Nothing here, not even password rules: at least 12 characters')
    expect(mask.all('')).toBe('')
    const count = mask.count
    expect(count).toBeGreaterThan(2)
    // What was masked already is not one more
    mask.all(`It printed ${KNOWN_SECRET} and [REDACTED]`)
    expect(mask.count).toBe(count)
  })

  it('leaves no half of a key at the end of a long text', () => {
    for (const length of [19_970, 19_990, 20_000, 20_010, 23_970, 23_990, 24_000]) {
      const token = key('ghp_', 36)
      const { text, isCut } = new Masker(known).text(`${'x '.repeat(length / 2)}${token} and more ${'y '.repeat(5_000)}`, 20_000)
      expect(text.length).toBeLessThanOrEqual(20_000)
      expect(isCut).toBe(true)
      expect([length, /ghp_\w/.test(text)]).toEqual([length, false])
    }
    // Many keys make the text shorter, and the end of the window moves into view
    const many = Array.from({ length: 700 }, (_, i) => key(`ghp_${i % 10}`, 36)).join('\n')
    const { text } = new Masker(known).text(many, 20_000)
    expect(text).not.toMatch(/ghp_\d?a1B/)
    expect(new Masker(known).text('short', 20)).toEqual({ text: 'short', isCut: false })
    expect(new Masker(known).text(`${'a'.repeat(19)}😀b`, 20).text).toBe('a'.repeat(19))
  })

  it('masks the arguments of a step by the names of their fields too, however deep, and keeps them short', () => {
    const mask = new Masker(known)
    const { input, isCut } = mask.input({ command: 'echo tulip-42', id: 'tulip-42', data: { password: 'short', list: ['tulip-42', 3, null, true] }, 'tulip-42': 1 }, 100, 1_000)
    expect(JSON.stringify(input)).not.toMatch(/tulip|short/)
    expect(input).toMatchObject({ command: `echo ${KNOWN_SECRET}`, data: { list: [KNOWN_SECRET, 3, null, true] } })
    expect(isCut).toBe(false)
    expect(mask.count).toBeGreaterThanOrEqual(4)
    const long = new Masker(known).input({ a: 'x'.repeat(80), b: 'y'.repeat(80), c: 'z', many: Array.from({ length: 300 }, () => 1) }, 100, 120)
    expect(long.isCut).toBe(true)
    expect(textsIn(long.input).join('').length).toBeLessThanOrEqual(120)
    expect((long.input.many as unknown[]).length).toBe(200)
  })
})

describe('personal data', () => {
  const row = (i: number) => `${['Anna Huber', 'Ben Alt', 'Cara Neu', 'Dora Jung'][i % 4]},person${i}@gmail.com,+43 660 12345${10 + i}`
  it('is found in what a command prints, in words and in tables', () => {
    expect(personalDataIn([`name,email,phone\n${[0, 1, 2, 3].map(row).join('\n')}`]).sort()).toEqual(['email', 'person_name', 'phone'])
    expect(personalDataIn(['Write to anna.huber@gmail.com'])).toEqual(['email'])
    expect(personalDataIn(['nothing', '', 'Listening on 127.0.0.1:3000, then 10.0.0.12', 'Co-Authored-By: Claude <noreply@anthropic.com>', 'git@github.com:shop/web.git', 'owner@acme.test'])).toEqual([])
    expect(personalDataIn(['name;mail\nAnna Huber;a1@gmail.com\nBen Alt;b2@gmail.com\nCara Neu;c3@gmail.com'], true)).toContain('email')
  })
})
