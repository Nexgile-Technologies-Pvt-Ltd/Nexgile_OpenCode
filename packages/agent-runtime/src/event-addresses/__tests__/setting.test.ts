import { describe, expect, test } from 'bun:test'
import { addressSchema, problemsOfAddress } from '../setting.ts'

const problems = (value: object) => (addressSchema.safeParse({ sign: { form: 'standard' }, ...value }).error?.issues ?? []).map(({ path, message }) => `${path.join('.')}: ${message}`)

describe('what an area can say about an address', () => {
  test('everything at once', () => {
    expect(problems({
      title: 'Returned orders from the shop', sign: { form: 'hmac', header: 'X-Shop-Signature', hash: 'sha512', encoding: 'base64', before: 'v1=', signs: '{headers.x-shop-time}.{body}', time: 'headers.x-shop-time' },
      event: 'body.type', id: 'headers.x-shop-id', take: ['order.returned', 'refund.*'], input: { order_id: { from: 'body.id' }, note: { from: 'body.note', or: '' }, channel: { value: 'web' }, person: { from: 'body.x', or: null } },
      most: { kilobytes: 64, perMinute: 600 }, keepDays: 7, case: 'each_event',
    })).toEqual([])
  })
  test('names of headers are in small letters', () => expect(addressSchema.parse({ sign: { form: 'header', header: ' X-Api-Key ' } }).sign).toEqual({ form: 'header', header: 'x-api-key' }))

  const WRONG: Array<[string, object, RegExp]> = [
    ['no way of signing', { sign: undefined }, /^sign: /],
    ['a way that nobody knows', { sign: { form: 'md5' } }, /^sign\.form: /],
    ['a field of another way', { sign: { form: 'github', header: 'x' } }, /^sign: /],
    ['a header that never arrives', { sign: { form: 'header', header: 'Host' } }, /^sign\.header: is a header that the connection needs/],
    ['a header with a space', { sign: { form: 'header', header: 'x key' } }, /^sign\.header: is no name of a header/],
    ['a signature that leaves out the body', { sign: { form: 'hmac', header: 'x-sig', signs: '{headers.x-time}' } }, /^sign\.signs: has to have \{body\} once/],
    ['a signature over the body twice', { sign: { form: 'hmac', header: 'x-sig', signs: '{body}{body}' } }, /^sign\.signs: /],
    ['a signature over a part of the body', { sign: { form: 'hmac', header: 'x-sig', signs: '{body.id}' } }, /^sign\.signs: /],
    ['a signature over itself', { sign: { form: 'hmac', header: 'x-sig', signs: '{headers.x-sig}.{body}' } }, /^sign\.signs: names the header of the signature itself/],
    ['a time that is not signed', { sign: { form: 'hmac', header: 'x-sig', time: 'headers.x-time' } }, /^sign\.time: is not signed/],
    ['a time that is nowhere', { sign: { form: 'hmac', header: 'x-sig', time: 'event' } }, /^sign\.time: has to stand in the message/],
    ['a user with a colon', { sign: { form: 'basic', user: 'a:b' } }, /^sign\.user: cannot have a colon/],
    ['an organisation that is none', { sign: { form: 'salesforce', organization: '005000000000001' } }, /^sign\.organization: is no id/],
    ['a place that is none', { input: { a: { from: 'customer.id' } } }, /^input\.a\.from: is no place/],
    ['a place and a fixed value', { input: { a: { from: 'body', value: 1 } } }, /^input\.a: has to be a place/],
    ['neither of them', { input: { a: {} } }, /^input\.a: has to be a place/],
    ['another value beside a fixed one', { input: { a: { value: 1, or: 2 } } }, /^input\.a\.or: belongs to a place/],
    ['an event twice', { take: ['a', 'a'] }, /^take: names an event twice/],
    ['no event at all', { take: [] }, /^take: /],
    ['events of a system that does not say their name', { sign: { form: 'basic', user: 'shop' }, take: ['a'] }, /^event: is missing/],
    ['a larger message than is possible', { most: { kilobytes: 9_999 } }, /^most\.kilobytes: /],
    ['kept for longer than two weeks', { keepDays: 15 }, /^keepDays: /],
    ['a secret itself', { secret: 'x' }, /^secret: is a secret, so it does not stand here/],
    ['a secret of a name that no secret has', { secret: { named: 'Shop key' } }, /^secret\.named: is not the name of a secret/],
  ]
  test.each(WRONG)('%s', (_, value, message) => expect(problems(value)[0]).toMatch(message))

  test('one of the area needs a title, and one of a package has the case of its package', () => {
    const plain = addressSchema.parse({ sign: { form: 'github' } })
    expect([problemsOfAddress(true, plain), problemsOfAddress(false, plain), problemsOfAddress(true, { ...plain, title: 'x' }), problemsOfAddress(false, { ...plain, case: 'workflow' })].map((all) => all.map(({ path }) => path[0]))).toEqual([['title'], [], [], ['case']])
  })
})
