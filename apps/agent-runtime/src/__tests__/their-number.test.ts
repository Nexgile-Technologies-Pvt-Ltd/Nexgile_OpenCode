/** Which numbers of others the log takes: a number, and never a word that somebody has put into its place. */
import { describe, expect, test } from 'bun:test'
import { theirNumbers } from '../http/their-number.ts'
import { browserOf } from '../routes/broken-pages.ts'

const of = (headers: Record<string, string>) => theirNumbers(new Headers(headers))
const HEX = '0af7651916cd43dd8448eb211c80319c'

describe('the number that a request has over there', () => {
  test.each([
    ['one of ours', { 'x-request-id': '0199d2c4-86f2-72d7-a570-02086e4cc8fe' }, { theirs: '0199d2c4-86f2-72d7-a570-02086e4cc8fe' }],
    ['nginx', { 'x-request-id': HEX }, { theirs: HEX }],
    ['another name for it', { 'x-correlation-id': HEX }, { theirs: HEX }],
    ['the first one that is a number', { 'x-request-id': 'anna', 'request-id': HEX }, { theirs: HEX }],
    ['a trace', { traceparent: `00-${HEX}-b7ad6b7169203331-01` }, { trace: HEX }],
    ['a trace of a later version', { traceparent: `01-${HEX}-b7ad6b7169203331-01-more` }, { trace: HEX }],
    ['a load balancer of Amazon', { 'x-amzn-trace-id': 'Self=1-67891234-12456789abcdef0123456789;Root=1-67891233-abcdef012345678912345678' }, { theirs: '1-67891233-abcdef012345678912345678' }],
    ['both', { 'x-request-id': HEX, traceparent: `00-${HEX}-b7ad6b7169203331-00` }, { theirs: HEX, trace: HEX }],
    ['none', {}, {}],
  ] as Array<[string, Record<string, string>, object]>)('%s', (_, headers, expected) => expect(of(headers)).toEqual(expected))

  test.each([
    'anna.mueller@acme.test', 'Anna Müller', 'a', '1234', '-'.repeat(20), `${HEX}-`, `-${HEX}`, `${HEX} ${HEX}`, `${HEX}"}`, 'f'.repeat(65), 'ngp_0af7651916cd43dd8448eb211c80319c', `${HEX}--${HEX.slice(0, 8)}`,
  ])('%p is no number', (given) => expect(of({ 'x-request-id': encodeURI(given) })).toEqual({}))

  test.each([`00-${'0'.repeat(32)}-b7ad6b7169203331-01`, `00-${HEX}`, `00-${HEX.toUpperCase()}-b7ad6b7169203331-01`, 'anna'])('%p is no trace', (given) => expect(of({ traceparent: given })).toEqual({}))
  test('a long header takes no time', () => {
    const began = performance.now()
    for (const sign of ['a', 'a-', 'Root=1-']) expect(of({ 'x-request-id': sign.repeat(4000), 'x-amzn-trace-id': sign.repeat(4000) })).toEqual({})
    expect(performance.now() - began).toBeLessThan(200)
  })
})

test('which browser it was', () => {
  const kit = 'AppleWebKit/537.36 (KHTML, like Gecko)'
  expect([
    `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${kit} Chrome/141.0.0.0 Safari/537.36`,
    `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${kit} Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0`,
    'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1.1 Safari/605.1.15',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/141.0.7390.26 Mobile/15E148 Safari/604.1',
    'curl/8.5.0', '', null,
  ].map(browserOf)).toEqual(['Chrome 141', 'Edge 141', 'Firefox 140', 'Safari 18.1', 'Safari 18.1', 'Chrome 141', null, null, null])
})
