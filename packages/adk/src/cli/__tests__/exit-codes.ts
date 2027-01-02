/**
 * Command lines for every exit code that a command says it can give. `every-exit-code.test.ts` runs them, and fails for a code without one.
 * `make` prepares an empty folder in which the command is started.
 */
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { generateKeys, keySigner, signRelease } from '@nexgile/agent-spec/release'
import { openFiles } from '../folder.ts'
import { CHECK_SECRET, type CompanyDouble, startCompany, startExample } from './company-double.ts'
import { changed, EXAMPLE_IN_TYPESCRIPT, MEMORY_KEY, startMemory } from '../../../../../infra/dev/own-memory-example.ts'
import { MISTAKES } from './memory-double.ts'
import { RUN, STOP, type Mode } from './runtime-double.ts'

export interface ExitCase {
  command: string
  exit: number
  says: string
  args: string[]
  make?(folder: string): void | Promise<void>
  /** The Runtime that is asked. */
  runtime?: Mode
  /** The server of a company that is asked. Its address follows the other arguments. */
  company?(): Promise<CompanyDouble>
  /** The variables of the shell. `database` gives the address of a database that lets nobody in. */
  env?(database: string): Record<string, string>
  /** What a person types into the terminal, one after the other; null is Ctrl+C. Without it, there is no terminal. */
  typed?: Array<string | null>
  /** Ctrl+C, as soon as it asks for the database, which does not answer. */
  interrupted?: true
  /** What the person reads, on either output. */
  reads: string | RegExp
}

export const FIXTURES = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1')
export const refund = (folder: string): void => cpSync(join(FIXTURES, 'refund'), folder, { recursive: true })
const helpdesk = (folder: string): void => cpSync(join(FIXTURES, 'helpdesk'), folder, { recursive: true })
export const broken = (folder: string): void => {
  refund(folder)
  writeFileSync(join(folder, 'models.yaml'), 'models:\n  main: { size: 3 }\n')
}

/** Puts another text in the place of one that has to be there. */
export function edit(path: string, from: string, to: string): void {
  const text = readFileSync(path, 'utf8')
  if (!text.includes(from)) throw new Error(`${path} has no ${from}`)
  writeFileSync(path, text.replace(from, () => to))
}

const put = (folder: string, name: string, content: string | Uint8Array) => writeFileSync(join(folder, name), content)
async function keys(folder: string): Promise<void> {
  for (const name of ['signing.pem', 'other.pem']) {
    const { private_key, public_key } = await generateKeys()
    put(folder, name, private_key)
    put(folder, `${name}.pub`, public_key)
  }
}
async function signable(folder: string): Promise<void> {
  refund(join(folder, 'refund'))
  await keys(folder)
}
async function released(folder: string): Promise<void> {
  await signable(folder)
  const key = await keySigner(readFileSync(join(folder, 'signing.pem'), 'utf8'))
  if (!key.ok) throw new Error(key.message)
  const signed = await signRelease({ files: filesIn(join(folder, 'refund')), released_by: 'person:mia@acme.test', signers: [key.signer] })
  if (!signed.ok) throw new Error('The example package could not be signed')
  put(folder, 'refund.release.tar.gz', signed.archive)
}
const filesIn = (folder: string): Map<string, Uint8Array> => openFiles(folder, { cwd: folder, env: {}, ask: null, windows: false, listen: null, untilStopped: () => new AbortController().signal }).files

function higherLimit(folder: string): void {
  refund(join(folder, 'before'))
  refund(join(folder, 'after'))
  edit(join(folder, 'after/ontology/actions/book-refund.yaml'), '5000.00', '8000.00')
}

function withService(folder: string): void {
  refund(folder)
  const letter = { type: 'object', properties: { id: { type: 'string' }, text: { type: 'string' } }, required: ['id', 'text'] }
  const answer = { description: 'The letter', content: { 'application/json': { schema: letter } } }
  put(folder, 'letters.json', JSON.stringify({ openapi: '3.0.3', info: { title: 'Letters', version: '1' }, paths: { '/letters/{id}': { get: { summary: 'Reads one letter', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: answer } } } } }))
}

