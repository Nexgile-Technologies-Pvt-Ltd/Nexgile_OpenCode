import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CodebaseIndex, indexCacheFileName } from '../codebase-index.ts'
import { IgnoreRules, walkIndexableFiles } from '../walker.ts'

// KR-51 (#codebase): a local index of the workspace, built offline, kept up to date, honoring
// .gitignore.

let root: string
let cacheDir: string
const indexes: CodebaseIndex[] = []

function write(rel: string, content: string) {
  const abs = join(root, rel)
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, content)
}

function open(options: ConstructorParameters<typeof CodebaseIndex>[1] = {}) {
  const index = new CodebaseIndex(root, { watch: false, cacheDir: null, ...options })
  indexes.push(index)
  return index
}

const PAYMENTS = `import { Money } from './money'

/** Charges a customer card through the payment gateway. */
export async function chargeCustomerCard(customerId: string, amount: Money) {
  const gateway = createGateway()
  const receipt = await gateway.charge(customerId, amount)
  return receipt
}

export class RefundProcessor {
  async refund(receiptId: string) {
    return this.gateway.refund(receiptId)
  }
}
`

const MAILER = `export function sendWelcomeEmail(user) {
  return mailer.send({ to: user.email, template: 'welcome' })
}
`

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'codebase-index-'))
  cacheDir = mkdtempSync(join(tmpdir(), 'codebase-index-cache-'))
  write('src/payments/charge.ts', PAYMENTS)
  write('src/mail/welcome.js', MAILER)
  write('README.md', '# Shop\n\nCheckout, payments and refunds.\n')
  write('.gitignore', 'dist/\n*.log\nsecrets/*\n!secrets/README.md\n')
  write('dist/bundle.js', 'export function chargeCustomerCard() {}')
  write('debug.log', 'chargeCustomerCard failed')
  write('secrets/token.txt', 'chargeCustomerCard token')
  write('secrets/README.md', 'Keep keys out of git.')
  write('node_modules/lib/index.js', 'export function chargeCustomerCard() {}')
  write('packages/api/.gitignore', 'generated/\n')
  write('packages/api/generated/client.ts', 'export function chargeCustomerCard() {}')
  write('packages/api/server.ts', 'export function startServer(port: number) { listen(port) }\n')
  write('logo.png', '\u0000\u0001binary')
})

afterEach(() => {
  for (const index of indexes.splice(0)) index.dispose()
  rmSync(root, { recursive: true, force: true })
  rmSync(cacheDir, { recursive: true, force: true })
})

describe('walkIndexableFiles', () => {
  it('honors nested .gitignore files, negation, and always-skipped folders', async () => {
    const walk = await walkIndexableFiles(root, new IgnoreRules(root))
    expect([...walk.paths].sort()).toEqual([
      '.gitignore',
      'README.md',
      'packages/api/.gitignore',
      'packages/api/server.ts',
      'secrets/README.md',
      'src/mail/welcome.js',
      'src/payments/charge.ts',
    ].filter(p => !p.endsWith('.gitignore')))
    expect(walk.truncated).toBe(false)
  })

  it('leaves out what .ignore names, as the searches do: a workspace keeps its own copies of the code there', async () => {
    write('.ignore', '/.index/\n')
    write('.index/acme__shop/src/payments/charge.ts', PAYMENTS)
    const walk = await walkIndexableFiles(root, new IgnoreRules(root))
    expect(walk.paths.filter(p => p.endsWith('charge.ts'))).toEqual(['src/payments/charge.ts'])
  })

  it('reports truncation at the folder limit', async () => {
    const walk = await walkIndexableFiles(root, new IgnoreRules(root), { maxFiles: 2, maxFileBytes: 1e6, maxDirs: 2 })
    expect(walk.paths).toEqual(['README.md'])
    expect(walk.truncated).toBe(true)
  })
})

