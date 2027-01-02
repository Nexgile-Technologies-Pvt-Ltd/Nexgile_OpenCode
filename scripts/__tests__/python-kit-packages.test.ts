/**
 * The packages of packages/agent-spec/fixtures in Python: the kit for Python (sdks/python, ADK-5) writes every field of the format, with the
 * bytes that TypeScript writes. It is one of the guards, because a new field of the format, or another form of its files, needs the Python
 * side too: the field in sdks/python/src/nexgile_adk, and its use in sdks/python/tests/packages/everything.py.
 *
 * It needs `uv` (https://docs.astral.sh/uv/). Without it nothing is tested, and the test says so.
 */
import { expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { readPackage, writePackage, type PackageModel } from '@nexgile/agent-spec/files'
import { digestPackage } from '@nexgile/agent-spec/release'

const FOLDER = resolve(import.meta.dir, '../../sdks/python')
const uv = Bun.which('uv')
if (!uv) console.warn('python-kit-packages.test.ts: uv is not installed, so nobody looked whether sdks/python can write every field of the format.')

// the first run on a machine may load Python
setDefaultTimeout(300_000)

/** The files that one description in Python writes into a folder. The kit has no dependencies, so nothing is installed for it. */
async function write(source: string, folder: string): Promise<string> {
  const child = Bun.spawn([uv!, 'run', '--quiet', '--frozen', '--isolated', '--no-dev', '--python', '3.11', 'python', '-m', 'nexgile_adk', 'write', source, folder], {
    cwd: FOLDER,
    env: { ...process.env, NEXGILE_AGENTS: undefined, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [out, error, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (exit !== 0) throw new Error(`The kit for Python cannot write ${source}:\n${out}${error}`)
  return out
}

const FIXTURES = resolve(import.meta.dir, '../../packages/agent-spec/fixtures/v1')
const filesIn = async (folder: string) => {
  const paths = [...new Bun.Glob('**/*').scanSync(folder)].map((path) => path.replaceAll('\\', '/')).sort()
  return new Map(await Promise.all(paths.map(async (path) => [path, await Bun.file(join(folder, path)).bytes()] as const)))
}
const opened = async (folder: string) => {
  const files = await filesIn(folder)
  const read = readPackage(files)
  if (!read.ok) throw new Error(JSON.stringify(read.problems, null, 2))
  return { files, package: read.package }
}

// `everything` has every field of the format at least once
test.skipIf(!uv).each([
  ['refund', 'examples/refund/refund.py'],
  ['everything', 'tests/packages/everything.py'],
  // files of HTML, JSON and XML, from templates, from blocks and from a value
  ['product-pages', 'tests/packages/product_pages.py'],
  // an agent that asks helpers, and a budget for a whole case
  ['credit', 'tests/packages/credit.py'],
  // documents that a workflow puts into a knowledge base, and takes out again
  ['closed-tickets', 'tests/packages/closed_tickets.py'],
  // files and values that are encrypted, opened and signed, with keys of the area
  ['salaries', 'tests/packages/salaries.py'],
  // a flow and an agent that another package may use, and the package that uses them
  ['credit-check', 'tests/packages/credit_check.py'],
  ['new-offer', 'tests/packages/new_offer.py'],
  // an agent that people talk with
  ['helpdesk', 'tests/packages/helpdesk.py'],
  ['lamp-help', 'tests/packages/lamp_help.py'],
  // judges of every kind, and every check by a program
  ['judges', 'tests/packages/judges.py'],
  ['judged-desk', 'tests/packages/judged_desk.py'],
  // how bad each result of a judge is
  ['severe-desk', 'tests/packages/severe_desk.py'],
  // judges that are programs of the package
  ['bills', 'tests/packages/bills.py'],
  // simulated users, what they want, and a test with several messages
  ['talks', 'tests/packages/talks.py'],
  // a test that compares groups of people
  ['lending', 'tests/packages/lending.py'],
  // a customer that lies in three systems, the rule for each of its keys, and the words of the company
  ['one-customer', 'tests/packages/one_customer.py'],
  // two lists that have no number in common
  ['client-by-name', 'tests/packages/client_by_name.py'],
  // a search that knows which customer a document names
  ['customer-papers', 'tests/packages/customer_papers.py'],
  // which models may answer for an agent, and how different the answers may be
  ['region', 'tests/packages/region.py'],
  // a tool, the texts and a prompt of an MCP server
  ['servers', 'tests/packages/servers.py'],
  // two skills of an agent of another platform
  ['parcels', 'tests/packages/parcels.py'],
  // XML, SOAP, a text and tables in texts
  ['freight', 'tests/packages/freight.py'],
  // knowledge bases of the area
  ['knowledge', 'tests/packages/knowledge.py'],
  // questions over the facts of a knowledge base
  ['waiting-orders', 'tests/packages/waiting_orders.py'],
  // questions about tables, and the agent that answers them
  ['figures', 'tests/packages/figures.py'],
  // tables that came as files, and a test with the rows that have to come back
  ['targets', 'tests/packages/targets.py'],
  // a system of the catalogue of ready connections
  ['tasks', 'tests/packages/tasks.py'],
  // people outside the company who answer, and emails in the words of the package
  ['offer', 'tests/packages/offer.py'],
  // many of them, how many have to say yes, and the design of the email
  ['price-check', 'tests/packages/price_check.py'],
  // a step that puts lists together and reshapes them
  ['orders', 'tests/packages/orders.py'],
  ['bulk-order', 'tests/packages/bulk_order.py'],
  // what a workflow keeps from one run for the next one
  ['letters', 'tests/packages/letters.py'],
  // skills as whole folders
  ['claims', 'tests/packages/claims.py'],
  // files that a program writes, from templates and without one
  ['supplier-claims', 'tests/packages/supplier_claims.py'],
  ['signed-contract', 'tests/packages/signed_contract.py'],
  // files in folders and beside records
  ['contract-changes', 'tests/packages/contract_changes.py'],
  ['incoming-letters', 'tests/packages/incoming_letters.py'],
  ['parts-offer', 'tests/packages/parts_offer.py'],
  ['opening-hours', 'tests/packages/opening_hours.py'],
  // a question that the web answers, and news, pictures and videos
  ['customs-news', 'tests/packages/customs_news.py'],
  // an agent that reads long lists in a short form
  ['open-invoices', 'tests/packages/open_invoices.py'],
  ['service-answers', 'tests/packages/service_answers.py'],
  // decision tables in which several rows may fit
  ['delays', 'tests/packages/delays.py'],
  // decision tables with variants
  ['countries', 'tests/packages/countries.py'],
  // an agent on a computer of its own
  ['supplier-portal', 'tests/packages/supplier_portal.py'],
  // an agent at a shell, and one that has a shell in every step
  ['data-delivery', 'tests/packages/data_delivery.py'],
  // Git repositories on a workbench, with a pull request after a yes
  ['small-repair', 'tests/packages/small_repair.py'],
  // what tables mean, whose rows a role sees, and numbers that have one meaning
  ['sales', 'tests/packages/sales.py'],
])('the package %s in Python says the same as the one in YAML, with the bytes that TypeScript writes', async (name, source) => {
  const folder = mkdtempSync(join(tmpdir(), 'nexgile-python-'))
  try {
    const out = await write(source, folder)
    const [ours, theirs] = await Promise.all([opened(folder), opened(join(FIXTURES, name))])
    const { changes, unreadable } = describeChanges(theirs.package, ours.package)
    expect({ changes, unreadable }).toEqual({ changes: [], unreadable: [] })
    // field by field, also those that say what holds without them. The YAML has its texts in expressions between other quotes, and a program is no expression.
    const quoted = (value: unknown): unknown => JSON.parse(JSON.stringify(value), (_, text: unknown) => (typeof text === 'string' && text.includes('${') ? text.replace(/'([^']*)'/g, '"$1"') : text))
    const { javascript, ...others } = theirs.package.model as PackageModel
    expect(ours.package.model as unknown).toEqual({ ...(quoted(others) as object), ...(javascript && { javascript }) })

    // the connections and the models stand in the order of their names, whatever the order of the code
    const byName = <T>(group: Record<string, T>) => Object.fromEntries(Object.entries(group).sort(([a], [b]) => (a < b ? -1 : 1)))
    const { connections, models, ...rest } = ours.package.model as PackageModel
    const written = writePackage({ ...rest, ...(connections && { connections: { connections: byName(connections.connections) } }), ...(models && { models: { models: byName(models.models) } }) })
    if (!written.ok) throw new Error(JSON.stringify(written.problems, null, 2))
    const texts = (files: Map<string, Uint8Array>) => Object.fromEntries([...files].map(([path, bytes]) => [path, new TextDecoder().decode(bytes)]))
    expect(texts(ours.files)).toEqual(texts(written.files))
    const digest = await digestPackage(written.files)
    expect(out).toContain(`${ours.files.size} files, digest ${digest.ok && digest.digest}`)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test('the steps on the page about reshaping data are those of the packages "orders" and "bulk-order"', () => {
  const read = (path: string) => readFileSync(resolve(import.meta.dir, '../..', path), 'utf8').replaceAll('\r\n', '\n')
  const steps = [...read('docs/agents/reshape-data.md').matchAll(/```python\n([\s\S]*?)```/g)].map(([, step]) => step!.trimEnd().split('\n').map((line) => `    ${line}`).join('\n'))
  expect(steps).toHaveLength(2)
  for (const [index, name] of ['orders', 'bulk_order'].entries()) expect(read(`sdks/python/tests/packages/${name}.py`)).toContain(steps[index]!)
})
