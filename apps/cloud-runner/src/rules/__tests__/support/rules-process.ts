/**
 * A runner's part for the sets of rules as a program of its own, for `killed.test.ts`: it says what it holds after its start while the platform is away, then
 * follows one heartbeat after the other until somebody kills it. Arguments: the address of the made-up platform, the file, the workspace, the issuer, its keys.
 */
import { createLocalJWKSet } from 'jose'
import { WorkspaceRules } from '../../index.ts'

const [platform, file, workspaceId, issuer, jwks] = process.argv.slice(2) as [string, string, string, string, string]
const keys = createLocalJWKSet(JSON.parse(jwks) as Parameters<typeof createLocalJWKSet>[0])
let isAway = true
const rules = new WorkspaceRules({
  api: {
    call: async ({ method, body, schema }) => {
      if (isAway) throw new Error('GET rules: network')
      const answer = await fetch(platform, { method, ...(body !== undefined && { body: JSON.stringify(body) }) })
      return method === 'GET' ? schema!.parse(await answer.json()) : (undefined as never)
    },
  },
  token: () => 'nrs_x', file, workspaceId, issuer, startWaitMs: 50, repositories: () => [], comesFrom: () => [], changed: () => {},
  keys: { keySet: async () => keys, refetchForUnknownKid: async () => null },
})
await rules.begin('unknown')
process.stdout.write(`${JSON.stringify(rules.ofWork([]))}\n`)
isAway = false
for (;;) await rules.onHeartbeat(await (await fetch(`${platform}/version`)).text())