const PAST = 'Amount,Status\n20.00,paid\n6000.00,paid\n'
const withPast = (text: string) => (folder: string): void => {
  refund(folder)
  put(folder, 'past.csv', text)
}
function withTable(folder: string): void {
  refund(folder)
  put(folder, 'ontology/objects/order.yaml', 'id: order\ntitle: Order\ntable: public.orders\nkey: [id]\nfields:\n  id: { type: integer }\nstate: draft\nsource: { kind: database, ref: orders }\n')
}

/** With a system for tests. Nothing of it is reached. */
function forTests(folder: string): void {
  refund(folder)
  put(folder, '.nexgile-dev.yaml', 'connections:\n  ledgerly: { kind: http, settings: { url: "http://127.0.0.1:9", sign_in: none }, test: true }\n')
  put(folder, '.runtime.ts', '')
}

const APPROVED = 'refund/ontology/objects/invoice.yaml'
async function toApprove(folder: string): Promise<void> {
  await signable(folder)
  const text = readFileSync(join(folder, APPROVED), 'utf8')
  put(folder, APPROVED, text.replace(/^state: approved$/m, 'state: draft').replace(/^approved:\n(?: .*\n)+/m, ''))
}
const MIA = ['--by', 'person:mia@acme.test', '--key-file', 'signing.pem']

