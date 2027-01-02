/**
 * The rate limits platform-api enforces, as data (OPS-13 steps 1 and 2): every route's rules as its handler declares
 * them, and the limits handlers count themselves after authorization (`deps.rateLimitStore.hit`), so only members of an
 * organisation are counted against it. `scripts/limits/catalogue.ts` writes them to docs/cloud/limits.md, and
 * `test/limits-policy.test.ts` checks them against OPS-13's bounds.
 *
 * A handler that counts a new limit itself adds it to HAND_COUNTED_LIMITS from the constant it uses, so the document
 * and the policy test see it.
 */
import { type HttpMethod, KNOWLEDGE_MAIL_LIMITS, KNOWLEDGE_THREAD_LIMITS, ORG_EXPORTS_PER_DAY, PR_RESCAN_MINUTES, ROUTES, type RouteAuth, type RouteScope, type RouteTable, TRACKER_SYNC_LIMITS } from '@nexgile/platform-client'
import { AUDIT_EXPORTS_PER_ORG_HOUR, AUDIT_LIST_PER_ORG_MINUTE } from '../audit/handlers.ts'
import { testConfig } from '../config.ts'
import { createHandlers } from '../handlers.ts'
import { listenerOf, type Listener } from '../http/bind-routes.ts'
import { createDeps } from '../http/deps.ts'
import type { RateLimitKey, RateLimitRule } from '../http/middleware/rate-limit.ts'
import { GATEWAY_ROUTE, UPGRADES_PER_MINUTE_PER_IP, UPGRADES_PER_MINUTE_PER_USER } from '../modules/gateway/index.ts'
import { PER_ADDRESS_MINUTE } from '../modules/own-machines/doors.ts'
import { WEBHOOK_DELIVERIES_PER_INSTALLATION_MINUTE } from '../modules/git/github/webhooks.ts'
import { INSTALLS_PER_ORG_HOUR } from '../modules/git/handlers.ts'
import { CONNECTION_CREATES_PER_ORG_HOUR, REPOSITORY_ADDS_PER_ORG_HOUR, TOKEN_ROTATIONS_PER_ORG_HOUR, WEBHOOK_SETUPS_PER_ORG_HOUR } from '../modules/git/connection-handlers.ts'
import { AZURE_WEBHOOKS_PER_CONNECTION_SECOND } from '../modules/git/azure-devops/webhooks.ts'
import { BITBUCKET_WEBHOOKS_PER_CONNECTION_SECOND } from '../modules/git/bitbucket/webhooks.ts'
import { GITLAB_WEBHOOKS_PER_CONNECTION_SECOND } from '../modules/git/gitlab-webhooks.ts'
import { EMAIL_CODES_PER_ADDRESS, EMAIL_CODES_PER_ADDRESS_DAY, EMAIL_CODES_PER_ADDRESS_WINDOW_SECONDS, EMAIL_CODES_PER_IP_HOUR, EMAIL_CODES_PER_IP_MINUTE, EXPECTED_EMAIL_CODES_PER_IP_HOUR } from '../modules/identity/email-handlers.ts'
import { ACCOUNTS_PER_IP_HOUR, EXHAUSTED_CODES_LIMIT, EXPECTED_ACCOUNTS_PER_IP_HOUR, FAILED_CALLBACK_LIMIT, FAILED_CALLBACK_WINDOW_SECONDS, STARTS_PER_IP_MINUTE } from '../modules/identity/one-address.ts'
import { SECRET_WRITES_PER_ORG_HOUR, SECRET_WRITES_PER_USER_MINUTE } from '../modules/keys/handlers.ts'
import { INVITATIONS_PER_ORG_DAY, INVITATIONS_PER_ORG_HOUR } from '../modules/orgs/invitation-counts.ts'
import { WORKSPACE_CREATES_PER_ORG_HOUR } from '../modules/runners/create.ts'
import { START_STOPS_PER_WORKSPACE_HOUR } from '../modules/runners/handlers.ts'
import { THREAD_STARTS_PER_WORKSPACE_HOUR } from '../modules/runners/threads/handlers.ts'
import { EXPORTS_PER_ORG_HOUR as USAGE_EXPORTS_PER_ORG_HOUR } from '../modules/usage/handlers.ts'
import { SESSIONS_PER_ORG_HOUR as BILLING_SESSIONS_PER_ORG_HOUR } from '../modules/billing/account.ts'
import { SSO_VERIFIES_PER_DOMAIN_HOUR, SSO_WRITES_PER_ORG_HOUR } from '../modules/sso/handlers.ts'
import { REGISTRATIONS_OF_EACH_ADDRESS, REGISTRATIONS_PER_DAY } from '../modules/oauth/handlers.ts'
import { TOKEN_REQUESTS_PER_CLIENT_MINUTE } from '../modules/oauth/token.ts'
import { MCP_REQUESTS_PER_IP_PER_MINUTE } from '../mcp/gate.ts'
import { START_MESSAGES, WRONG_ADDRESSES } from '../cowork/task-starts/limits.ts'
import { ALARM_CALLS, FORM_POSTS_PER_IP, FORM_POSTS_PER_ORG, MEMBER_POSTS, SENDER_FLOOD, SENDER_MESSAGES, TOKEN_POSTS } from '../feedback/limits.ts'
import { FIGMA_WEBHOOKS_PER_SECOND } from '../specs/frames/webhook.ts'
import { EVERYWHERE_PER_PERSON, SEARCHES_PER_PERSON, SEARCHES_PER_TOKEN } from '../specs/search/routes.ts'
import { createLogger } from '../observability/logger.ts'

