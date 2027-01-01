/** Whether the agent of a project can work, and who can fix it: Specs' and Studio's assistant say it in the same form. */
import { z } from 'zod'
import { Timestamp } from './common.ts'

/**
 * ACC-2: why the project's agent cannot work now. `no_default_connection`: the organisation's AI policy names no shared
 * connection as the workspaces' default (or names one that is gone). `connection_not_shared`: the default connection is
 * shared with selected workspaces only, and the project's agent workspace is not one of them (or does not exist yet).
 * `connection_failing`: a workspace reported an error of the default connection that lasts until a person changes it
 * (`AGENT_BLOCKING_CONNECTION_ERRORS`; replacing the key or editing the models clears it). `feature_disabled`: the kill
 * switch `specs.agent_drafting` is off. `guests_off`: the caller is a guest, and the organisation does not let its guests ask
 * the agent (SGN-10).
 */
export const AGENT_NOT_READY_REASONS = ['no_default_connection', 'connection_not_shared', 'connection_failing', 'feature_disabled', 'guests_off'] as const
export type AgentNotReadyReason = (typeof AGENT_NOT_READY_REASONS)[number]

/**
 * The connection errors (`AI_CONNECTION_ERROR_CODES`) that stop the agent: a refused or expired key or a model the
 * provider does not offer fails every turn. It stops it for 15 minutes after the newest report, or until a person replaces
 * the key or edits the models, and either clears the error (`docs/cloud/organisation-ai.md`, "What clears it"). The others (a rate limit, an outage, the network, billing
 * or a data policy settled at the provider) may pass without a change of the connection, so they do not stop it.
 */
export const AGENT_BLOCKING_CONNECTION_ERRORS = ['invalid_api_key', 'invalid_credentials', 'expired_oauth_token', 'token_expired', 'invalid_model', 'model_no_tool_support'] as const

/**
 * `GET …/agent-readiness`: whether the project's agent can work, and who can fix it. `connection` names the default
 * connection when there is one; its `lastError` (the newest error a workspace reported, WEB-17) only for those who may
 * change the connection (`canFix`), as the AI settings page shows it. Only an error of
 * `AGENT_BLOCKING_CONNECTION_ERRORS` stops the agent (`connection_failing`); any other is shown and the agent goes on.
 * Never a key, its last four characters or an address.
 */
export const AgentReadiness = z.strictObject({
  ready: z.boolean(),
  reason: z.enum(AGENT_NOT_READY_REASONS).nullable(),
  /** The person may set up the organisation's AI connections (`secret.org.manage`: owners and admins). */
  canFix: z.boolean(),
  connection: z
    .strictObject({
      name: z.string(),
      lastError: z.strictObject({ code: z.string(), at: Timestamp }).nullable(),
    })
    .nullable(),
  /**
   * ACC-5: present only while the platform offers Nexgile's model to the organisation
   * (`docs/adr/0018-hosted-default-model.md`): `in_use` when the agent works on it (no default shared connection; ready),
   * `turned_off` when an owner turned it off and nothing else is set up, so the card can say so.
   */
  hostedModel: z.enum(['in_use', 'turned_off']).optional(),
  /**
   * Nobody entered a price for the model that the agent works with (one of a server of the organisation's own): what it does counts as
   * 0 US dollars, so no estimate says what it costs and no amount stops it. Present only then, and never for a guest.
   */
  withoutPrice: z.literal(true).optional(),
})
export type AgentReadiness = z.infer<typeof AgentReadiness>
