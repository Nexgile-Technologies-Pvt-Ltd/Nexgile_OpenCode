/**
 * RPO-3.3 (#972): what a runner clones, pushes and opens pull requests with at Azure DevOps.
 *
 * A service principal's connection hands out the access token that Microsoft Entra ID gives it, which ends within about an
 * hour: the client secret or the certificate never leaves this service. A connection with a personal access token has only
 * that token to give. The sign-in is a call to Microsoft, so it is made between two transactions: what the connections sign
 * in with is read first, then each signs in, and `token-credentials.ts` writes the audit row with what came back.
 *
 * What did not work stays with its connection: the others of the workspace still get theirs.
 */
import { rulesOf, type GitTokenDeps } from '../connections.ts'
import { GitTokenUnavailableError } from '../token-credentials.ts'
import { credentialOf, tokenOf } from '../token-store.ts'
import { PATIENCE_REQUEST_MS } from './api.ts'
import { azureApi, azureProblem } from './connection.ts'
import { checkCredential, credentialOfStored } from './entra.ts'

export interface AzureRunnerToken {
  token: string
  /** Epoch ms when it ends; null when nothing says so (a personal access token without a day). */
  expiresAt: number | null
  /** How a REST call sends it (`GitTokenCredential.authScheme`). */
  authScheme: 'basic' | 'bearer'
}

/** The token of each connection of Azure DevOps, or why there is none; nothing for a connection that is gone. */
export async function azureRunnerTokens(
  deps: GitTokenDeps,
  orgId: string,
  installationIds: readonly string[],
): Promise<Map<string, AzureRunnerToken | GitTokenUnavailableError>> {
  const out = new Map<string, AzureRunnerToken | GitTokenUnavailableError>()
  if (installationIds.length === 0) return out
  if (deps.azureEnabled && !deps.azureEnabled(orgId)) {
    for (const id of installationIds) out.set(id, new GitTokenUnavailableError('Azure DevOps is turned off for now.', 'turned_off'))
    return out
  }
  const stored = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const rows: Array<{ id: string; credential: NonNullable<Awaited<ReturnType<typeof credentialOf>>>; secret: string }> = []
      for (const id of installationIds) {
        const credential = await credentialOf(tx, id)
        // `tokenCredential` says what is wrong with a credential that is not valid
        if (!credential || credential.state !== 'valid') continue
        const secret = await tokenOf(tx, deps.decryptForOrg, id)
        if (secret) rows.push({ id, credential, secret })
      }
      return rows
    },
    { name: 'git_tokens.azure_runner_read' },
  )
  await Promise.all(
    stored.map(async ({ id, credential, secret }) => {
      const signIn = credentialOfStored(credential, secret)
      if ('token' in signIn) {
        out.set(id, { token: signIn.token, expiresAt: credential.tokenExpiresAt?.getTime() ?? null, authScheme: 'basic' })
        return
      }
      try {
        checkCredential(signIn, deps.now())
        const { authorization, endsAt } = await azureApi(deps, rulesOf(deps), credential.baseUrl, signIn, PATIENCE_REQUEST_MS).signIn()
        out.set(id, { token: authorization.replace(/^Bearer /, ''), expiresAt: endsAt, authScheme: 'bearer' })
      } catch (err) {
        const problem = azureProblem(err)
        if (!problem) throw err
        // a refusal is the daily check's to record; here the repositories fail with what an owner or admin can do
        out.set(
          id,
          problem.refused
            ? new GitTokenUnavailableError(`Azure DevOps did not take the sign-in of the connection to ${credential.baseUrl.replace(/^https:\/\//, '')}: an owner or admin must replace it.`)
            : new GitTokenUnavailableError('Microsoft Entra ID did not answer the sign-in of the Azure DevOps connection. Try again in a minute.', 'unreachable'),
        )
      }
    }),
  )
  return out
}