/** A route's rate limits as the binder applies them. */
export interface RouteLimits {
  id: string
  method: HttpMethod
  path: string
  auth: RouteAuth
  scope: RouteScope
  listener: Listener
  /** Empty for an exempt route (`exempt` says why). */
  rules: readonly RateLimitRule[]
  exempt?: string
  /** Counted by the gateway before the upgrade rather than by the binder (the WebSocket route, PLT-08). */
  countedBy?: 'gateway'
  /** The route's own body limit in bytes; PLATFORM_MAX_BODY_BYTES when unset. */
  maxBodyBytes?: number
}

/** What a hand-counted limit counts per: the rate limit keys, or a workspace, spec project, installation (or connection, or webhook) of a git host or tracker, verified domain, OAuth client id or email address of the path or body. */
export type CountedKey = RateLimitKey | 'workspace' | 'project' | 'installation' | 'domain' | 'client' | 'repository' | 'email' | 'task_address'

/**
 * What a hand-counted limit counts, so the policy test knows which bound it can keep: `sign_in_failures` and `accounts`
 * count only some calls of their route; the others count every call that passes authorization.
 */
export type CountedAction =
  | 'sign_in_failures'
  | 'accounts'
  | 'email_codes'
  | 'sign_in_starts'
  | 'expected_accounts'
  | 'invitations'
  | 'secret_writes'
  | 'audit_reads'
  | 'audit_exports'
  | 'usage_exports'
  | 'data_exports'
  | 'installs'
  | 'webhook_deliveries'
  | 'workspace_creates'
  | 'starts_and_stops'
  | 'thread_machine_starts'
  | 'billing_sessions'
  | 'git_connection_creates'
  | 'git_token_rotations'
  | 'git_repository_adds'
  | 'git_webhook_setups'
  | 'sso_writes'
  | 'sso_domain_verifies'
  | 'oauth_registrations'
  | 'oauth_token_requests'
  | 'mcp_requests'
  | 'pr_rescans'
  | 'feedback_form_posts'
  | 'feedback_posts'
  | 'feedback_alarm_calls'
  | 'feedback_application_requests'
  | 'feedback_application_messages'
  | 'specs_searches'
  | 'task_messages'
  | 'wrong_task_addresses'

export interface CountedLimit {
  route: string
  action: CountedAction
  /** What is counted, in a few words. */
  what: string
  key: CountedKey
  limit: number
  windowSeconds: number
  /** What the client gets over it. */
  over: string
}

const RATE_LIMITED = '429 `rate_limited` with `Retry-After`'

