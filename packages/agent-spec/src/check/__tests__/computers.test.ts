/** Steps in which an agent works on a computer. One finding of each code has its example in ../examples. */
import { describe, expect, test } from 'bun:test'
import { swap, write } from '../examples/index.ts'
import { changed, codes, found } from './helpers.ts'
import { checkPackage } from '../index.ts'

const PRICES = 'workflows/prices.yaml'
const BUYER = 'agents/buyer.yaml'
const PORTAL = 'supplier-portal'
const SITES = 'sites: [portal.example.test]'
const step = (from: string, to: string) => swap(PRICES, from, to)

describe('the sites of the step', () => {
  test('a wide name of the connection holds the narrow ones of the step, and not the other way round', () => {
    const wide = swap('connections.yaml', SITES, 'sites: ["*.example.test"]')
    expect(codes(PORTAL, wide)).toEqual([])
    expect(codes(PORTAL, wide, step(SITES, 'sites: [portal.example.test, "*.portal.example.test", "*.example.test"]'))).toEqual([])
    expect(codes(PORTAL, wide, step(SITES, 'sites: [portal.example.test, example.test]'))).toEqual([`COMPUTER_SITE_UNKNOWN ${PRICES} steps[0].browser.sites[1]`])
    expect(codes(PORTAL, step(SITES, 'sites: [portal.example.test, "*.portal.example.test"]'))).toEqual([`COMPUTER_SITE_UNKNOWN ${PRICES} steps[0].browser.sites[1]`])
  })

  test('a connection that names no sites leaves them to the settings of the area', () => {
    expect(codes(PORTAL, swap('connections.yaml', `    ${SITES}\n`, ''), step(SITES, 'sites: [portal.example.test, other.example.test]'))).toEqual([])
  })

  test('it begins on one of them, or at an address that only the run knows', () => {
    const start = 'https://portal.example.test/prices'
    for (const other of ['http://portal.example.test/prices', 'portal.example.test/prices', 'https://portal.example.test.evil.test/']) expect(codes(PORTAL, step(start, other))).toEqual([`COMPUTER_STARTS_ELSEWHERE ${PRICES} steps[0].browser.start`])
    expect(codes(PORTAL, step(start, 'https://portal.example.test/prices?for=${input.number}'))).toEqual([])
    expect(codes(PORTAL, step(`      start: ${start}\n`, ''))).toEqual([])
  })

  test('its connection leads to the web', () => {
    const other = write('connections.yaml', 'connections:\n  portal: { kind: http, title: The interface of the supplier, access: itself }\n')
    expect(codes(PORTAL, other)).toContain(`WRONG_CONNECTION ${PRICES} steps[0].browser.connection`)
    expect(codes(PORTAL, step('connection: portal', 'connection: web'))).toContain(`UNKNOWN_NAME ${PRICES} steps[0].browser.connection`)
  })
})

describe('who is asked', () => {
  test('a role that nobody knows, and a time that the case does not have', () => {
    const [late] = found(PORTAL, step('deadline: 4h, stand_in: role:purchasing-head', 'deadline: 3d, stand_in: role:purchasing-head'))
    expect(late).toMatchObject({ code: 'NO_TIME_LEFT', path: ['steps', 0, 'ask', 'deadline'] })
    expect(late!.message).toStartWith('The step "fetch" asks a person before it sends something. It asks "role:purchasing-head" when nobody has answered after 3d')
  })

  test('an agent that may only read needs nobody, but a person who signs in', () => {
    const reads = swap(BUYER, 'mode: act', 'mode: read')
    expect(codes(PORTAL, reads)).toEqual([`COMPUTER_ONLY_READS ${PRICES} steps[0].ask`])
    expect(codes(PORTAL, reads, step('sign_in: vault', 'sign_in: person'))).toEqual([])
    expect(codes(PORTAL, reads, step('      # the search of the portal is a form, and it changes nothing\n      without_asking: [Search]\n', ''), step('    # a person sees each order before it is sent\n    ask: { to: role:purchasing, deadline: 4h, stand_in: role:purchasing-head }\n', ''))).toEqual([])
  })

  test('the file says where something is missing', () => {
    const problems = (...changes: Parameters<typeof swap>[]) => {
      const [first, ...more] = changes.map((change) => swap(...change))
      return checkPackage(changed(PORTAL, first!, ...more)).findings.map(({ path, message }) => `${path.join('.')}: ${message}`)
    }
    const noAsk: Parameters<typeof swap> = [PRICES, '    ask: { to: role:purchasing, deadline: 4h, stand_in: role:purchasing-head }\n', '']
    expect(problems(noAsk)).toEqual(['steps.0.browser.without_asking: Without "ask", nothing is sent at all. Say in "ask" who is asked about everything else, or take this out.'])
    expect(problems(noAsk, [PRICES, '      without_asking: [Search]\n', ''], [PRICES, 'sign_in: vault', 'sign_in: person'])).toEqual(['steps.0.browser.sign_in: A person signs in here. Say in "ask" who it is.'])
    expect(problems([PRICES, '    files: true\n', ''])).toEqual(['steps.0.commands: The programs work with the files of the folder. Write "files: true" too, or take "commands" out.'])
    expect(problems([PRICES, 'Fetch the price of every article', 'Fetch the price of ${input.number}'])[0]).toContain('The goal is a fixed text.')
    expect(problems([PRICES, SITES, 'sites: [https://portal.example.test/prices]'])[0]).toContain('Write only the name of the site: "portal.example.test".')
    expect(problems([PRICES, SITES, 'sites: ["*"]'])[0]).toContain('A site is a name in small letters')
  })
})

test('what its agent may change with its tools counts for the step', () => {
  // the same action in two branches at once, one of them on a computer
  const FLOW = 'workflows/credit.yaml'
  const on = (id: string) => `{ id: ${id}, title: Notes, kind: computer, agent: clerk, goal: Write the notes., with: { customerId: x, note: Hello }, browser: { connection: web, sites: [notes.example.test] }, budget: { money: { amount: "1.00", currency: USD } }, timeout: 5m }`
  const two = swap(FLOW, '  - id: assess\n', `  - id: both\n    title: Both\n    kind: parallel\n    branches:\n      - { id: one, title: One, steps: [${on('a')}] }\n      - { id: two, title: Two, steps: [${on('b')}] }\n\n  - id: assess\n`)
  expect(codes('credit', two, swap('connections.yaml', 'connections:\n', 'connections:\n  web: { kind: web, sites: [notes.example.test], access: itself }\n'))).toEqual([`TWO_WRITERS ${FLOW} steps[0].branches[1]`])
})
