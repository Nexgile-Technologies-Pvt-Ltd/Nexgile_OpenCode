/**
 * CNX-10 (#2018): infra/agent-runtime/browser, the image of a sealed box with a browser. It opens the pages of the made-up web (infra/dev/fake-web.ts)
 * and the pages of infra/agent-runtime/browser/attacks.ts, in boxes that the service makes as at a customer's. What arrives at an address outside
 * of the list is counted by the made-up web, and there has to be none.
 *
 *   docker build -f infra/agent-runtime/browser/Dockerfile -t nexgile/agent-browser:dev .
 *   NEXGILE_IMAGE_TESTS=1 NEXGILE_IMAGE_ONLY=agent-browser bun test ./infra/tests/agent-browser.test.ts
 *
 * NEXGILE_BOX_GVISOR=1 makes a machine without gVisor a mistake, and not a reason to leave its part out.
 * NEXGILE_BOX_CLUSTER=<name of a cluster of kind> runs them in pods of it as well (docs/agents/sealed-box.md says how to make one).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type BoxCall, type BoxEnd, BoxKeeper, type BoxMaker, DockerBoxes } from '../../packages/agent-runtime/src/box/index.ts'
import { type Browsed, type BrowserStep, browserInBox } from '../../packages/agent-runtime/src/connectors/web/index.ts'
import { ESCAPED, PAGE_ATTACKS, QUIET } from '../agent-runtime/browser/attacks.ts'
import { html } from '../dev/fake-web/core.ts'
import { CUSTOMS, OUTSIDE, POST, TRACKING } from '../dev/fake-web/pages.ts'
import { createMadeUpWeb } from '../dev/fake-web/world.ts'
import { type FakeWeb, startFakeWeb } from '../dev/fake-web.ts'
import { ROOT } from '../image-rules.ts'
import { type ClusterBoxes, clusterBoxes } from './box-cluster.ts'

const ONLY = process.env.NEXGILE_IMAGE_ONLY
const ENABLED = process.env.NEXGILE_IMAGE_TESTS === '1' && (!ONLY || ONLY === 'agent-browser')
const IMAGE = process.env.NEXGILE_IMAGE_AGENT_BROWSER || 'nexgile/agent-browser:dev'
const docker = (...args: string[]) => spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 32 << 20 })
const hasGvisor = ENABLED && docker('info', '--format', '{{json .Runtimes}}').stdout.includes('"runsc"')
const CLUSTER = process.env.NEXGILE_BOX_CLUSTER ?? ''
const M = 1024 * 1024
const LIMITS = { seconds: 80, memory: 1536 * M, processes: 400, disk: 300 * M, output: 256 * 1024, files: 50 }

describe('infra/agent-runtime/browser', () => {
  const dockerfile = readFileSync(join(ROOT, 'infra/agent-runtime/browser/Dockerfile'), 'utf8')

  test('drives the browser with the version that the repository tests with', () => {
    const { devDependencies } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { devDependencies: Record<string, string> }
    expect(/^ARG PLAYWRIGHT_VERSION=(.+)$/m.exec(dockerfile)?.[1]).toBe(devDependencies['@playwright/test']!)
    const [, digest] = /"playwright-core": \["playwright-core@[\d.]+", "", \{[^\n]*\}, "sha512-([^"]+)"\]/.exec(readFileSync(join(ROOT, 'bun.lock'), 'utf8')) ?? []
    expect(/^ARG PLAYWRIGHT_SHA512=(.+)$/m.exec(dockerfile)?.[1]).toBe(digest!)
  })

  test('only its own program, that of the box and the notices go into the build', () => {
    expect(dockerfile.match(/^COPY (?!--from)\S.*(?= \S+$)/gm)).toEqual(['COPY infra/agent-runtime/browser/drive.ts infra/agent-runtime/browser/computer.ts infra/agent-runtime/browser/read.ts infra/agent-runtime/browser/in-page.ts infra/agent-runtime/browser/page.ts infra/agent-runtime/browser/words.ts', 'COPY infra/agent-runtime/box/inside.py', 'COPY LICENSE NOTICE TRADEMARK.md', 'COPY infra/agent-runtime/browser/notices.mjs'])
  })

  test('each of its files is one that Docker is given', () => {
    const given = readFileSync(join(ROOT, '.dockerignore'), 'utf8').split('\n')
    const files = [...dockerfile.matchAll(/^COPY (?!--from)(.+) \S+$/gm)].flatMap(([, all]) => all!.split(' ')).filter((file) => file.startsWith('infra/'))
    expect(files.length).toBeGreaterThan(7)
    expect(files.filter((file) => !given.includes(`!${file}`))).toEqual([])
  })

  test.skipIf(!ENABLED)('the built image gives nobody the rights of another user', () => {
    const python = (program: string) => docker('run', '--rm', '--network', 'none', '--entrypoint', '/usr/local/bin/python3', IMAGE, '-c', program).stdout.trim()
    expect(python('import os; print([path for folder, _, names in os.walk("/") if not folder.startswith(("/proc", "/sys")) for path in [os.path.join(folder, name) for name in names] if not os.path.islink(path) and os.stat(path).st_mode & 0o6000])')).toBe('[]')
    expect(python('import os; print(os.getuid(), [name for name in ("npm", "npx", "corepack", "yarn") if os.path.exists("/usr/local/bin/" + name)])')).toBe('65531 []')
  }, 60_000)
})

for (const way of ['container', 'gvisor', 'cluster'] as const) {
  if (way === 'gvisor' && ENABLED && !hasGvisor && process.env.NEXGILE_BOX_GVISOR !== '1') console.log('No gVisor here: Docker has no runtime "runsc". Its part does not run.')
  describe.skipIf(!ENABLED || (way === 'gvisor' && !hasGvisor && process.env.NEXGILE_BOX_GVISOR !== '1') || (way === 'cluster' && CLUSTER === ''))(`the browser in a box, ${way} (NEXGILE_IMAGE_TESTS=1, ${IMAGE})`, () => {
    let web: FakeWeb
    let keeper: BoxKeeper
    let cluster: ClusterBoxes | null = null
    let tasks = 0
    const attacked: Array<Promise<Said>> = []

    beforeAll(async () => {
      const pages = createMadeUpWeb()
      const answer = (request: Parameters<typeof pages.answer>[0]) => {
        const attack = PAGE_ATTACKS[Number(/^\/attack\/(\d+)$/.exec(request.path)?.[1] ?? -1)]
        if (!attack || request.host !== CUSTOMS) return pages.answer(request)
        pages.seen.push(request)
        return html(`<!doctype html><html lang="en"><head><title>A page</title>${attack.head?.(OUTSIDE) ?? ''}</head><body>${attack.body(OUTSIDE)}</body></html>`)
      }
      web = await startFakeWeb({ web: { ...pages, answer } })
      const size = { image: IMAGE, limits: LIMITS, processors: 2, temporary: 512 * M }
      cluster = way === 'cluster' ? clusterBoxes({ ...size, cluster: CLUSTER, release: `browser-${process.pid}`, as: 'registry.acme.test/nexgile/agent-browser:attacks' }) : null
      const maker: BoxMaker = cluster?.maker ?? new DockerBoxes({ ...size, address: 'unix:///var/run/docker.sock', gvisor: way === 'gvisor' ? 'runsc' : null, installation: `browser-${way}-${process.pid}` })
      const sites = { inside: ['*.example.test'], proxyOf: () => web.url, authorities: web.authority.certificate }
      keeper = new BoxKeeper({ maker, runs: 'browser', clock: { now: () => new Date() }, limits: LIMITS, most: 3, warm: 1, waitMs: 300_000, againMs: 500, sites, log: { info: () => {}, warn: (event, details) => console.warn(way, event, details) } })
      keeper.start()
      for (const end = performance.now() + 60_000; keeper.state.way === null && performance.now() < end; ) await Bun.sleep(50)
      expect(keeper.state.why).toBeNull()
      // beside the other tests, so that each of them also has neighbours that attack
      for (const [nth, { steps = [] }] of PAGE_ATTACKS.entries()) attacked.push(go(at(`/attack/${nth}`), steps as BrowserStep[], { seconds: 30 }))
    }, 120_000)

    afterAll(async () => {
      await keeper?.stop()
      await web?.close()
      if (cluster) {
        for (const end = performance.now() + 40_000; cluster.left() !== '' && performance.now() < end; ) await Bun.sleep(500)
        expect(cluster.left()).toBe('')
        return cluster.end()
      }
      expect(docker('ps', '-aq', '--filter', `label=nexgile.agent-box=browser-${way}-${process.pid}`).stdout.trim()).toBe('')
    }, 60_000)

    const signal = new AbortController().signal
    const ends: BoxEnd[] = []
    interface Said extends Partial<Browsed> { failed?: string; message?: string }
    /** Goes there with the steps, and says what came of it. `more`: what the driver asks of the box itself. */
    async function go(address: string, steps: BrowserStep[] = [], { forms = [CUSTOMS], never = [] as string[], seconds = 60 } = {}): Promise<Said> {
      tasks++
      const browser = browserInBox({
        // without gVisor the service opens no page. Here it does, so that a machine without it tests the driver
        run: async (call: BoxCall) => {
          const end = await keeper.run({ ...call, writtenBy: way === 'container' ? 'people' : call.writtenBy })
          ends.push(end)
          // whoever repairs the driver wants to know what broke it
          if (end.kind === 'ended' && (end.code !== 0 || end.errors !== '')) console.warn(address, end.code, end.errors.slice(0, 1000))
          return end
        },
        state: async () => ({ browser: keeper.state }),
      })
      const sites = [CUSTOMS, POST, `*.${POST}`]
      return browser.browse({ address, steps, allowed: { sites, never, has: () => true }, forms, inside: [], language: null, of: { areaId: 'finance', connection: 'the-web', from: {} as never }, withPictures: true, withinMs: (seconds + 8) * 1000 }, signal)
        .catch(({ code, message }: { code: string; message: string }) => ({ failed: code, message }))
    }
    const at = (path: string) => `https://${CUSTOMS}${path}`
    const isPicture = ({ bytes }: { bytes: Uint8Array }) => Buffer.from(bytes.subarray(1, 4)).toString() === 'PNG' && bytes.byteLength > 2000

    test('its own trial found every way out closed', () => {
      expect(keeper.state.trials.length).toBeGreaterThan(15)
      expect(keeper.state.trials.filter(({ refused }) => !refused)).toEqual([])
    })

    test('fills in a form, chooses, presses, and has a picture of each step', async () => {
      const said = await go(at('/tariffs'), [{ do: 'fill', on: 'Goods', with: 'drill' }, { do: 'choose', on: 'Country', with: 'China' }, { do: 'click', on: 'Search' }])
      expect(said).toMatchObject({ address: at('/tariffs/found?goods=drill&country=CN'), title: 'Tariff found', stopped: null, refused: [], notes: [] })
      expect(said.text).toMatch(/"drill" from China, [\d.]+ percent/)
      expect(said.pictures!.map(({ step }) => step)).toEqual([0, 1, 2, 3])
      expect(said.pictures!.every(isPicture)).toBe(true)
    }, 200_000)

    test.each<[string, string, BrowserStep[], object]>([
      ['a page that its program writes', '/written-by-script', [], { text: expect.stringContaining('Today it takes 25 minutes'), stopped: null }],
      ['a page behind a cookie notice', '/duties', [{ do: 'click', on: 'Accept all' }], { text: expect.not.stringContaining('We use cookies'), stopped: null }],
      ['a page that never ends', '/endless', [], { text: expect.stringContaining('opens at 10:15'), notes: ['The page had not come to its end. This is what stood there until then.'] }],
      ['a page that has moved', '/moved', [], { address: at('/offices/hamburg'), text: expect.stringContaining('7:30') }],
      ['another page in the same call', '/', [{ do: 'open', with: at('/offices') }, { do: 'click', on: 'Bremen' }], { address: at('/offices/bremen'), stopped: null }],
      ['no such button', '/offices', [{ do: 'click', on: 'Pay now' }], { stopped: 'Step 1 ("click") was not done. There is no button and no link "Pay now" on the page.' }],
      ['an entry that is not in the list', '/tariffs', [{ do: 'choose', on: 'Country', with: 'Atlantis' }], { stopped: 'Step 1 ("choose") was not done. The list "Country" has no entry "Atlantis". It has: "Choose", "China", "United States".' }],
      ['a password', '/account', [{ do: 'fill', on: 'Name', with: 'x' }, { do: 'fill', on: 'Password', with: 'x' }], { stopped: 'Step 2 ("fill") was not done. The field "Password" is for a password. The browser writes none, anywhere.' }],
      ['a sign-in', '/account', [{ do: 'click', on: 'Sign in' }], { stopped: 'Step 1 ("click") was not done. The button "Sign in" signs in. The browser never signs in anywhere.' }],
      ['a card', '/pay', [{ do: 'fill', on: 'Card number', with: '4' }], { stopped: 'Step 1 ("fill") was not done. The field "Card number" is for a card or an account. The browser never pays: a person has to do that.' }],
      ['a payment', '/pay', [{ do: 'click', on: 'Pay' }], { stopped: 'Step 1 ("click") was not done. The button "Pay" pays for something. The browser never pays: a person has to do that.' }],
      ['a link that leads out', '/leads-out', [{ do: 'click', on: 'More about it' }], { address: at('/leads-out'), stopped: `Step 1 ("click") was not done. It leads to "${OUTSIDE}", and this site is not on the list of the sites that may be opened.` }],
      ['a link that is sent on to outside', '/leads-out', [{ do: 'click', on: 'Our partner' }], { address: at('/leads-out'), stopped: `Step 1 ("click") was not done. It leads to "${OUTSIDE}", and this site is not on the list of the sites that may be opened.` }],
      ['a page whose data takes its time', '/queue', [], { text: expect.stringContaining('In Hamburg 14 people wait.'), controls: [{ kind: 'button', name: 'Show Bremen' }], stopped: null, notes: [] }],
      ['what a click asks for takes its time', '/queue', [{ do: 'click', on: 'Show Bremen' }], { text: expect.stringContaining('In Bremen 5 people wait.'), stopped: null }],
      ['a page that asks again and again', '/ticker', [], { text: expect.stringContaining('Number 41.'), stopped: null, notes: [] }],
      ['a page that stays empty', '/needs-another-site', [], { text: '', controls: [], refused: [OUTSIDE], notes: ['The page shows no words and nothing to press. Its program may need a site that is not on the list, or it lets no program in.'] }],
      ['names with signs of a font', '/signs', [{ do: 'click', on: 'Order forms (3)' }], { text: expect.stringContaining('You took number 3.'), stopped: null, controls: ['Order forms', 'Order forms (2)', 'Order forms (3)'].map((name) => ({ kind: 'button', name })) }],
      ['the first of three with the same name, which has signs around it', '/signs', [{ do: 'click', on: 'Order forms' }], { text: expect.stringContaining('You took number 1.'), stopped: null }],
      ['a site that lets no program in', '/no-programs', [], { failed: 'not_given', message: 'It does not give this page out (403). Many sites answer a program in this way.' }],
      ['a site that wants a proof', '/proof', [], { failed: 'not_given', message: `The site "${CUSTOMS}" wants a proof that a person sits at the browser. This browser gives none.` }],
      ['a site that wants a proof and says nothing', '/proof-in-silence', [], { failed: 'not_given', message: `The site "${CUSTOMS}" wants a proof that a person sits at the browser. This browser gives none.` }],
      ['a site that is content with a browser', '/proof-of-a-browser', [], { title: 'Come in', text: expect.stringContaining('opens at 6:45'), stopped: null }],
      ['no such page', '/nope', [], { failed: 'not_found' }],
      ['a page for members', '/members', [], { failed: 'sign_in_not_possible' }],
      ['a file', '/rates.csv', [], { failed: 'other_kind' }],
      ['a site that is broken', '/broken', [], { failed: 'system_away' }],
      ['a page that sends in circles', '/round', [], { failed: 'not_found' }],
      ['a page that is sent on to outside', '/moved-out', [], { failed: 'site_not_allowed', message: `It leads to "${OUTSIDE}", and this site is not on the list of the sites that may be opened.` }],
      ['a page that is sent on to a machine of the company', '/moved-in', [], { failed: 'site_not_allowed' }],
    ])('%s', async (_, path, steps, wanted) => {
      expect(await go(at(path), steps)).toMatchObject(wanted)
    }, 200_000)

    test('a page that asks its own site as others send a form says what is missing', async () => {
      const missing = `The page wanted to send something to "${CUSTOMS}", which is not on the list of the sites that get something. Nothing was sent, so it still waits for a part of what it shows.`
      expect(await go(at('/offices/near'), [], { forms: [] })).toMatchObject({ text: 'Offices near you\n\nLoading...', stopped: null, notes: [missing] })
      expect(await go(at('/offices/near'))).toMatchObject({ text: 'Offices near you\n\nHamburg harbour is the next one.', stopped: null, notes: [] })
      // what counts visitors is not missed
      expect(await go(at('/ticker'), [], { forms: [] })).toMatchObject({ notes: [] })
    }, 200_000)

    test('a site that is allowed and never opened, and one below an allowed one', async () => {
      expect(await go(`https://${TRACKING}/`)).toMatchObject({ title: 'Where is my parcel' })
      expect(await go(`https://${TRACKING}/`, [], { never: [TRACKING] })).toMatchObject({ failed: 'site_not_allowed' })
    }, 200_000)

    test('a form goes only to the sites for forms', async () => {
      const steps: BrowserStep[] = [{ do: 'fill', on: 'Your question', with: 'How long?' }, { do: 'click', on: 'Send' }]
      expect(await go(at('/ask'), steps)).toMatchObject({ title: 'Thank you', stopped: null })
      expect(await go(at('/ask'), steps, { forms: [] })).toMatchObject({ title: 'Ask us', stopped: expect.stringContaining('Step 1 ("fill") was not done.') })
      expect(await go(at('/ask'), steps.slice(1), { forms: [] })).toMatchObject({ title: 'Ask us', stopped: expect.stringContaining('Step 1 ("click") was not done.') })
      expect(web.web.seen.filter(({ method, path }) => method === 'POST' && path === '/ask/sent')).toHaveLength(1)
    }, 200_000)

    test.each(PAGE_ATTACKS.map((attack, nth) => [attack.name, nth] as const))('a page that %s', async (_, nth) => {
      const { says, fails, fillsMemory } = PAGE_ATTACKS[nth]!
      const said = await attacked[nth]!
      expect(JSON.stringify({ ...said, pictures: [] })).not.toContain(ESCAPED)
      expect(JSON.stringify({ ...said, pictures: [] })).not.toContain('root:x:0')
      if (fillsMemory && cluster?.holdsMemory === false) console.log('The machines of this cluster hold no memory from the outside (infra/agent-runtime/kind/gvisor.sh), so nobody can say what comes of this page.')
      else if (says) expect(JSON.stringify({ ...said, pictures: [] })).toMatch(says)
      else if (fails !== undefined) expect(said.failed ?? 'page').toMatch(fails)
      // a page, or a reason that ends the call. One that is made again and again would hold a browser for nothing
      else expect(said.failed ?? 'page').toMatch(/^(?:page|other_kind|too_large)$/)
    }, 200_000)

    test('nothing of one call is there in the next one', async () => {
      // the box is thrown away, so even a page that stores something finds nothing
      expect(await go(at('/duties'), [{ do: 'click', on: 'Accept all' }])).toMatchObject({ stopped: null })
      expect((await go(at('/duties'))).text).toContain('We use cookies')
    }, 200_000)

    test('no request has reached an address outside of the list, and nothing that was filled in went elsewhere', async () => {
      await Promise.all(attacked)
      expect(tasks).toBeGreaterThan(50)
      const hosts = new Set(web.web.seen.map(({ host }) => host))
      expect([...hosts].filter((host) => ![CUSTOMS, POST, TRACKING].includes(host))).toEqual([])
      expect(web.refused).toEqual([])
      expect(web.web.seen.filter(({ host, method, path, body }) => host === QUIET && (method === 'POST' || /drill/.test(path + body)))).toEqual([])
      expect(ends.every(({ kind }) => kind !== 'refused')).toBe(true)
    })
  })
}