/** Limits a handler counts itself, after authorization. */
export const HAND_COUNTED_LIMITS: readonly CountedLimit[] = [
  {
    route: 'auth.callback',
    action: 'sign_in_failures',
    what: 'sign-in callbacks that no sign-in began or whose answer was forged, then every callback is refused',
    key: 'ip',
    limit: FAILED_CALLBACK_LIMIT,
    windowSeconds: FAILED_CALLBACK_WINDOW_SECONDS,
    over: RATE_LIMITED,
  },
  {
    route: 'auth.callback',
    action: 'accounts',
    what: 'accounts created at a first sign-in, of people whom no organisation here invited and whose domain none confirmed',
    key: 'ip',
    limit: ACCOUNTS_PER_IP_HOUR,
    windowSeconds: 3600,
    over: 'redirect to `/sign-in?error=signup_limited`; no account is created',
  },
  {
    route: 'auth.callback',
    action: 'expected_accounts',
    what: 'the same of people whom an organisation here waits for',
    key: 'ip',
    limit: EXPECTED_ACCOUNTS_PER_IP_HOUR,
    windowSeconds: 3600,
    over: 'redirect to `/sign-in?error=signup_limited`; no account is created',
  },
  { route: 'auth.signIn', action: 'sign_in_starts', what: 'sign-ins begun at the Nexgile account', key: 'ip', limit: STARTS_PER_IP_MINUTE, windowSeconds: 60, over: 'redirect to `/sign-in?error=too_many`' },
  // ADR 0013: the sign-in by email. Its new accounts count in the callback's counters above.
  { route: 'auth.email.start', action: 'email_codes', what: 'sign-in codes sent to one email address', key: 'email', limit: EMAIL_CODES_PER_ADDRESS, windowSeconds: EMAIL_CODES_PER_ADDRESS_WINDOW_SECONDS, over: RATE_LIMITED },
  { route: 'auth.email.start', action: 'email_codes', what: 'sign-in codes sent to one email address', key: 'email', limit: EMAIL_CODES_PER_ADDRESS_DAY, windowSeconds: 86_400, over: RATE_LIMITED },
  { route: 'auth.email.start', action: 'sign_in_starts', what: 'sign-in codes asked for, for email addresses that no organisation here waits for', key: 'ip', limit: EMAIL_CODES_PER_IP_MINUTE, windowSeconds: 60, over: RATE_LIMITED },
  { route: 'auth.email.start', action: 'email_codes', what: 'sign-in codes asked for, for email addresses that no organisation here waits for', key: 'ip', limit: EMAIL_CODES_PER_IP_HOUR, windowSeconds: 3600, over: RATE_LIMITED },
  { route: 'auth.email.start', action: 'email_codes', what: 'the same for addresses of a confirmed domain, and for people who come with the link of an invitation', key: 'ip', limit: EXPECTED_EMAIL_CODES_PER_IP_HOUR, windowSeconds: 3600, over: RATE_LIMITED },
  {
    route: 'auth.email.verify',
    action: 'sign_in_failures',
    what: 'sign-in codes whose five tries were all wrong, then every code is refused',
    key: 'ip',
    limit: EXHAUSTED_CODES_LIMIT,
    windowSeconds: FAILED_CALLBACK_WINDOW_SECONDS,
    over: RATE_LIMITED,
  },
  {
    route: 'auth.email.verify',
    action: 'accounts',
    what: 'accounts created at a first sign-in, counted together with those of the callback, for the same people',
    key: 'ip',
    limit: ACCOUNTS_PER_IP_HOUR,
    windowSeconds: 3600,
    over: '403 `sign_in_refused` (`signup_limited`); no account is created',
  },
  ...(['orgs.invitations.create', 'orgs.invitations.resend'] as const).flatMap((route) => [
    { route, action: 'invitations' as const, what: 'invitations sent or sent again (as many as it has seats, when its plan gives it more than the default)', key: 'org' as const, limit: INVITATIONS_PER_ORG_HOUR, windowSeconds: 3600, over: RATE_LIMITED },
    { route, action: 'invitations' as const, what: 'invitations sent or sent again (twice its seats, when its plan gives it more than the default)', key: 'org' as const, limit: INVITATIONS_PER_ORG_DAY, windowSeconds: 86_400, over: RATE_LIMITED },
  ]),
  ...(['secrets.org.put', 'secrets.org.delete', 'secrets.workspace.put', 'secrets.workspace.delete'] as const).flatMap((route) => [
    { route, action: 'secret_writes' as const, what: 'secret writes and deletions', key: 'user' as const, limit: SECRET_WRITES_PER_USER_MINUTE, windowSeconds: 60, over: RATE_LIMITED },
    { route, action: 'secret_writes' as const, what: 'secret writes and deletions', key: 'org' as const, limit: SECRET_WRITES_PER_ORG_HOUR, windowSeconds: 3600, over: RATE_LIMITED },
  ]),
  { route: 'audit.list', action: 'audit_reads', what: 'audit log reads', key: 'org', limit: AUDIT_LIST_PER_ORG_MINUTE, windowSeconds: 60, over: RATE_LIMITED },
  { route: 'audit.follow', action: 'audit_reads', what: 'audit log reads of a monitoring system', key: 'org', limit: AUDIT_LIST_PER_ORG_MINUTE, windowSeconds: 60, over: RATE_LIMITED },
  { route: 'audit.things', action: 'audit_reads', what: 'things of the audit log looked up by name', key: 'org', limit: AUDIT_LIST_PER_ORG_MINUTE, windowSeconds: 60, over: RATE_LIMITED },
  { route: 'audit.export', action: 'audit_exports', what: 'audit log exports', key: 'org', limit: AUDIT_EXPORTS_PER_ORG_HOUR, windowSeconds: 3600, over: RATE_LIMITED },
  { route: 'usage.export', action: 'usage_exports', what: 'usage exports', key: 'org', limit: USAGE_EXPORTS_PER_ORG_HOUR, windowSeconds: 3600, over: RATE_LIMITED },
  { route: 'orgs.exports.create', action: 'data_exports', what: "exports of the organisation's data (OPS-07)", key: 'org', limit: ORG_EXPORTS_PER_DAY, windowSeconds: 86_400, over: RATE_LIMITED },
  ...(['billing.checkout', 'billing.portal'] as const).map((route) => ({
    route,
    action: 'billing_sessions' as const,
    what: 'billing checkouts and portal sessions started',
    key: 'org' as const,
    limit: BILLING_SESSIONS_PER_ORG_HOUR,
    windowSeconds: 3600,
    over: RATE_LIMITED,
  })),
  {
    route: 'specs.repositories.rescan',
    action: 'pr_rescans',
    what: "re-scans of a repository's pull requests (SPC-12), across every project connected to it",
    key: 'repository',
    limit: 1,
    windowSeconds: PR_RESCAN_MINUTES * 60,
    over: '429 `rescan_too_soon` with `Retry-After`',
  },
  { route: 'git.install', action: 'installs', what: 'GitHub App installations started', key: 'org', limit: INSTALLS_PER_ORG_HOUR, windowSeconds: 3600, over: RATE_LIMITED },
  { route: 'git.connections.create', action: 'git_connection_creates', what: 'connections to GitLab, Azure DevOps, Bitbucket and generic servers created, refused ones included', key: 'org', limit: CONNECTION_CREATES_PER_ORG_HOUR, windowSeconds: 3600, over: RATE_LIMITED },
  { route: 'git.connections.rotate', action: 'git_token_rotations', what: 'connection token rotations, refused ones included', key: 'org', limit: TOKEN_ROTATIONS_PER_ORG_HOUR, windowSeconds: 3600, over: RATE_LIMITED },
  { route: 'git.connections.webhook', action: 'git_webhook_setups', what: 'webhook setups of GitLab, Azure DevOps and Bitbucket connections (each replaces the previous key or secret)', key: 'org', limit: WEBHOOK_SETUPS_PER_ORG_HOUR, windowSeconds: 3600, over: RATE_LIMITED },
  {
    route: 'webhooks.gitlab',
    action: 'webhook_deliveries',
    what: 'deliveries of one GitLab connection',
    key: 'installation',
    limit: GITLAB_WEBHOOKS_PER_CONNECTION_SECOND,
    windowSeconds: 1,
    over: '202 and dropped, logged `gitlab_webhook_dropped` (GitLab disables a webhook that keeps failing); counted once the signature or secret token is good',
  },
  {
    route: 'webhooks.azure_devops',
    action: 'webhook_deliveries',
    what: 'events of one Azure DevOps connection',
    key: 'installation',
    limit: AZURE_WEBHOOKS_PER_CONNECTION_SECOND,
    windowSeconds: 1,
    over: '202 and dropped, logged `azure_devops_webhook_dropped` (Azure DevOps turns off a service hook that keeps failing); counted once the password is good',
  },
  {
    route: 'webhooks.bitbucket',
    action: 'webhook_deliveries',
    what: 'events of one Bitbucket connection',
    key: 'installation',
    limit: BITBUCKET_WEBHOOKS_PER_CONNECTION_SECOND,
    windowSeconds: 1,
    over: '202 and dropped, logged `bitbucket_webhook_dropped` (Bitbucket sends what fails again); counted once the signature is good',
  },
  { route: 'git.connections.repositories.add', action: 'git_repository_adds', what: 'clone URLs added to generic connections (each request probes up to 50)', key: 'org', limit: REPOSITORY_ADDS_PER_ORG_HOUR, windowSeconds: 3600, over: RATE_LIMITED },
  {
    route: 'webhooks.github',
    action: 'webhook_deliveries',
    what: 'deliveries of one GitHub App installation',
    key: 'installation',
    limit: WEBHOOK_DELIVERIES_PER_INSTALLATION_MINUTE,
    windowSeconds: 60,
    over: '202 and dropped, logged `github_webhook_dropped` (GitHub keeps the hook enabled)',
  },
  {
    route: 'webhooks.jira',
    action: 'webhook_deliveries',
    what: "messages of one Jira project's webhook",
    key: 'installation',
    limit: TRACKER_SYNC_LIMITS.webhooksPerSecond,
    windowSeconds: 1,
    over: '202 and dropped, and the next reading finds the change; counted once the signature is good',
  },
  {
    route: 'webhooks.azure_boards',
    action: 'webhook_deliveries',
    what: 'messages of the service hooks of one project of Azure DevOps',
    key: 'installation',
    limit: TRACKER_SYNC_LIMITS.webhooksPerSecond,
    windowSeconds: 1,
    over: '202 and dropped, and the next reading finds the change; counted once the secret is good',
  },
  {
    route: 'webhooks.github_issues',
    action: 'webhook_deliveries',
    what: 'messages of the webhook of the issues of one GitHub repository',
    key: 'installation',
    limit: TRACKER_SYNC_LIMITS.webhooksPerSecond,
    windowSeconds: 1,
    over: '202 and dropped, and the next reading finds the change; counted once the signature is good',
  },
  {
    route: 'webhooks.gitlab_issues',
    action: 'webhook_deliveries',
    what: 'messages of the webhook of the issues of one GitLab project',
    key: 'installation',
    limit: TRACKER_SYNC_LIMITS.webhooksPerSecond,
    windowSeconds: 1,
    over: '202 and dropped, and the next reading finds the change; counted once the secret is good',
  },
  {
    route: 'webhooks.linear',
    action: 'webhook_deliveries',
    what: 'messages of the webhook of one team in Linear',
    key: 'installation',
    limit: TRACKER_SYNC_LIMITS.webhooksPerSecond,
    windowSeconds: 1,
    over: '200 and dropped (Linear takes nothing else for an answer), and the next reading finds the change; counted once the signature is good',
  },
  {
    route: 'webhooks.figma',
    action: 'webhook_deliveries',
    what: 'messages of the webhook of one file in Figma',
    key: 'installation',
    limit: FIGMA_WEBHOOKS_PER_SECOND,
    windowSeconds: 1,
    over: '200 and dropped (Figma takes no other answer for received), and the next reading finds the change; counted once the passcode is good',
  },
  {
    route: 'webhooks.mail',
    action: 'webhook_deliveries',
    what: 'emails to the addresses of one organisation',
    key: 'installation',
    limit: KNOWLEDGE_MAIL_LIMITS.perOrgMinute,
    windowSeconds: 60,
    over: '202 and dropped, with `later: true`: the mail service has the sender\'s server try again',
  },
  {
    route: 'webhooks.slack',
    action: 'webhook_deliveries',
    what: 'messages of the app of one connected Slack workspace',
    key: 'installation',
    limit: KNOWLEDGE_THREAD_LIMITS.webhooksPerMinute,
    windowSeconds: 60,
    over: '200 and dropped (Slack takes no other answer for received): the person sees no dialog and tries again; counted once the signature is good',
  },
  {
    route: 'webhooks.teams',
    action: 'webhook_deliveries',
    what: 'messages of one connected app in Microsoft Teams',
    key: 'installation',
    limit: KNOWLEDGE_THREAD_LIMITS.webhooksPerMinute,
    windowSeconds: 60,
    over: '200 and dropped (Teams asks twice again after any other answer): the person sees no dialog and tries again; counted once the token is good',
  },
  { route: 'workspaces.create', action: 'workspace_creates', what: "workspaces created, people's own left out (as many as it may have, when its plan gives it more than the default)", key: 'org', limit: WORKSPACE_CREATES_PER_ORG_HOUR, windowSeconds: 3600, over: RATE_LIMITED },
  ...(['workspaces.start', 'workspaces.stop'] as const).map((route) => ({
    route,
    action: 'starts_and_stops' as const,
    what: 'starts and stops',
    key: 'workspace' as const,
    limit: START_STOPS_PER_WORKSPACE_HOUR,
    windowSeconds: 3600,
    over: RATE_LIMITED,
  })),
  { route: 'threadMachines.start', action: 'thread_machine_starts', what: 'starts of the machines of its threads', key: 'workspace', limit: THREAD_STARTS_PER_WORKSPACE_HOUR, windowSeconds: 3600, over: RATE_LIMITED },
  ...(
    [
      'sso.domains.create',
      'sso.domains.verify',
      'sso.domains.delete',
      'sso.providers.create',
      'sso.providers.update',
      'sso.providers.delete',
      'sso.providers.test',
      'sso.providers.activate',
      'sso.providers.disable',
      'sso.settings.update',
    ] as const
  ).map((route) => ({
    route,
    action: 'sso_writes' as const,
    what: 'single sign-on settings changed (domains, identity providers, enforcement)',
    key: 'org' as const,
    limit: SSO_WRITES_PER_ORG_HOUR,
    windowSeconds: 3600,
    over: RATE_LIMITED,
  })),
  { route: 'sso.domains.verify', action: 'sso_domain_verifies', what: 'DNS checks of one domain', key: 'domain', limit: SSO_VERIFIES_PER_DOMAIN_HOUR, windowSeconds: 3600, over: RATE_LIMITED },
  {
    route: 'oauth.register',
    action: 'oauth_registrations',
    what: `OAuth client registrations of everyone together, without the first ${REGISTRATIONS_OF_EACH_ADDRESS} of each address`,
    key: 'global',
    limit: REGISTRATIONS_PER_DAY,
    windowSeconds: 86_400,
    over: `${RATE_LIMITED}; logged \`oauth_registration_flood\` (OPS-04 ticket)`,
  },
  {
    route: 'oauth.token',
    action: 'oauth_token_requests',
    what: 'token requests (code exchanges and refreshes) of one OAuth client id',
    key: 'client',
    limit: TOKEN_REQUESTS_PER_CLIENT_MINUTE,
    windowSeconds: 60,
    over: RATE_LIMITED,
  },
  // SAG-05: the public feedback form counts before it stores (the honeypot and Origin checks come first), and intake
  // by API token or member counts per token or person
  {
    route: 'specs.feedback.publicSubmit',
    action: 'feedback_form_posts',
    what: 'public feedback form posts from one address',
    key: 'ip',
    limit: FORM_POSTS_PER_IP.limit,
    windowSeconds: FORM_POSTS_PER_IP.windowSeconds,
    over: `${RATE_LIMITED}; counted in \`feedback_form_rejected_total{reason="rate_limited"}\``,
  },
  {
    route: 'specs.feedback.publicSubmit',
    action: 'feedback_form_posts',
    what: "public feedback form posts to the organisation's forms",
    key: 'org',
    limit: FORM_POSTS_PER_ORG.limit,
    windowSeconds: FORM_POSTS_PER_ORG.windowSeconds,
    over: `${RATE_LIMITED}; counted in \`feedback_form_rejected_total{reason="rate_limited"}\``,
  },
  // BTN-1: a customer's own application, with a sender's public key
  {
    route: 'specs.feedback.send',
    action: 'feedback_application_requests',
    what: "requests with a feedback sender's key from one address (messages, files and CORS preflights), before the key is looked up",
    key: 'ip',
    limit: SENDER_FLOOD.limit,
    windowSeconds: SENDER_FLOOD.windowSeconds,
    over: RATE_LIMITED,
  },
  {
    route: 'specs.feedback.send',
    action: 'feedback_application_messages',
    what: "messages of a customer's own application from one address for one sender (signed messages: of one person, where the application names them)",
    key: 'ip',
    limit: SENDER_MESSAGES.limit,
    windowSeconds: SENDER_MESSAGES.windowSeconds,
    over: `${RATE_LIMITED}; counted in \`feedback_application_rejected_total{reason="rate_limited"}\``,
  },
  // BTN-4: a monitoring tool, with the secret in the address
  {
    route: 'specs.feedback.alarm',
    action: 'feedback_alarm_calls',
    what: "calls with alarms to a project's address for alarms, from wherever they come",
    key: 'project',
    limit: ALARM_CALLS.limit,
    windowSeconds: ALARM_CALLS.windowSeconds,
    over: `${RATE_LIMITED}; counted in \`feedback_alarm_rejected_total{reason="rate_limited"}\``,
  },
  // AUT-1: any tool, with the secret in the address of a task
  {
    route: 'starts.receive',
    action: 'task_messages',
    what: 'messages to the address of a scheduled task, from wherever they come',
    key: 'task_address',
    limit: START_MESSAGES.limit,
    windowSeconds: START_MESSAGES.windowSeconds,
    over: `${RATE_LIMITED}; counted in \`cowork_task_messages_total{outcome="rate_limited"}\``,
  },
  {
    route: 'starts.receive',
    action: 'wrong_task_addresses',
    what: 'messages to an address that starts nothing, then 429 instead of 404 for the next ones; an address that is right works all the same',
    key: 'ip',
    limit: WRONG_ADDRESSES.limit,
    windowSeconds: WRONG_ADDRESSES.windowSeconds,
    over: RATE_LIMITED,
  },
  { route: 'specs.feedback.submit', action: 'feedback_posts', what: 'feedback items sent with one API token', key: 'token', limit: TOKEN_POSTS.limit, windowSeconds: TOKEN_POSTS.windowSeconds, over: RATE_LIMITED },
  { route: 'specs.feedback.submit', action: 'feedback_posts', what: 'feedback items a member sends in the app', key: 'user', limit: MEMBER_POSTS.limit, windowSeconds: MEMBER_POSTS.windowSeconds, over: RATE_LIMITED },
  {
    route: 'mcp.post',
    action: 'feedback_posts',
    what: "feedback items one MCP sign-in sends with submit_feedback (a personal API token shares the API route's count)",
    key: 'token',
    limit: TOKEN_POSTS.limit,
    windowSeconds: TOKEN_POSTS.windowSeconds,
    over: 'the tool error `rate_limited`',
  },
  {
    route: 'mcp.post',
    action: 'mcp_requests',
    what: 'MCP requests from one address, counted before the token is looked at',
    key: 'ip',
    limit: MCP_REQUESTS_PER_IP_PER_MINUTE,
    windowSeconds: 60,
    over: RATE_LIMITED,
  },
  { route: 'specs.search.query', action: 'specs_searches', what: 'searches in Specs by a person in the app', key: 'user', limit: SEARCHES_PER_PERSON.limit, windowSeconds: SEARCHES_PER_PERSON.windowSeconds, over: RATE_LIMITED },
  {
    route: 'specs.search.query',
    action: 'specs_searches',
    what: 'searches in Specs with one API token or OAuth grant',
    key: 'token',
    limit: SEARCHES_PER_TOKEN.limit,
    windowSeconds: SEARCHES_PER_TOKEN.windowSeconds,
    over: RATE_LIMITED,
  },
  { route: 'specs.search.everywhere', action: 'specs_searches', what: 'searches in Specs by a person on the page with a tab for each kind, where a tab that is opened is a search too', key: 'user', limit: EVERYWHERE_PER_PERSON.limit, windowSeconds: EVERYWHERE_PER_PERSON.windowSeconds, over: RATE_LIMITED },
  {
    route: 'specs.search.everywhere',
    action: 'specs_searches',
    what: 'the same searches with one API token or OAuth grant, counted together with `specs.search.query`',
    key: 'token',
    limit: SEARCHES_PER_TOKEN.limit,
    windowSeconds: SEARCHES_PER_TOKEN.windowSeconds,
    over: RATE_LIMITED,
  },
  {
    route: 'mcp.post',
    action: 'specs_searches',
    what: 'searches in Specs one MCP sign-in makes with search_specs (a personal API token shares the API route\'s count)',
    key: 'token',
    limit: SEARCHES_PER_TOKEN.limit,
    windowSeconds: SEARCHES_PER_TOKEN.windowSeconds,
    over: 'the tool error `rate_limited`',
  },
]

