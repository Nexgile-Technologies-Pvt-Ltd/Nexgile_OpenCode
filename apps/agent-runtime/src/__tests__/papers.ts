/** The package `papers` whose functions of an action worker get files and make some (FIL-5): a step of the kind `code`, a read, and an action. */
import { createHash } from 'node:crypto'
import { type CallFile, type CallFiles, defineFunction, type WorkerFunction } from '@nexgile/adk/worker'

const APPROVED = 'state: approved\nsource: { kind: code, ref: papers }\nowner: role:shop-lead\nvalid: { from: 2026-01-01, until: null }\n'
const [TEXT, FILE] = ['{ type: string, maxLength: 200 }', '{ type: string, format: file }']
export const PAPERS_FILES: Record<string, string> = {
  'connections.yaml': 'connections:\n  papers: { kind: worker, access: itself }\n',
  'policies/all.cedar': 'permit (principal, action, resource);\n',
  'tests/comes-back.yaml': 'id: comes-back\ntitle: A letter\nworkflow: stamps\ninput: { ref: L-1, letter: { name: letter.txt, text: Dear all } }\nmust: true\nexpect: { result: taken }\n',
  'ontology/objects/paper.yaml': `id: paper\ntitle: Paper\ndescription: A paper of a case.\nkey: [ref]\nfields:\n  ref: { type: string }\n${APPROVED}`,
  'ontology/reads/count-pages.yaml': `id: count-pages
title: Count the pages of a letter
connection: papers
call: { function: countPages, version: "1" }
input: { type: object, properties: { letter: ${FILE} }, required: [letter] }
output: { type: object, properties: { pages: { type: integer }, cover: ${FILE} }, required: [pages, cover] }
${APPROVED}`,
  'ontology/reads/find-paper.yaml': `id: find-paper
title: Look whether a paper is filed
connection: papers
call: { function: findPaper, version: "1" }
input: { type: object, properties: { ref: ${TEXT} }, required: [ref] }
output: { type: object, properties: { state: { type: string, enum: [none, filed] } }, required: [state] }
${APPROVED}`,
  'ontology/actions/file-paper.yaml': `id: file-paper
title: File a paper
object: paper
connection: papers
call: { function: filePaper, version: "1" }
input: { type: object, properties: { ref: ${TEXT}, paper: ${FILE} }, required: [ref, paper] }
output: { type: object, properties: { receipt: ${FILE} }, required: [receipt] }
effect: final
undo: null
key: ["\${input.ref}"]
key_sent_as: none
check: { read: find-paper, with: { ref: "\${input.ref}" }, expect: "\${output.state} == 'filed'", late: 2s }
limit: { count_of: actions, max: 100, per: day, for: area }
approval: { when: never, reason: "It is a paper of ours." }
${APPROVED}`,
}
const STEPS = {
  stamp: `{ id: stamp, title: Stamp it, kind: code, connection: papers, function: stamp, version: "1", with: { letter: "\${input.letter}" }, output: { type: object, properties: { stamped: ${FILE}, same: ${FILE} }, required: [stamped, same] }, timeout: 1m }`,
  pages: '{ id: pages, title: Count its pages, kind: read, read: count-pages, with: { letter: "${input.letter}" } }',
  file: '{ id: file, title: File it, kind: action, action: file-paper, with: { ref: "${input.ref}", paper: "${input.letter}" }, on_failure: stop }',
}
export const papersWorkflow = (id: string, steps: ReadonlyArray<keyof typeof STEPS>, output: string) => ({
  [`workflows/${id}.yaml`]: `id: ${id}
title: A letter
time_zone: Europe/Berlin
case: { key: "\${input.ref}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { ref: ${TEXT}, letter: ${FILE} }, required: [ref, letter] }
steps:
${steps.map((step) => `  - ${STEPS[step]}\n`).join('')}  - { id: done, title: Done, kind: end, result: taken }
output: ${output}
deadline: 1d
`,
})

/** What each function got, and what it gave. */
export interface Papers {
  got: Array<{ by: string } & CallFile>
  gave: Map<string, Uint8Array>
  /** What the stamp gives in place of a file that it has stamped. */
  instead: ((files: CallFiles) => Promise<string>) | null
  functions: WorkerFunction[]
}
export const digestOf = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
export const letterOf = (text: string, size = 0): Uint8Array => Buffer.from(`${text}\n${'Kind regards. '.repeat(Math.ceil(size / 14))}`)

export function papersFunctions(): Papers {
  const filed = new Set<string>()
  const papers: Papers = { got: [], gave: new Map(), instead: null, functions: [] }
  const { got, gave } = papers
  const make = (what: string, text: string): Uint8Array => {
    const bytes = letterOf(`${what} ${text}`)
    gave.set(what, bytes)
    return bytes
  }
  papers.functions = [
    defineFunction({
      name: 'stamp', version: '1', kind: 'read', input: { letter: 'file' }, output: { stamped: 'file', same: 'file' },
      run: async (input, { files, run }) => {
        const file = await files.read(input.letter)
        got.push({ by: 'stamp', ...file })
        // one of its own, and the one that it got as it is
        return { stamped: papers.instead ? await papers.instead(files) : await files.give({ name: `Gestempelt – ${file.name}`, type: 'application/x-whatever', bytes: make('stamp', run) }), same: input.letter }
      },
    }),
    defineFunction({
      name: 'countPages', version: '1', kind: 'read', input: { letter: 'file' }, output: { pages: 'integer', cover: 'file' },
      run: async (input, { files, run }) => {
        got.push({ by: 'countPages', ...(await files.read(input.letter)) })
        return { pages: 1, cover: await files.give({ name: 'cover.txt', bytes: make('cover', run) }) }
      },
    }),
    defineFunction({ name: 'findPaper', version: '1', kind: 'read', input: { ref: 'text' }, output: { state: 'text' }, run: ({ ref }) => ({ state: filed.has(ref) ? 'filed' : 'none' }) }),
    defineFunction({
      name: 'filePaper', version: '1', kind: 'action', input: { ref: 'text', paper: 'file' }, output: { receipt: 'file' },
      run: async ({ ref, paper }, { files }) => {
        got.push({ by: 'filePaper', ...(await files.read(paper)) })
        filed.add(ref)
        return { receipt: await files.give({ name: 'receipt.txt', bytes: make('receipt', ref) }) }
      },
    }),
  ]
  return papers
}
