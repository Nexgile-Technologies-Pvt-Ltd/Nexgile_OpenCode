import { describe, expect, test } from 'bun:test'
import { namesService, touchesService } from '../merges.ts'
import { serviceKey } from '../parts.ts'

describe('the name of a service', () => {
  test.each([
    ['payment-svc', 'Payment service'],
    ['PaymentService', 'payment_service'],
    ['payment-microservice', 'Payment'],
    ['Größe', 'größe'],
  ])('%s is %s', (a, b) => {
    expect(serviceKey(a)).toBe(serviceKey(b))
  })
  test.each([
    ['payment', 'payments'],
    ['cart', 'chart'],
    ['service', 'svc'], // nothing is left without the word itself
    ['id-service', 'id'], // two letters stand in too many names
  ])('%s is not %s', (a, b) => {
    expect(serviceKey(a)).not.toBe(serviceKey(b))
  })
})

const pr = (title: string, o: { repository?: string; branch?: string | null } = {}) => ({ repository: o.repository ?? 'octo/shop', title, branch: o.branch ?? null })

describe('a pull request names a service', () => {
  test.each([
    [pr('Payment service: ask the bank twice'), 'payment-svc'],
    [pr('fix(payment-service): retry'), 'Payment service'],
    [pr('PaymentService retries'), 'payment'],
    [pr('Tidy up', { branch: 'feature/payment-retry' }), 'payment-svc'],
    [pr('Tidy up', { repository: 'octo/payment-service' }), 'payment'],
    [pr('The web shop front is faster'), 'web-shop-front'],
  ])('%j: %s', (p, service) => {
    expect(namesService(p, service)).toBe(true)
  })
  test.each([
    [pr('Shopping cartography'), 'cart'],
    [pr('Payments of the year'), 'payment-svc'],
    [pr(''), 'payment-svc'],
    [pr('Tidy up', { repository: 'payment/shop' }), 'payment-svc'],
  ])('not %j: %s', (p, service) => {
    expect(namesService(p, service)).toBe(false)
  })
})

describe('a pull request touches the code of a service', () => {
  const at = (path: string, repository: string | null = null) => [{ repository, path }]
  test('in a folder with its name, wherever it lies; a file of that name alone is not the service', () => {
    expect(touchesService('octo/shop', ['services/payment-service/src/pool.ts'], 'payment-svc', [])).toBe(true)
    expect(touchesService('octo/shop', ['docs/payment.md'], 'payment-svc', [])).toBe(false)
    expect(touchesService('octo/shop', [], 'payment-svc', [])).toBe(false)
  })
  test('where the design says that its code lies', () => {
    expect(touchesService('octo/shop', ['backend/money/pool.ts'], 'payment-svc', at('backend/money'))).toBe(true)
    expect(touchesService('octo/shop', ['backend/money.ts'], 'payment-svc', at('backend/money.ts'))).toBe(true)
    expect(touchesService('octo/shop', ['backend/moneybox/pool.ts'], 'payment-svc', at('backend/money'))).toBe(false)
  })
  test('only in the repository that the design names, in any spelling', () => {
    expect(touchesService('Octo/Shop', ['backend/money/pool.ts'], 'payment-svc', at('backend/money', 'octo/shop'))).toBe(true)
    expect(touchesService('octo/site', ['backend/money/pool.ts'], 'payment-svc', at('backend/money', 'octo/shop'))).toBe(false)
  })
  test('a whole repository is a place; a place that says neither is none', () => {
    expect(touchesService('octo/money', ['a.ts'], 'payment-svc', at('', 'octo/money'))).toBe(true)
    expect(touchesService('octo/shop', ['a.ts'], 'payment-svc', at(''))).toBe(false)
  })
})