describe('CodebaseIndex', () => {
  it('builds an index of symbols and chunks', async () => {
    const index = open()
    await index.ensureReady()
    const status = index.status()
    expect(status.state).toBe('ready')
    expect(status.fileCount).toBe(5)
    expect(status.symbolCount).toBeGreaterThanOrEqual(5)
    expect(status.watching).toBe(false)
  })

  it('reports truncation at the file limit, with the files there are', async () => {
    const index = open({ limits: { maxFiles: 2 } })
    await index.ensureReady()
    expect(index.status()).toMatchObject({ fileCount: 2, fileTotal: 5, truncated: true })
    expect((await index.search('chargeCustomerCard')).hits).toEqual([])
  })

  it('HLP-4: says how many of the files it has read while it reads them, a large one that waits for the others too, and nothing once it is ready', async () => {
    for (let i = 0; i < 1_200; i++) write(`src/many/f${i}.ts`, `export const many${i} = ${i}\n`)
    write('src/large.ts', `export function largeFile() {}\n${'// a line of a large file\n'.repeat(50_000)}`)
    const index = open()
    expect(index.status().progress).toBeUndefined()
    const seen: Array<{ done: number; total: number }> = []
    const ready = index.ensureReady()
    let done = false
    void ready.finally(() => { done = true })
    while (!done) {
      const now = index.status()
      if (now.progress) seen.push(now.progress)
      expect(now.progress === undefined || now.state === 'indexing').toBe(true)
      await new Promise(r => setImmediate(r))
    }
    await ready
    expect(new Set(seen.map(p => p.total))).toEqual(new Set([1_206]))
    expect(new Set(seen.map(p => p.done)).size).toBeGreaterThan(10)
    expect(seen.map(p => p.done)).toEqual(seen.map(p => p.done).sort((a, b) => a - b))
    expect(seen.at(-1)!.done).toBeLessThanOrEqual(1_206)
    expect(index.status()).toMatchObject({ state: 'ready', fileCount: 1_206 })
    expect(index.status().progress).toBeUndefined()
    // a later look counts again from none, and a file that was taken away is no reason to stop short
    rmSync(join(root, 'src/many/f1.ts'))
    await index.refresh()
    expect(index.status()).toMatchObject({ state: 'ready', fileCount: 1_205 })
    expect(index.status().progress).toBeUndefined()
  })

  it('finds the code a question is about, and none of the ignored files', async () => {
    const index = open()
    const result = await index.search('How do we charge the customer card?')
    expect(result.hits[0]!.path).toBe('src/payments/charge.ts')
    expect(result.hits[0]!.text).toContain('export async function chargeCustomerCard')
    expect(result.hits[0]!.symbols).toContain('chargeCustomerCard')
    const paths = [...result.hits.map(h => h.path), ...result.otherFiles]
    for (const ignored of ['dist/bundle.js', 'debug.log', 'secrets/token.txt', 'node_modules/lib/index.js', 'packages/api/generated/client.ts']) {
      expect(paths).not.toContain(ignored)
    }
  })

  it('ranks the definition named in the query first', async () => {
    const index = open()
    const result = await index.search('sendWelcomeEmail')
    expect(result.hits[0]!.path).toBe('src/mail/welcome.js')
    expect(result.hits[0]!.startLine).toBe(1)
  })

  it('returns no hits for a query without known terms', async () => {
    const index = open()
    expect((await index.search('zzqx unknownword')).hits).toEqual([])
  })

  it('searches symbols by name', async () => {
    const index = open()
    const symbols = await index.searchSymbols('refund')
    expect(symbols[0]).toMatchObject({ name: 'refund', kind: 'method', path: 'src/payments/charge.ts' })
    expect(symbols.map(s => s.name)).toContain('RefundProcessor')
  })

  it('updates incrementally: changed, new, deleted files and folders', async () => {
    const index = open()
    await index.ensureReady()

    write('src/mail/welcome.js', 'export function sendGoodbyeEmail(user) { return mailer.send(user) }\n')
    write('src/inventory/stock.ts', 'export function reserveStockForOrder(orderId: string) { return orderId }\n')
    await index.applyChanges(['src/mail/welcome.js', 'src/inventory'])
    expect((await index.search('sendGoodbyeEmail')).hits[0]?.path).toBe('src/mail/welcome.js')
    // The old definition is gone from the index (the file still matches "send")
    expect((await index.search('sendWelcomeEmail')).hits.some(h => h.text.includes('sendWelcomeEmail'))).toBe(false)
    expect((await index.search('reserve stock for an order')).hits[0]?.path).toBe('src/inventory/stock.ts')

    rmSync(join(root, 'src/payments'), { recursive: true })
    await index.applyChanges(['src/payments'])
    expect((await index.search('chargeCustomerCard')).hits).toEqual([])
    expect(index.status().fileCount).toBe(5)
  })

  it('takes away what a commit deleted with one look at its files, however many paths are reported', async () => {
    const old = Array.from({ length: 120 }, (_, i) => `old/m${i % 4}/rule${i}.ts`)
    for (const path of old) write(path, `export function ${path.slice(7, -3)}() {}\n`)
    write('older/kept.ts', 'export function keptOfOlder() {}\n')
    const index = open()
    await index.ensureReady()
    const before = index.status().fileCount
    const files = index['files']
    const keys = files.keys.bind(files)
    let looks = 0
    files.keys = () => (looks++, keys())

    rmSync(join(root, 'old'), { recursive: true })
    write('src/mail/welcome.js', 'export function sendGoodbyeEmail(user) { return mailer.send(user) }\n')
    // as a watcher reports it: each file and each folder, in any order
    await index.applyChanges([...old.slice(60), 'old/m1', 'old/m0', 'src/mail/welcome.js', 'old/m2', 'old/m3', ...old.slice(0, 60), 'old'])
    expect(index.status().fileCount).toBe(before - old.length)
    expect(looks).toBeLessThanOrEqual(1)
    expect((await index.search('rule7')).hits).toEqual([])
    expect((await index.search('keptOfOlder')).hits[0]?.path).toBe('older/kept.ts')
    expect((await index.search('sendGoodbyeEmail')).hits[0]?.path).toBe('src/mail/welcome.js')
  })

  it('gives the line of each symbol of a passage, which begins before them', async () => {
    write('src/night.py', 'import logging\n\n\nLOG = logging.getLogger(__name__)\n\n\nclass NightFilter(object):\n    def matches(self):\n        return True\n')
    const index = open()
    await index.ensureReady()
    const hit = (await index.search('NightFilter')).hits[0]!
    const lines = Object.fromEntries(hit.symbols.map((symbol, i) => [symbol, hit.symbolLines![i]]))
    expect(hit.startLine).toBeLessThan(7)
    expect(lines).toMatchObject({ NightFilter: 7, matches: 8 })
  })

  it('re-applies ignore rules when the .ignore of the searches changes', async () => {
    const index = open()
    await index.ensureReady()
    expect((await index.search('sendWelcomeEmail')).hits).not.toEqual([])
    write('.ignore', 'src/mail/\n')
    await index.applyChanges(['.ignore'])
    expect((await index.search('sendWelcomeEmail')).hits).toEqual([])
  })

  it('re-applies ignore rules when a .gitignore changes', async () => {
    const index = open()
    await index.ensureReady()
    write('.gitignore', 'dist/\n*.log\nsecrets/*\n!secrets/README.md\nsrc/mail/\n')
    await index.applyChanges(['.gitignore'])
    expect((await index.search('sendWelcomeEmail')).hits).toEqual([])
    // Changes to ignored files are ignored
    write('debug.log', 'sendWelcomeEmail')
    await index.applyChanges(['debug.log'])
    expect((await index.search('sendWelcomeEmail')).hits).toEqual([])
  })

  it('persists the index and re-reads only files changed meanwhile', async () => {
    const first = open({ cacheDir })
    await first.ensureReady()
    await first.save()
    expect(existsSync(join(cacheDir, indexCacheFileName(root)))).toBe(true)
    first.dispose()

    write('src/mail/welcome.js', 'export function sendPasswordReset(user) { return user }\n')
    const second = open({ cacheDir })
    await second.ensureReady()
    expect(second.status().fileCount).toBe(5)
    expect((await second.search('sendPasswordReset')).hits[0]?.path).toBe('src/mail/welcome.js')
    expect((await second.search('chargeCustomerCard')).hits[0]?.path).toBe('src/payments/charge.ts')
  })

  // SAG-07: the hosted code index counts its reads (a restart re-reads at most 1% of the files), rebuilds on request
  // and can answer from the index as it is while its first build runs.
  it('counts the files it reads: a restart with the cache reads only the changed one', async () => {
    const first = open({ cacheDir })
    await first.ensureReady()
    expect(first.filesRead).toBe(5)
    await first.save()
    first.dispose()
    write('src/mail/welcome.js', 'export function sendPasswordReset(user) { return user }\n')
    const second = open({ cacheDir })
    await second.ensureReady()
    expect(second.filesRead).toBe(1)
  })

  it('a restart still says when the index last changed, and a change meanwhile is newer', async () => {
    const first = open({ cacheDir })
    await first.ensureReady()
    await first.save()
    const changedAt = first.status().updatedAt
    first.dispose()
    expect(changedAt).toBeNumber()
    const second = open({ cacheDir })
    await second.ensureReady()
    expect(second.filesRead).toBe(0)
    expect(second.status().updatedAt).toBe(changedAt!)
    second.dispose()
    write('src/mail/welcome.js', 'export function sendPasswordReset(user) { return user }\n')
    await Bun.sleep(2)
    const third = open({ cacheDir })
    await third.ensureReady()
    expect(third.status().updatedAt).toBeGreaterThan(changedAt!)
  })

  it('rebuild re-reads every file and keeps the same answers', async () => {
    const index = open()
    await index.ensureReady()
    const before = index.status()
    await index.rebuild()
    expect(index.filesRead).toBe(10)
    expect(index.status()).toMatchObject({ fileCount: before.fileCount, chunkCount: before.chunkCount, symbolCount: before.symbolCount, state: 'ready' })
    expect((await index.search('chargeCustomerCard')).hits[0]?.path).toBe('src/payments/charge.ts')
  })

  it('rebuild picks up an ignore file edited while nothing watched it', async () => {
    const index = open()
    await index.ensureReady()
    write('.gitignore', 'dist/\n*.log\nsecrets/*\n!secrets/README.md\nsrc/mail/\n')
    await index.rebuild()
    expect((await index.search('sendWelcomeEmail')).hits).toEqual([])
    expect(index.status().fileCount).toBe(4)
  })

  it('searchNow answers from the index as it is, before the first build', async () => {
    const index = open()
    expect(await index.searchNow('chargeCustomerCard')).toEqual({ hits: [], otherFiles: [], terms: [] })
    await index.ensureReady()
    expect((await index.searchNow('chargeCustomerCard')).hits[0]?.path).toBe('src/payments/charge.ts')
  })

  it('keeps itself current with a file watcher', async () => {
    const index = open({ watch: true, watchDebounceMs: 50 })
    await index.ensureReady()
    expect(index.status().watching).toBe(true)

    write('src/payments/charge.ts', 'export function issueStoreCredit(customerId: string) { return customerId }\n')
    write('src/shipping/label.ts', 'export function printShippingLabel(orderId: string) { return orderId }\n')
    const deadline = Date.now() + 5000
    let found = false
    while (Date.now() < deadline && !found) {
      await new Promise(resolve => setTimeout(resolve, 100))
      const credit = await index.search('issueStoreCredit')
      const label = await index.search('printShippingLabel')
      found = credit.hits[0]?.path === 'src/payments/charge.ts' && label.hits[0]?.path === 'src/shipping/label.ts'
    }
    expect(found).toBe(true)
    // Its own 5 s after the first index, past Bun's 5 s for the whole test on an Intel Mac (#560)
  }, 15_000)

  it('a search takes in the changes the watcher has seen, without waiting out its batch window', async () => {
    // The `#` menu asks for symbols once, 120 ms after the last key: a file written just before
    // `#codebase computeShip` was typed was still in the watcher's batch, so the menu found nothing
    const index = open({ watch: true, watchDebounceMs: 10_000 })
    await index.ensureReady()
    // Past the index's one check of the tree after its watcher starts (1 s), so only the watcher brings the file in
    await new Promise(resolve => setTimeout(resolve, 1_500))
    write('src/mail/shipping.ts', 'export function computeShippingRate(weightKg: number) { return 4.99 + weightKg }\n')
    const started = Date.now()
    let symbols: string[] = []
    while (Date.now() - started < 3000 && !symbols.includes('computeShippingRate')) {
      await new Promise(resolve => setTimeout(resolve, 50))
      symbols = (await index.searchSymbols('computeShip')).map(symbol => symbol.name)
    }
    expect(symbols).toContain('computeShippingRate')
    expect((await index.search('computeShippingRate')).hits[0]?.path).toBe('src/mail/shipping.ts')
  }, 15_000)

  it('checks the tree once more after the watcher starts, so a change it never reported is found', async () => {
    const index = open({ watch: true, watchDebounceMs: 50 })
    await index.ensureReady()
    // A watcher that has not begun reporting yet (macOS FSEvents starts a moment after fs.watch returns)
    const watcher = (index as unknown as { watcher: { record: (relPath: string) => void } }).watcher
    watcher.record = () => {}

    write('src/refunds/slip.ts', 'export function printRefundSlip(orderId: string) { return orderId }\n')
    const deadline = Date.now() + 5000
    let found = false
    while (Date.now() < deadline && !found) {
      await new Promise(resolve => setTimeout(resolve, 100))
      found = (await index.search('printRefundSlip')).hits[0]?.path === 'src/refunds/slip.ts'
    }
    expect(found).toBe(true)
  }, 15_000)

  it('reports an error for a folder that does not exist', async () => {
    const index = new CodebaseIndex(join(root, 'missing'), { watch: false })
    indexes.push(index)
    await expect(index.ensureReady()).rejects.toThrow()
    expect(index.status().state).toBe('error')
  })
})
