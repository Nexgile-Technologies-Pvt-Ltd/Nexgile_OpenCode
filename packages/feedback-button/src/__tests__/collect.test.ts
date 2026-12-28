/** What goes along with a message: the page, the device, the errors, each without what could say something about a person. */
import { describe, expect, test } from 'bun:test'
import { deviceName, pageAddress, pageErrors, pictureName, withoutValues } from '../collect.ts'

describe('the page', () => {
  const at = (address: string) => pageAddress(new URL(address))
  test('its address without what stands behind ? and #', () => {
    expect(at('https://shop.example/basket?session=s3cr3t&q=ann#card')).toBe('https://shop.example/basket')
    expect(at('http://localhost:3000/')).toBe('http://localhost:3000/')
  })
  test('a code and an email address in the path are left out, words and short numbers stay', () => {
    expect(at('https://shop.example/reset/9f8b7c6d5e4f3a2b1c0d9e8f/step/2')).toBe('https://shop.example/reset/…/step/2')
    expect(at('https://shop.example/orders/0d6c1a52-0f0e-4b1c-9a56-5a5f2a7d9f10')).toBe('https://shop.example/orders/…')
    expect(at('https://shop.example/people/ann%40shop.test/edit')).toBe('https://shop.example/people/…/edit')
    expect(at('https://shop.example/men/waterproof-hiking-jackets-for-winter/4711')).toBe('https://shop.example/men/waterproof-hiking-jackets-for-winter/4711')
  })
  test('a very long one is cut to what the service keeps', () => {
    expect(at(`https://shop.example/${'word/'.repeat(1000)}`)).toHaveLength(500)
  })
  test('a page without a web address says its path only', () => {
    expect(pageAddress({ protocol: 'app:', host: 'local', pathname: '/start' })).toBe('/start')
  })
  test("the picture's name is the last word of the path", () => {
    expect(['/shop/basket', '/shop/basket/', '/Checkout.html', '/', '/orders/9f8b7c6d5e4f3a2b1c0d9e8f', '/सूची', '/%E0%A4%B8%E0%A5%82%E0%A4%9A%E0%A5%80', '/%zz', '/a b'].map(pictureName)).toEqual(['basket', 'basket', 'checkout', 'page', 'page', 'सूची', 'सूची', 'page', 'page'])
  })
})

describe('the device', () => {
  const agent = {
    iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    ipad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
    chrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
    edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0',
    android: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36',
    samsung: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36',
    firefox: 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:143.0) Gecko/20100101 Firefox/143.0',
    chromeOnIphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/141.0.0.0 Mobile/15E148 Safari/604.1',
  }
  test('the browser with its version, the system and the size of the window', () => {
    expect(deviceName(agent.iphone, 5, 390, 844)).toBe('Safari 18 on iPhone, 390 x 844')
    expect(deviceName(agent.ipad, 5, 1024, 768)).toBe('Safari 17 on iPad, 1024 x 768')
    expect(deviceName(agent.ipad, 0, 1440, 900)).toBe('Safari 17 on Mac, 1440 x 900')
    expect(deviceName(agent.chrome, 0, 1280, 800)).toBe('Chrome 141 on Windows, 1280 x 800')
    expect(deviceName(agent.edge, 0, 1280, 800)).toBe('Edge 141 on Windows, 1280 x 800')
    expect(deviceName(agent.android, 5, 411.4, 823.6)).toBe('Chrome 141 on Android, 411 x 824')
    expect(deviceName(agent.samsung, 5, 360, 780)).toBe('Samsung Internet 28 on Android, 360 x 780')
    expect(deviceName(agent.firefox, 0, 1280, 800)).toBe('Firefox 143 on Linux, 1280 x 800')
    expect(deviceName(agent.chromeOnIphone, 5, 390, 844)).toBe('Chrome 141 on iPhone, 390 x 844')
  })
  test('one that nobody knows', () => {
    expect(deviceName('curl/8', 0, 10, 10)).toBe('Browser, 10 x 10')
  })
})

describe('the errors', () => {
  test('the names of the program stay, values go', () => {
    const cases: [string, string][] = [
      ["Cannot read properties of undefined (reading 'total')", "Cannot read properties of undefined (reading 'total')"],
      ['can\'t access property "total", basket is undefined', 'can\'t access property "total", basket is undefined'],
      ["undefined is not an object (evaluating 'this.basket.total')", "undefined is not an object (evaluating 'this.basket.total')"],
      ['basket is not defined', 'basket is not defined'],
      ['Invalid email "ann@shop.test"', 'Invalid email "…"'],
      ['No customer ann.shopper@shop.test here', 'No customer … here'],
      ["Unknown name 'Ann Shopper' in form", "Unknown name '…' in form"],
      ["Unknown name 'Ann' in form", "Unknown name '…' in form"],
      ['Bad answer: {"name":"Ann","city":"Bonn"}', 'Bad answer: {"…":"…","…":"…"}'],
      ['“Ann Shopper” was not found', '“…” was not found'],
      ['Card 4111111111111111 refused, code 12', 'Card … refused, code 12'],
      ['GET https://shop.example/api/orders?token=abc&name=Ann failed', 'GET https://shop.example/api/orders failed'],
      ['Session eyJhbGciOiJIUzI1NiJ9abc123def is over', 'Session … is over'],
      ["Unexpected token '<' in answer", "Unexpected token '<' in answer"],
      ["User's order can't be shown", "User's order can't be shown"],
    ]
    for (const [said, kept] of cases) expect(withoutValues(said)).toBe(kept)
  })
  test('the newest first, the place without a query but with its line, empty ones not at all', () => {
    expect(
      pageErrors([
        { message: 'First', place: 'https://shop.example/app.js?v=7#x:10:3' },
        { message: '  ', place: '' },
        { message: 'Second', place: 'https://shop.example/app.js:12:1' },
        { message: 'Third', place: '' },
      ]),
    ).toEqual([{ message: 'Third' }, { message: 'Second', place: 'https://shop.example/app.js:12:1' }, { message: 'First', place: 'https://shop.example/app.js:10:3' }])
  })
  test('a very long one is cut to what the service keeps', () => {
    expect(pageErrors([{ message: 'word '.repeat(400), place: `https://shop.example/${'a/'.repeat(400)}` }]).map((e) => [e.message.length, e.place!.length])).toEqual([[500, 500]])
  })
})
