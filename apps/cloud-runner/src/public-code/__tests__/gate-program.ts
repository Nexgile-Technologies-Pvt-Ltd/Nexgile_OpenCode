/**
 * The gate before a pull request as a process of its own, so that a test can kill it (platform-api's `public-code-killed.integration.ts`): the runner's own
 * reading of a branch and its own calls, against a real platform-api. Only the Git server is left out. Prints `{ "refusal": … }`.
 *
 * `bun gate-program.ts <folder of the repository> <id of the repository> <address of the internal API>`, with the runner's token in `TOKEN`.
 */
import { createPlatformApi } from '../../platform-api.ts'
import { createPublicCodeConnection } from '../connection.ts'
import { createPublicCodeCheck } from '../index.ts'

const [folder, id, baseUrl] = process.argv.slice(2) as [string, string, string]
const api = createPlatformApi({ baseUrl, retries: 1, timeoutMs: 20_000, backoffMs: 50 })
const service = createPublicCodeCheck({
  connection: createPublicCodeConnection({ api, checkApi: api, token: () => process.env.TOKEN! }),
  isOn: () => true,
  repositoryAt: async () => ({ id, top: folder, defaultBranch: 'main' }),
  pullRequestOf: async () => undefined,
  keepSection: async () => {},
  isThread: () => true,
})
console.log('READY')
const refusal = await service.gate({ sessionId: 'thread', workingDirectory: folder, what: 'opens', command: 'gh pr create --fill' })
service.stop()
console.log(JSON.stringify({ refusal: refusal ?? null }))