export const EXIT_CASES: ExitCase[] = [
  { command: 'init', exit: 0, says: 'an empty folder', args: ['init', 'mine'], reads: 'mine/agent-package.yaml' },
  { command: 'init', exit: 1, says: 'a file that is there', args: ['init'], make: (folder) => writeFileSync(join(folder, 'models.yaml'), 'x'), reads: 'models.yaml is there already' },
  { command: 'init', exit: 2, says: 'a name that cannot be', args: ['init', 'x', '--name', 'Größe'], reads: '"Größe" cannot be the name of a package' },
  { command: 'dev', exit: 0, says: 'a folder in which it never ran', args: ['dev', '--forget'], make: refund, reads: 'There is nothing to delete: "dev" has kept nothing for this folder.' },
  { command: 'dev', exit: 1, says: 'a mistake in its settings', args: ['dev'], make: (folder) => (refund(folder), put(folder, '.nexgile-dev.yaml', 'model: small\n')), reads: /^\.nexgile-dev\.yaml:1:1 wrong_setting model: There is no such setting here\./m },
  { command: 'dev', exit: 2, says: 'no package', args: ['dev'], reads: 'There is no package in .: it has no agent-package.yaml. "nexgile-agents init" makes one.' },
  { command: 'check', exit: 0, says: 'the example package', args: ['check'], make: refund, reads: 'refund 1.0.0: 14 files, no findings.' },
  { command: 'check', exit: 1, says: 'a mistake', args: ['check'], make: broken, reads: /^models\.yaml:2:11 unknown_field models\.main\.size: /m },
  { command: 'check', exit: 2, says: 'no such folder', args: ['check', 'nowhere'], reads: 'There is no folder nowhere.' },
  { command: 'build', exit: 0, says: 'the example package', args: ['build'], make: refund, reads: '.nexgile/refund-1.0.0.tar.gz' },
  { command: 'build', exit: 1, says: 'a mistake', args: ['build'], make: broken, reads: 'models.main.size' },
  { command: 'build', exit: 2, says: 'an archive in the package itself', args: ['build', '--out', 'refund.tar.gz'], make: refund, reads: 'would become a part of the package' },
  { command: 'diff', exit: 0, says: 'a higher limit', args: ['diff', 'before', 'after'], make: higherLimit, reads: 'after/ontology/actions/book-refund.yaml:22:8 riskier action.limit changed in book-refund: max "5000.00" -> "8000.00"' },
  { command: 'diff', exit: 1, says: 'a higher limit that somebody has to look at', args: ['diff', 'before', 'after', '--refuse-riskier'], make: higherLimit, reads: 'A person has to look at this' },
  { command: 'diff', exit: 2, says: 'nothing to compare with', args: ['diff', 'nowhere', 'after'], make: higherLimit, reads: 'There is no folder nowhere.' },
  { command: 'map draft', exit: 0, says: 'one operation of a service', args: ['map', 'draft', '--from-openapi', 'letters.json', '--choose', 'GET /letters/{id}', '--connection', 'post'], make: withService, reads: /^ontology\/reads\/[a-z-]+\.yaml$/m },
  { command: 'map draft', exit: 1, says: 'a source that is no description', args: ['map', 'draft', '--from-openapi', 'models.yaml', '--choose', '*'], make: refund, reads: 'models.yaml: ' },
  { command: 'map draft', exit: 0, says: 'a document that nobody reads yet', args: ['map', 'draft', '--from-document', 'refunds.txt'], make: (folder) => (refund(folder), put(folder, 'refunds.txt', 'The head of finance approves each refund.\n')), reads: /^refunds\.txt {2}about 1 page, 1 paragraph\n1 document\. Nothing was sent/ },
  { command: 'map draft', exit: 1, says: 'a document that is no text', args: ['map', 'draft', '--from-document', 'handbook.pdf'], make: (folder) => (refund(folder), put(folder, 'handbook.pdf', '%PDF-1.7\n')), reads: 'handbook.pdf is a PDF, and this command reads text.' },
  { command: 'map draft', exit: 2, says: 'an address in the place of its variable', args: ['map', 'draft', '--from-sql', 'postgres://mia:hidden-word@127.0.0.1/orders'], make: refund, reads: '--from-sql takes the name of a variable' },
  { command: 'map draft', exit: 3, says: 'a database that lets nobody in', args: ['map', 'draft', '--from-sql', 'ORDERS'], make: refund, env: (database) => ({ ORDERS: database }), reads: 'password authentication failed for user "mia" (28P01). Nothing was written.' },
  { command: 'map draft', exit: 4, says: 'no database there', args: ['map', 'draft', '--from-sql', 'ORDERS'], make: refund, env: () => ({ ORDERS: 'postgres://mia:hidden-word@127.0.0.1:9/orders' }), reads: 'Cannot reach the database: nothing listens there (ECONNREFUSED). Nothing was written.' },
  { command: 'map types', exit: 0, says: 'the example package', args: ['map', 'types', 'refund', '--typescript', 'map.ts'], make: (folder) => refund(join(folder, 'refund')), reads: /^map\.ts\n/ },
  { command: 'map types', exit: 1, says: 'a file of somebody else', args: ['map', 'types', 'refund', '--typescript', 'map.ts'], make: (folder) => (refund(join(folder, 'refund')), put(folder, 'map.ts', 'export {}\n')), reads: 'map.ts is there, and this command has not written it.' },
  { command: 'map types', exit: 2, says: 'no place', args: ['map', 'types'], make: refund, reads: 'Say where the types go' },
  { command: 'map check', exit: 0, says: 'rules on past cases', args: ['map', 'check', '--cases', 'past.csv'], make: withPast(PAST), reads: /^ontology\/rules\/refund-allowed\.yaml passed When a refund is allowed\n {4}cases: .*"allowed" is yes in 1 \(50%\), no in 1 \(50%\)\.\n1 entry checked: 1 passed, 0 failed, 0 not known\.$/m },
  { command: 'map check', exit: 1, says: 'cases for which a rule has no answer', args: ['map', 'check', '--cases', 'past.csv'], make: (folder) => (withPast(PAST)(folder), edit(join(folder, 'ontology/rules/refund-allowed.yaml'), 'more: "5000.00"', 'more: "9000.00"')), reads: 'cases, failed: 1 of 2 past cases gets no answer: no row of its table fits (row 3).' },
  { command: 'map check', exit: 2, says: 'nothing to check with', args: ['map', 'check'], make: refund, reads: 'Say what to check with: --from-sql <variable> for objects, links and numbers, --cases <file> for rules, or both.' },
  { command: 'map check', exit: 2, says: 'several databases, and one without its name', args: ['map', 'check', '--from-sql', 'crm=CRM', '--from-sql', 'ERP'], make: refund, reads: 'Of several databases, each one needs the name that the entries have for it: --from-sql crm=CRM_URL --from-sql erp=ERP_URL.' },
  { command: 'map check', exit: 2, says: 'two databases with one name', args: ['map', 'check', '--from-sql', 'crm=CRM', '--from-sql', 'crm=ERP'], make: refund, env: () => ({ CRM: 'postgres://mia:hidden-word@127.0.0.1:9/crm', ERP: 'postgres://mia:hidden-word@127.0.0.1:9/erp' }), reads: '"crm" stands there twice. Each database has a name of its own.' },
  { command: 'map check', exit: 2, says: 'an address in the place of its variable', args: ['map', 'check', '--from-sql', 'postgres://mia:hidden-word@127.0.0.1:9/orders?sslmode=require'], make: refund, reads: '--from-sql takes the name of a variable' },
  { command: 'map check', exit: 3, says: 'a database that lets nobody in', args: ['map', 'check', '--from-sql', 'ORDERS'], make: withTable, env: (database) => ({ ORDERS: database }), reads: 'password authentication failed for user "mia" (28P01). Nothing was written.' },
  { command: 'map check', exit: 4, says: 'no database there', args: ['map', 'check', '--from-sql', 'ORDERS'], make: withTable, env: () => ({ ORDERS: 'postgres://mia:hidden-word@127.0.0.1:9/orders' }), reads: 'Cannot reach the database: nothing listens there (ECONNREFUSED). Nothing was written.' },
  { command: 'map approve', exit: 0, says: 'one entry', args: ['map', 'approve', 'refund', '--entry', 'object/invoice', ...MIA], typed: ['invoice'], make: toApprove, reads: /^refund\/ontology\/objects\/invoice\.yaml\n1 approved\.\n/ },
  { command: 'map approve', exit: 1, says: 'a public key in place of the private one', args: ['map', 'approve', 'refund', '--entry', 'object/invoice', '--by', 'person:mia@acme.test'], typed: ['signing.pem.pub'], make: toApprove, reads: 'signing.pem.pub: This is no private Ed25519 key.' },
  { command: 'map approve', exit: 2, says: 'no terminal', args: ['map', 'approve', 'refund', ...MIA], make: toApprove, reads: 'Only a person approves, so this command needs a terminal' },
  { command: 'map approve', exit: 130, says: 'Ctrl+C', args: ['map', 'approve', 'refund', '--entry', 'object/invoice', ...MIA], typed: [null], make: toApprove, reads: /^Stopped\.\n$/ },
  { command: 'map approvals', exit: 0, says: 'a map without an approval', args: ['map', 'approvals', 'mine', '--public-key', 'signing.pem.pub'], make: async (folder) => (await keys(folder), cpSync(join(FIXTURES, 'smallest'), join(folder, 'mine'), { recursive: true })), reads: '0 approvals are signed.' },
  { command: 'map approvals', exit: 1, says: 'approvals that nobody has signed', args: ['map', 'approvals', 'refund', '--public-key', 'signing.pem.pub'], make: signable, reads: /^refund\/ontology\/objects\/invoice\.yaml not_(signed|approved) approved: /m },
  { command: 'map approvals', exit: 2, says: 'no key', args: ['map', 'approvals', 'refund'], make: signable, reads: 'Give at least one key that you trust' },
  { command: 'test', exit: 0, says: 'only their names', args: ['test', '--list', '--only', 'workflow:refund'], make: refund, reads: /^small-refund {2}workflow:refund {2}/m },
  { command: 'test', exit: 1, says: 'a system that is not there for tests', args: ['test'], make: refund, reads: 'Tests never touch a system that is not marked as one for tests. .nexgile-dev.yaml has to say this about "ledgerly"' },
  { command: 'test', exit: 2, says: 'a number that is none', args: ['test', '--runs', '0'], make: refund, reads: '--runs is a number from 1 to 100.' },
  { command: 'test', exit: 2, says: 'a day that is none', args: ['test', '--at', '2027-02-29'], make: refund, reads: '--at is a day, or a day with its time and time zone. There is no day 2027-02-29 in the calendar.' },
  { command: 'test', exit: 2, says: 'a time without its zone', args: ['test', '--at', '2028-02-29T23:58'], make: refund, reads: 'Say the time zone too: "2028-02-29T23:58Z" for UTC' },
  { command: 'test', exit: 2, says: 'another day for a release', args: ['test', '--at', '2028-02-29', '--report', '../refund.json'], make: refund, reads: '--at does not go together with --report or --before' },
  { command: 'test', exit: 130, says: 'Ctrl+C', args: ['test', '--program', '.runtime.ts', '--database', 'ORDERS', '--report', '../refund.json'], make: forTests, env: (database) => ({ ORDERS: database, ANTHROPIC_API_KEY: 'hidden-word' }), interrupted: true, reads: 'Stopped, before every test was over. No report is written.' },
  { command: 'tests make', exit: 0, says: 'the example package', args: ['tests', 'make'], make: refund, reads: /^tests\/refund-allowed-[0-9a-f]{10}\.yaml new refund-allowed: amount 5000\.01, status paid$/m },
  { command: 'tests make', exit: 1, says: 'a build server, and nobody has made the tests', args: ['tests', 'make', '--check'], make: refund, reads: 'Nothing was written, because --check is there.' },
  { command: 'tests make', exit: 2, says: 'a rule that is not there', args: ['tests', 'make', '--only', 'rule:gone'], make: refund, reads: 'There is no rule:gone in this package. There are: rule:refund-allowed, action:book-refund.' },
  { command: 'documents move', exit: 0, says: 'the example package with a handbook', args: ['documents', 'move', '--base', 'shop-rules'], make: helpdesk, runtime: 'good', reads: /^connections\.yaml changed: the connection "handbook" leads to the knowledge base "shop-rules"\.$/m },
  { command: 'documents move', exit: 1, says: 'a package without documents', args: ['documents', 'move', '--base', 'shop-rules'], make: refund, reads: 'No connection of this package leads to its own documents ("kind: documents" in connections.yaml), so there is nothing to move.' },
  { command: 'documents move', exit: 2, says: 'no base', args: ['documents', 'move'], make: helpdesk, reads: 'Say which knowledge base: --base refund-rules.' },
  { command: 'documents move', exit: 3, says: 'a role that may not', args: ['documents', 'move', '--base', 'shop-rules'], make: helpdesk, runtime: 'forbids', reads: 'This needs the role operator in this area.' },
  { command: 'documents move', exit: 4, says: 'its database is away', args: ['documents', 'move', '--base', 'shop-rules'], make: helpdesk, runtime: 'busy', reads: 'The Runtime cannot reach its database now.' },
  { command: 'keygen', exit: 0, says: 'a new pair', args: ['keygen', 'keys/mine.pem'], reads: /^keys\/mine\.pem\nkeys\/mine\.pem\.pub\n/ },
  { command: 'keygen', exit: 1, says: 'a key that is there', args: ['keygen', 'signing.pem'], make: keys, reads: 'signing.pem is there already. A key is never replaced' },
  { command: 'keygen', exit: 2, says: 'no place', args: ['keygen'], reads: 'Say where the private key goes' },
  { command: 'sign', exit: 0, says: 'the example package', args: ['sign', 'refund', '--released-by', 'person:mia@acme.test', '--key-file', 'signing.pem'], make: signable, reads: 'refund/.nexgile/refund-1.0.0.release.tar.gz' },
  { command: 'sign', exit: 1, says: 'a public key in place of the private one', args: ['sign', 'refund', '--released-by', 'person:mia@acme.test', '--key-file', 'signing.pem.pub'], make: signable, reads: 'signing.pem.pub: This is no private Ed25519 key.' },
  { command: 'sign', exit: 2, says: 'no key', args: ['sign', 'refund', '--released-by', 'person:mia@acme.test'], make: signable, reads: 'Give the private key: --key-file <file>, or its text in the variable NEXGILE_SIGNING_KEY.' },
  { command: 'verify', exit: 0, says: 'a release', args: ['verify', 'refund.release.tar.gz', '--public-key', 'signing.pem.pub'], make: released, reads: 'refund 1.0.0, released by person:mia@acme.test at ' },
  { command: 'verify', exit: 1, says: 'the key of somebody else', args: ['verify', 'refund.release.tar.gz', '--public-key', 'other.pem.pub'], make: released, reads: 'refund.release.tar.gz is refused (unknown_key).' },
  { command: 'verify', exit: 2, says: 'no key', args: ['verify', 'refund.release.tar.gz'], make: released, reads: 'Give at least one key that you trust' },
  { command: 'install', exit: 0, says: 'a release', args: ['install', 'refund.release.tar.gz'], make: released, runtime: 'good', reads: 'refund 1.2.0 is installed in Finance. New runs do not take it yet.' },
  { command: 'install', exit: 1, says: 'a file that is no release', args: ['install', 'signing.pem.pub'], make: keys, runtime: 'good', reads: 'This file is no release.' },
  { command: 'install', exit: 2, says: 'no such file', args: ['install', 'nothing.tar.gz'], runtime: 'good', reads: 'There is no file nothing.tar.gz.' },
  { command: 'install', exit: 3, says: 'a role that may not', args: ['install', 'refund.release.tar.gz'], make: released, runtime: 'forbids', reads: 'This needs the role operator in this area.' },
  { command: 'install', exit: 4, says: 'its database is away', args: ['install', 'refund.release.tar.gz'], make: released, runtime: 'busy', reads: 'The Runtime cannot reach its database now.' },
  { command: 'activate', exit: 0, says: 'a new version', args: ['activate', 'refund@1.2.0', '--reason', 'Lower limit'], runtime: 'good', reads: /^refund 1\.2\.0 is active in Finance\. 2 open runs of 1\.1\.0 stay with it\.\nTo step back: nexgile-agents activate refund@1\.1\.0 --reason <why>\n$/ },
  { command: 'activate', exit: 1, says: 'a version that nobody has installed', args: ['activate', 'refund@1.3.0', '--reason', 'Lower limit'], runtime: 'good', reads: 'There is no refund@1.3.0 in Finance. Installed there: 1.2.0, 1.1.0 (active), 1.0.0.' },
  { command: 'activate', exit: 2, says: 'no reason', args: ['activate', 'refund@1.2.0'], runtime: 'good', reads: 'Say why: --reason <text>.' },
  { command: 'activate', exit: 3, says: 'a role that may not', args: ['activate', 'refund@1.2.0', '--reason', 'Lower limit'], runtime: 'forbids', reads: 'This needs the role operator in this area.' },
  { command: 'activate', exit: 4, says: 'its database is away', args: ['activate', 'refund@1.2.0', '--reason', 'Lower limit'], runtime: 'busy', reads: 'The Runtime cannot reach its database now.' },
  { command: 'releases', exit: 0, says: 'the newest', args: ['releases', 'refund'], runtime: 'good', reads: /^0199\S+0 {2}refund@1\.2\.0 {2}installed {2}0 open runs {2}2026-12-24T06:00:00Z {2}Finance\n0199\S+1 {2}refund@1\.1\.0 {2}active {5}2 open runs/ },
  { command: 'releases', exit: 1, says: 'an older Runtime', args: ['releases'], runtime: 'older', reads: 'does not know what this command asks for' },
  { command: 'releases', exit: 2, says: 'a number that is too high', args: ['releases', '--limit', '201'], runtime: 'good', reads: '--limit is a number from 1 to 200.' },
  { command: 'releases', exit: 3, says: 'a role that may not', args: ['releases'], runtime: 'forbids', reads: 'This needs the role operator in this area.' },
  { command: 'releases', exit: 4, says: 'its database is away', args: ['releases'], runtime: 'busy', reads: 'The Runtime cannot reach its database now.' },
  { command: 'stop', exit: 0, says: 'a workflow', args: ['stop', 'workflow', 'refund', '--reason', 'Wrong rule'], runtime: 'good', reads: 'Stopped in Finance: workflow refund. Nothing new of it begins, and what waits goes on when the stop is taken away. It covers 7 open runs.' },
  { command: 'stop', exit: 1, says: 'no such run', args: ['stop', 'run', 'none', '--reason', 'Wrong rule'], runtime: 'good', reads: 'There is no such run in this area.' },
  { command: 'stop', exit: 2, says: 'something that nobody can stop', args: ['stop', 'time', 'now', '--reason', 'Late'], runtime: 'good', reads: 'where <what> is one of run, agent, workflow, tool, connection, model, area.' },
  { command: 'stop', exit: 3, says: 'a role that may not', args: ['stop', 'area', '--reason', 'Wrong rule'], runtime: 'forbids', reads: 'This needs the role operator in this area.' },
  { command: 'stop', exit: 4, says: 'its database is away', args: ['stop', 'area', '--reason', 'Wrong rule'], runtime: 'busy', reads: 'The Runtime cannot reach its database now.' },
  { command: 'stops', exit: 0, says: 'one that holds', args: ['stops'], runtime: 'good', reads: `${STOP}  pause  tool book-refund  2026-12-25T05:00:00Z  1 run waiting  Mia  Odd\\namounts` },
  { command: 'stops', exit: 1, says: 'an older Runtime', args: ['stops'], runtime: 'older', reads: 'does not know what this command asks for' },
  { command: 'stops', exit: 2, says: 'a word too many', args: ['stops', 'now'], runtime: 'good', reads: '"stops" takes nothing after its name' },
  { command: 'stops', exit: 3, says: 'a role that may not', args: ['stops'], runtime: 'forbids', reads: 'This needs the role operator in this area.' },
  { command: 'stops', exit: 4, says: 'its database is away', args: ['stops'], runtime: 'busy', reads: 'The Runtime cannot reach its database now.' },
  { command: 'stops lift', exit: 0, says: 'one that holds', args: ['stops', 'lift', STOP, '--reason', 'Repaired'], runtime: 'good', reads: 'The stop is taken away in Finance.' },
  { command: 'stops lift', exit: 1, says: 'no such stop', args: ['stops', 'lift', RUN, '--reason', 'Repaired'], runtime: 'good', reads: 'There is no such stop in this area.' },
  { command: 'stops lift', exit: 2, says: 'no reason', args: ['stops', 'lift', STOP], runtime: 'good', reads: 'Say why it may go on: --reason <text>.' },
  { command: 'stops lift', exit: 3, says: 'a role that may not', args: ['stops', 'lift', STOP, '--reason', 'Repaired'], runtime: 'forbids', reads: 'This needs the role operator in this area.' },
  { command: 'stops lift', exit: 4, says: 'its database is away', args: ['stops', 'lift', STOP, '--reason', 'Repaired'], runtime: 'busy', reads: 'The Runtime cannot reach its database now.' },
  { command: 'runs', exit: 0, says: 'one that waits', args: ['runs'], runtime: 'good', reads: `${RUN}  waiting  INV-1` },
  { command: 'runs', exit: 1, says: 'no such run', args: ['runs', 'none'], runtime: 'good', reads: 'There is no such run in this area.' },
  { command: 'runs', exit: 2, says: 'no Runtime', args: ['runs'], reads: 'Say which Runtime: --runtime' },
  { command: 'runs', exit: 3, says: 'a role that may not', args: ['runs'], runtime: 'forbids', reads: 'This needs the role operator in this area.' },
  { command: 'runs', exit: 4, says: 'its database is away', args: ['runs'], runtime: 'busy', reads: 'The Runtime cannot reach its database now.' },
  { command: 'check-server', exit: 0, says: 'the example server', args: ['check-server'], company: startExample, env: () => ({ NEXGILE_CHECK_SECRET: CHECK_SECRET }), reads: 'The server answers as it should. Its slowest answer took ' },
  { command: 'check-server', exit: 1, says: 'a server that looks at no signature', args: ['check-server'], company: () => startCompany(() => ({ decision: 'go_on' })), env: () => ({ NEXGILE_CHECK_SECRET: CHECK_SECRET }), reads: /^WRONG {2}a request without a signature .*\n[\s\S]*\n4 of 14 answers are wrong\.$/m },
  { command: 'check-server', exit: 2, says: 'no secret', args: ['check-server', 'http://127.0.0.1:9/'], reads: 'Give the secret with which the Runtime signs' },
  { command: 'check-server', exit: 4, says: 'nobody there', args: ['check-server', 'http://127.0.0.1:9/'], env: () => ({ NEXGILE_CHECK_SECRET: CHECK_SECRET }), reads: 'Cannot reach the server' },
  { command: 'check-memory', exit: 0, says: 'the example of the guide', args: ['check-memory'], company: () => startMemory(EXAMPLE_IN_TYPESCRIPT), env: () => ({ NEXGILE_MEMORY_KEY: MEMORY_KEY }), reads: 'The service does what it should. Its slowest answer took ' },
  { command: 'check-memory', exit: 1, says: 'a service that takes any key', args: ['check-memory'], company: () => startMemory(changed(EXAMPLE_IN_TYPESCRIPT, ...MISTAKES[0]!.changes)), env: () => ({ NEXGILE_MEMORY_KEY: MEMORY_KEY }), reads: /^wrong key +WRONG: answers 200 to "read", must be 401\n[\s\S]*\n2 things are wrong\. No area can use the service like this\.$/m },
  { command: 'check-memory', exit: 2, says: 'no key', args: ['check-memory', 'http://127.0.0.1:9/'], reads: 'Give the key with which the Runtime signs in' },
  { command: 'check-memory', exit: 4, says: 'nobody there', args: ['check-memory', 'http://127.0.0.1:9/'], env: () => ({ NEXGILE_MEMORY_KEY: MEMORY_KEY }), reads: 'Cannot reach the service' },
  { command: 'version', exit: 0, says: 'the version', args: ['version'], reads: 'nexgile.agents/v1' },
  { command: 'version', exit: 2, says: 'a word too many', args: ['version', 'x'], reads: '"version" takes nothing after its name' },
]
