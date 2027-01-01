/** What of an alarm is never kept (BTN-4): credentials, addresses of servers, what stands behind `?`, and addresses of people. */
import { describe, expect, test } from 'bun:test'
import { hideIn, labelLine, safeLink, SECRET_HIDDEN, SERVER_HIDDEN } from '../hide.ts'
import { readAlarms } from '../read.ts'
import { wordsOf } from '../words.ts'

const S = SERVER_HIDDEN
const LINE = '[line hidden: looks like a secret]'

test.each([
  ['dial tcp 10.0.3.17:5432: refused', `dial tcp ${S}: refused`],
  ['203.0.113.9 and 192.168.0.0/16', `${S} and ${S}`],
  ['fe80::1ff:fe23:4567:890a, ::1 and [2001:db8::1]:443', `${S}, ${S} and ${S}`],
  ['02:42:ac:11:00:02 left', `${S} left`],
  ['payment.prod.svc.cluster.local:8080 is gone', `${S} is gone`],
  ['db-1.prod.internal, ip-10-0-1-5.ec2.internal', `${S}, ${S}`],
  ['shop.abc123.eu-west-1.rds.amazonaws.com:3306', S],
  ['GET http://prometheus-0:9090/graph?g0.expr=x', `GET http://${S}/graph`],
  ['https://10.0.0.1/x', `https://${S}/x`],
  ['amqp://rabbit/jobs', `amqp://${S}/jobs`],
  ['https://shop.example/pay?session=8f1c#top', 'https://shop.example/pay'],
  ['postgres://app:hunter22x@db.internal:5432/shop', LINE],
  ['password: hunter2xyz9', LINE],
  ['ask ada@acme-corp.com', 'ask [email address hidden]'],
])('%p becomes %p', (text, is) => {
  expect(hideIn(text)).toBe(is)
})

test.each(['web-01 is down', 'since 10:15:30 on 28.12.2026', 'version 2.4.1', 'std::vector in main.ts:42', 'com.acme.internal.Foo failed', 'https://shop.example/basket', 'a :: b', '99.95 % of 1.204 orders'])('%p stays', (text) => {
  expect(hideIn(text)).toBe(text)
})

describe('labels', () => {
  test.each([
    ['instance', '10.0.3.17:9090', S], ['instance', 'payment-7d9f:8080', S], ['host', 'web-01.shop.example', S], ['db_host', 'main.shop.example', S], ['kafka.bootstrap_servers', 'k1.example:9092,k2.example:9092', S],
    ['host', 'web-01', 'web-01'], ['instance', 'https://shop.example/health', 'https://shop.example/health'], ['region', 'eu-west-1', 'eu-west-1'], ['release', 'shop.4.18.0', 'shop.4.18.0'],
    ['token', 'abc', SECRET_HIDDEN], ['api_key', 'x', SECRET_HIDDEN], ['X-Api-Key', 'x', SECRET_HIDDEN], ['Authorization', 'Bearer x', SECRET_HIDDEN], ['db_password', 'x', SECRET_HIDDEN], ['session_id', 'x', SECRET_HIDDEN],
    ['note', 'the password: hunter2xyz9', LINE],
  ])('%s = %p shows %p', (key, value, is) => {
    expect(labelLine(key, value, 200)).toEqual({ key, value: is })
  })
  test('a label is one line, cut to its length', () => {
    expect(labelLine('a', 'x\n y', 200).value).toBe('x y')
    expect(labelLine('a', 'x'.repeat(300), 10).value).toBe(`${'x'.repeat(9)}…`)
  })
})

test('a link is kept only when anybody may see where it leads', () => {
  expect(safeLink('https://sentry.io/organizations/shop/issues/12/?referrer=webhook')).toBe('https://sentry.io/organizations/shop/issues/12/')
  for (const link of [null, '', 'no link', 'http://shop.example/x', 'https://grafana.internal/d/1', 'https://prometheus/graph', 'https://10.0.0.1/x', 'https://shop.example:8443/x', 'https://u:p@shop.example/', 'https://u@shop.example/', 'https://localhost/x', 'javascript:alert(1)', `https://shop.example/${'x'.repeat(2000)}`]) expect(safeLink(link)).toBeNull()
})

test('nothing of the kind is left anywhere in the words of an alarm', () => {
  // built here, so that no search for credentials finds one in this file
  const token = ['ghp', '0123456789abcdefghijABCDEFGHIJ012345'].join('_')
  const secrets = [token, '10.0.3.17', 'db-1.prod.internal', 'hunter2xyz9', 'ada@acme-corp.com']
  const says = secrets.join(' ')
  const read = readAlarms({ name: `N ${says}`, title: `T ${says}`, text: `X\n${says}\npassword: hunter2xyz9`, service: `S ${says}`, environment: says, severity: says, link: `https://shop.example/${token}`, labels: { a: says, [`k ${says}`]: 'v', token: 'hunter2xyz9' } })
  const all = JSON.stringify(read.ok ? read.alarms.map(wordsOf) : null)
  expect(all.length).toBeGreaterThan(200)
  for (const s of secrets) expect(all).not.toContain(s)
})

test('words that somebody wrote to hold the server up are read in a moment', () => {
  for (const part of ['https://', 'a://[', 'password:', 'sk-']) {
    const began = performance.now()
    hideIn(part.repeat(Math.ceil(200_000 / part.length)))
    expect([part, performance.now() - began < 3_000]).toEqual([part, true])
  }
})