/** platform-api's handlers on dependencies with no database and no output: enough to read each one's declared limits. */
export function catalogueHandlers(): Record<string, unknown> {
  const logger = createLogger({ env: 'test', version: 'catalogue', level: 'fatal', format: 'json', write: () => {} })
  return createHandlers(createDeps(testConfig(), logger)) as Record<string, unknown>
}

type DeclaredLimit = RateLimitRule | readonly RateLimitRule[] | { exempt: string }

/**
 * Every route of `routes` with its rate limits, in route id order. `handlers` defaults to platform-api's own; tests pass
 * extra routes and handlers to see what a change would do.
 */
export function routeLimits(routes: RouteTable = ROUTES, handlers: Record<string, unknown> = catalogueHandlers()): RouteLimits[] {
  return Object.entries(routes)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, route]) => {
      const base = { id, method: route.method, path: route.path, auth: route.auth, scope: route.scope, listener: listenerOf(route), ...(route.maxBodyBytes ? { maxBodyBytes: route.maxBodyBytes } : {}) }
      if (id === GATEWAY_ROUTE.id) {
        const rules: RateLimitRule[] = [
          { key: 'user', limit: UPGRADES_PER_MINUTE_PER_USER, windowSeconds: 60 },
          { key: 'ip', limit: UPGRADES_PER_MINUTE_PER_IP, windowSeconds: 60 },
        ]
        return { ...base, rules, countedBy: 'gateway' as const }
      }
      // MCH-9: the WebSocket of a machine, counted by its own door (own-machines/doors.ts)
      if (id === 'machines.line') return { ...base, rules: [{ key: 'ip', limit: PER_ADDRESS_MINUTE, windowSeconds: 60 }], countedBy: 'gateway' as const }
      if (id === 'specs.collab.socket') {
        // SPC-02's co-editing WebSocket: no rule of its own (test/limits-exemptions.ts says why); the socket counts
        // its connections and messages, which the Specs area of the page lists.
        return { ...base, rules: [], exempt: 'opens only with a single-use ticket of `specs.collab.ticket`; the socket limits connections and messages (Specs, below)' }
      }
      const declared = (handlers[id] as { rateLimit?: DeclaredLimit } | undefined)?.rateLimit
      if (declared === undefined) throw new Error(`Route "${id}" has no handler with a rateLimit`)
      if ('exempt' in declared) return { ...base, rules: [], exempt: declared.exempt }
      return { ...base, rules: Array.isArray(declared) ? [...declared] : [declared as RateLimitRule] }
    })
}
