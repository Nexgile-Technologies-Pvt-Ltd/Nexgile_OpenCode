/** Data of people in an address of the web and in what a form sends, where a space is `%20` or `+` and `ü` is `%C3%BC`: found, and written back as it has to be there. */
import { afterAll, describe, expect, test } from 'bun:test'
import { CONTENT_SHAPES } from '../../contracts/index.ts'
import { createContentChecks, MemoryHiddenValues, parseContentPolicy, processMeaningFinder } from '../index.ts'

const meanings = processMeaningFinder()
afterAll(() => meanings.close())
const policy = parseContentPolicy({ places: { to_model: Object.fromEntries(CONTENT_SHAPES.map((kind) => [kind, 'hide'])) }, own: [{ name: 'Names', words: ['Müller & Söhne'] }] })

const setUp = () => {
  const checks = createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: () => policy, meanings })
  const at = { areaId: 'finance', caseId: 'refund-1' }
  return {
    hidden: async (value: string) => (await checks.check({ ...at, place: 'to_model', value })).value,
    back: async (value: string) => (await checks.reveal({ ...at, value })).value,
  }
}
const SPACED = { iban: 'DE89 3704 0044 0532 0130 00', card: '4006 7346 9252 3202', phone: '+49 431 1234567', name: 'Jürgen Schön' }

describe('is found', () => {
  test.each<[string, string]>([
    [`https://desk.example/x?iban=${encodeURIComponent(SPACED.iban)}&page=2`, 'https://desk.example/x?iban=[iban 1 kfzqt]&page=2'],
    [`https://desk.example/x?iban=${SPACED.iban.replaceAll(' ', '+')}&page=2`, 'https://desk.example/x?iban=[iban 1 kfzqt]&page=2'],
    [`https://desk.example/${encodeURIComponent(SPACED.iban)}/`, 'https://desk.example/[iban 1 kfzqt]/'],
    [`https://desk.example/x?q=${encodeURIComponent(SPACED.card)}`, 'https://desk.example/x?q=[card 1 kfzqt]'],
    [`https://desk.example/x?q=${SPACED.card.replaceAll(' ', '%2D')}`, 'https://desk.example/x?q=[card 1 kfzqt]'],
    [`https://desk.example/x?phone=${encodeURIComponent(SPACED.phone)}`, 'https://desk.example/x?phone=[phone 1 kfzqt]'],
    ['https://desk.example/x?phone=+49+431+1234567', 'https://desk.example/x?phone=[phone 1 kfzqt]'],
    ['https://desk.example/x?phone=%280431%29%201234567', 'https://desk.example/x?phone=[phone 1 kfzqt]'],
    [`https://desk.example/x?name=${encodeURIComponent(SPACED.name)}&page=2`, 'https://desk.example/x?name=[person 1 kfzqt]&page=2'],
    ['https://desk.example/x?name=J%C3%BCrgen+Sch%C3%B6n&page=2', 'https://desk.example/x?name=[person 1 kfzqt]&page=2'],
    ['https://desk.example/x?mail=jos%C3%A9%40post.example', 'https://desk.example/x?mail=[email 1 kfzqt]'],
    ['https://desk.example/x?mail=ada%2Bnews%40post.example', 'https://desk.example/x?mail=[email 1 kfzqt]'],
    ['https://desk.example/x?mail=ada+news@post.example', 'https://desk.example/x?mail=[email 1 kfzqt]'],
    ['https://desk.example/x?birthday=04%2F05%2F1980', 'https://desk.example/x?birthday=[birthdate 1 kfzqt]'],
    ['https://desk.example/x?firm=M%C3%BCller+%26+S%C3%B6hne', 'https://desk.example/x?firm=[own 1 kfzqt]'],
    ['MessageSid=SM12&From=%2B49%20431%201234567&Body=Hallo+Welt', 'MessageSid=SM12&From=[phone 1 kfzqt]&Body=Hallo+Welt'],
  ])('%s', async (text, wanted) => {
    expect(await setUp().hidden(text)).toBe(wanted)
  })

  test('with the same sign as in a sentence', async () => {
    const { hidden } = setUp()
    expect(await hidden('Jürgen Schön, DE89 3704 0044 0532 0130 00')).toBe('[person 1 kfzqt], [iban 1 kfzqt]')
    expect(await hidden('https://desk.example/x?name=J%C3%BCrgen%20Sch%C3%B6n&iban=DE89%203704%200044%200532%200130%2000')).toBe('https://desk.example/x?name=[person 1 kfzqt]&iban=[iban 1 kfzqt]')
  })
})

test.each([
  'https://desk.example/x?q=open%20orders%20of%20May&page=2', 'https://desk.example/a%2Fb/100%25', 'https://desk.example/x?q=a+b+c', "select * from orders where note like '%2024%' or note like '%20%'", 'The price is 20%, 30%25 or 5%.',
])('nothing is hidden in %s', async (text) => expect(await setUp().hidden(text)).toBe(text))

describe('comes back', () => {
  const known = async () => {
    const all = setUp()
    await all.hidden('Jürgen Schön, +49 431 1234567, ada@post.example, Müller & Söhne')
    return all
  }

  test.each<[string, string]>([
    ['https://desk.example/x?name=[person 1 kfzqt]&page=2', 'https://desk.example/x?name=J%C3%BCrgen%20Sch%C3%B6n&page=2'],
    ['https://desk.example/x?firm=[own 1 kfzqt]&name=[person 1 kfzqt].', 'https://desk.example/x?firm=M%C3%BCller%20%26%20S%C3%B6hne&name=J%C3%BCrgen%20Sch%C3%B6n.'],
    ['https://desk.example/x?phone=[phone 1 kfzqt]&mail=[email 1 kfzqt]', 'https://desk.example/x?phone=%2B49%20431%201234567&mail=ada@post.example'],
    ['From=[phone 1 kfzqt]&To=[phone 1 kfzqt]&Body=[person 1 kfzqt]', 'From=[phone 1 kfzqt]&To=%2B49%20431%201234567&Body=J%C3%BCrgen%20Sch%C3%B6n'.replace('[phone 1 kfzqt]', '+49 431 1234567')],
    ['[Look](https://desk.example/[person 1 kfzqt]), dear [person 1 kfzqt]', '[Look](https://desk.example/J%C3%BCrgen%20Sch%C3%B6n), dear Jürgen Schön'],
    ['See https://desk.example/ [person 1 kfzqt] <https://desk.example/[email 1 kfzqt]> [own 1 kfzqt]', 'See https://desk.example/ Jürgen Schön <https://desk.example/ada@post.example> Müller & Söhne'],
    ['Is it [person 1 kfzqt]? name=[person 1 kfzqt]', 'Is it Jürgen Schön? name=Jürgen Schön'],
  ])('%s', async (text, wanted) => expect(await (await known()).back(text)).toBe(wanted))

  test('what was in an address stands in a sentence as people write it', async () => {
    const { hidden, back } = setUp()
    await hidden('https://desk.example/x?name=J%C3%BCrgen+Sch%C3%B6n&mail=ada%2Bnews%40post.example&firm=M%C3%BCller%20%26%20S%C3%B6hne')
    expect(await back('Dear [person 1 kfzqt] of [own 1 kfzqt], [email 1 kfzqt]')).toBe('Dear Jürgen Schön of Müller & Söhne, ada+news@post.example')
  })
})
