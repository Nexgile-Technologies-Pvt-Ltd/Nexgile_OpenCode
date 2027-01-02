/** With the program that `openapi-generator -g typescript-fetch` makes of the description. */
import { Configuration, FilesApi, ResponseError, RunsApi } from './made/index.ts'

const { NEXGILE_ADDRESS: basePath, NEXGILE_ACCESS_KEY: accessToken, ORDER: order } = process.env
const settings = new Configuration({ basePath, accessToken })
const [runs, files] = [new RunsApi(settings), new FilesApi(settings)]

const begun = await runs.runsStart({ area: 'finance', workflow: 'asks', runsStartRequest: { _package: 'client-tests', input: { order } } })
console.log('begun', begun.runId)

const look = async (run: string) => await runs.runsGet({ area: 'finance', run })
let run = await look(begun.runId)
while (run.state !== 'done') {
  await new Promise((done) => setTimeout(done, 200))
  run = await look(begun.runId)
}

const listed: string[] = []
for (let before: string | undefined; ; ) {
  const page = await runs.runsList({ area: 'finance', limit: 2, before })
  listed.push(...page.runs.map(({ id }) => id))
  if (page.next === null) break
  before = page.next
}

const sent = Uint8Array.from({ length: 102_400 }, (_, at) => at % 256)
const file = await files.filesBegin({ area: 'finance', name: 'Größe 1.bin', body: new Blob([sent]) })
const taken = await files.filesContent({ area: 'finance', file: file.id })

const refused = await look('00000000-0000-4000-8000-000000000000').then(() => null, async (error: unknown) => (error instanceof ResponseError ? (await error.response.json()).error.code : String(error)))
console.log(JSON.stringify({ state: run.state, listed, file: file.name, same: Buffer.compare(await taken.bytes(), sent) === 0, refused }))
