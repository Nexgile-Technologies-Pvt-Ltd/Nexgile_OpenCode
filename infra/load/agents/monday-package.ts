/** What runs on the Monday of a large company (END-4, #2214): the package of A7, whose orders pay money back, and whose helper reads the handbook. */
import { AREA_PARTS } from '@nexgile/agent-spec/parts'
import { everythingFiles } from './everything.ts'
import { TABLE, type CompanyBase } from './company-base.ts'
import { VECTOR_SIZE } from './company.ts'
import type { ObjectStore } from './object-store.ts'

/** The knowledge base whose parts lie in the store of the company. */
export const BASE = 'handbook'
/** The area beside it, which has nothing. */
export const EMPTY_AREA = 'sales'

const FILES: Record<string, string> = {
  // 50 of them in a second. Each books money once: so the finance system can count what the Runtime did
  'workflows/order.yaml': `id: order
title: Pay back what the shop sends
time_zone: Europe/Berlin
case: { key: "\${input.order}", keep: 30d }
triggers: [{ id: from-shop, kind: event, proof: signature }, { id: by-program, kind: api }]
input: { type: object, properties: { order: { type: string, maxLength: 200 } }, required: [order] }
steps:
  - id: pay
    title: Pay it back
    kind: action
    action: book-refund
    with: { invoiceId: "\${input.order}", amount: "40.00" }
    on_failure:
      steps:
        - { id: not-paid, title: It was not paid, kind: end, result: not-paid, message: Nothing was paid back. }
      then: stop
  - { id: paid, title: It is paid, kind: end, result: paid, message: The money is paid back. }
deadline: 2d
`,
  'connections.yaml': `connections:
  ledger: { kind: http, title: The finance system, access: itself }
  archive: { kind: http, title: An old system that can be slow, access: itself }
  handbook: { kind: knowledge, base: ${BASE}, title: The handbook of the company, access: itself }
`,
  'ontology/reads/find-rules.yaml': `id: find-rules
title: What the handbook says
connection: handbook
use: explain
call: { search: "\${input.question}", by: both, limit: 5 }
input: { type: object, properties: { question: { type: string, maxLength: 500 } }, required: [question] }
output:
  type: array
  maxItems: 5
  items: { type: object, properties: { title: { type: string }, text: { type: string } }, required: [title, text] }
state: approved
source: { kind: document, ref: finance-rules.pdf }
owner: role:finance-head
valid: { from: 2026-01-01, until: null }
`,
}

/** The files of A7 with these in their place, and a helper that looks into the handbook before it answers. */
export function mondayFiles(): Map<string, Uint8Array> {
  const files = everythingFiles()
  for (const [path, text] of Object.entries(FILES)) files.set(path, new TextEncoder().encode(text))
  const helper = new TextDecoder().decode(files.get('agents/helper.yaml')!)
  const changed = helper.replace('tools: [read:get-invoice]', 'tools: [read:find-rules, read:get-invoice]').replace('max_turns: 100, budget: { money: { amount: "5.00"', 'max_turns: 1000, budget: { money: { amount: "100.00"')
  if (!changed.includes('find-rules') || !changed.includes('max_turns: 1000')) throw new Error('The helper of the load test has another form.')
  files.set('agents/helper.yaml', new TextEncoder().encode(changed))
  return files
}

/** What an area takes that says nothing about it. */
export const USUAL_FILE = 50 * 2 ** 20

export interface Around {
  /** Address of the object store, with the bucket that is there and its key in the environment. */
  objects: Pick<ObjectStore, 'address' | 'bucket'>
  boxes: string
  studio: string
  index: Pick<CompanyBase, 'host' | 'port' | 'user'>
  /** Where this program listens for gRPC. In a company something in front of it encrypts, and here nothing leaves the machine. */
  grpcPort: number
  /** The parts of the area. Without them all that there are. */
  parts?: readonly string[]
  /** The largest file that comes in, in bytes. More than an area takes that says nothing is in its settings, and only a version with STP-7 (#2175) knows them. */
  largestFile?: number
  /** So many seconds a model may take a question and say nothing before it is asked again. */
  modelWithin?: number
}

/** The settings of the installation with every part on, and with everything around the Runtime at an address of its own that can be cut. */
export const mondaySettings =
  ({ objects, boxes, studio, index, grpcPort, parts = Object.keys(AREA_PARTS), largestFile = 0, modelWithin = 30 }: Around) =>
  (settings: string): string => {
    const changed = (text: string, from: string | RegExp, to: string): string => {
      const next = text.replace(from, to)
      if (next === text) throw new Error(`The settings of the load test have no ${from}`)
      return next
    }
    let text = changed(settings, 'objects: { folder: ./objects }', `objects: { s3: { bucket: ${objects.bucket}, region: us-east-1, endpoint: "${objects.address}", accessKeyId: { env: LOAD_S3_ID }, secretAccessKey: { env: LOAD_S3_KEY } } }`)
    text = changed(text, '    name: Finance\n', `$&    features: [${parts.join(', ')}]\n${largestFile > USUAL_FILE ? `    fileSizes: { file: ${Math.ceil(largestFile / 2 ** 20)}, start: 500 }\n` : ''}`)
    text = changed(
      text,
      /^( {6})ledger:/m,
      `$1index-${BASE}: { kind: index, secret: { env: LOAD_INDEX }, settings: { base: ${BASE}, use: read, store: pgvector, host: "${index.host}", port: ${index.port}, database: postgres, user: ${index.user}, sign_in: password, tls: off, index: ${TABLE}, fields: { text: content, vector: embedding, title: title, rights: groups }, rights: groups, everybody: everybody } }\n$&`,
    )
    // a model that takes a question and says nothing is asked again, or the next one is, before somebody who waits has gone
    text = changed(text, /^( {4}fixed: \{ kind: openai-compatible,)/m, `$1 firstAnswerWithin: ${modelWithin},`)
    // nobody judges their own work, so the judge is another model
    text = changed(text, /^( {6})main: (\{.*?model: made-up)(.*\})$/m, `$&\n$1judge: $2-judge$3\n$1embedding: { connection: fixed, model: made-up, dimensions: ${VECTOR_SIZE} }`)
    return `${text}  ${EMPTY_AREA}:\n    name: Sales\n    timeZone: Europe/Berlin\n    roles: { administrator: { people: [otto@acme.test] }, operator: { people: [otto@acme.test] } }\nboxes: { address: "${boxes}", key: { env: LOAD_BOXES } }\nstudio: { address: "${studio}" }\ngrpc: { listen: "127.0.0.1:${grpcPort}", tls: in_front }\n`
  }
