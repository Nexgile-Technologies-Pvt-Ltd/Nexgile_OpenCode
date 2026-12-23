/**
 * Which model gets what an agent reads (SRC-15): the organisation's AI connection that an answer or a job runs on, as the rule
 * "Only with these AI connections" names it.
 */
import { NEXGILE_MODEL, UNKNOWN_MODEL, type ModelReader, type OrgTx } from '@nexgile/db'
import { ORG_CONNECTION_SLUG_PREFIX } from '@nexgile/platform-client'
import { HOSTED_RUNNER_SLUG } from '../../modules/ai-settings/hosted-model.ts'
import { readAiPolicy } from '../../modules/ai-settings/service.ts'
import { keptAmong } from './kept.ts'

/**
 * `named`: the connection as the runner is told it (`llmConnection`); undefined: the workspace's default, which is the
 * organisation's. One that is neither the organisation's nor Nexgile's is unknown: it gets what every model may get.
 */
export async function modelOfConnection(tx: OrgTx, named: string | undefined): Promise<ModelReader> {
  if (named === HOSTED_RUNNER_SLUG) return NEXGILE_MODEL
  const slug = named === undefined ? (await readAiPolicy(tx)).defaultConnectionSlug : named.startsWith(ORG_CONNECTION_SLUG_PREFIX) ? named.slice(ORG_CONNECTION_SLUG_PREFIX.length) : null
  if (slug === null) return UNKNOWN_MODEL
  const [row] = await tx.named('knowledge.labels.model')<{ id: string }>`select id::text as id from org_ai_connections where org_id = ${tx.orgId} and slug = ${slug}`
  return (row?.id as ModelReader | undefined) ?? UNKNOWN_MODEL
}

/**
 * The connection that the organisation's jobs run on as its settings are now, for what is planned ahead of a job: the default
 * one, or Nexgile's own model where there is none.
 */
export const modelOfJobs = async (tx: OrgTx): Promise<ModelReader> =>
  modelOfConnection(tx, (await readAiPolicy(tx)).defaultConnectionSlug === null ? HOSTED_RUNNER_SLUG : undefined)

/** Whether a label keeps this file from the agent's jobs, which run on the workspace's default connection or on Nexgile's own model. */
export async function isKeptFromJobs(tx: OrgTx, fileId: string, onHostedModel: boolean): Promise<boolean> {
  const model = await modelOfConnection(tx, onHostedModel ? HOSTED_RUNNER_SLUG : undefined)
  return (await tx.readForModel(model, () => keptAmong(tx, [fileId]))).length > 0
}
