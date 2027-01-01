/**
 * SWI-2: what the other system itself writes when a step fails, so that a person can look for it there or in its help. These are words of
 * fixed lists of these companies, and not what an answer said: an answer can hold a name or a secret, and never comes to the page.
 * They are not translated.
 */
import type { TryPlace, TryWrong } from '@nexgile/platform-client'

type Words = Partial<Record<TryWrong, string>>

const MICROSOFT: Words = {
  tenant_unknown: 'AADSTS90002: Tenant not found',
  app_unknown: 'AADSTS700016: Application was not found in the directory',
  credential_refused: 'AADSTS7000215: Invalid client secret provided',
  credential_expired: 'AADSTS7000222: The provided client secret keys are expired',
  certificate_unknown: 'AADSTS700027: The certificate used to sign the client assertion is not registered on application',
  rights_missing: 'AADSTS65001: The user or administrator has not consented to use the application',
  sign_in_ended: 'AADSTS50173: The provided grant has expired due to it being revoked',
  places_closed: 'accessDenied',
  transcripts_not_allowed: 'GraphAccessToTranscriptsDisabled',
  nobody_named: 'SpeakerAttributionNotAllowed',
  policy_blocked: 'AADSTS53003: Access has been blocked by Conditional Access policies',
  account_lacks: 'MailboxNotEnabledForRESTAPI',
  unreachable: 'serviceNotAvailable',
  too_many_requests: 'activityLimitReached, tooManyRequests',
}
const GOOGLE: Words = {
  app_unknown: 'invalid_client: The OAuth client was not found',
  credential_refused: 'invalid_client, invalid_grant: Invalid JWT Signature',
  api_disabled: 'accessNotConfigured: API has not been used in project before or it is disabled',
  policy_blocked: 'admin_policy_enforced, org_internal',
  rights_missing: 'insufficientPermissions: Request had insufficient authentication scopes',
  sign_in_ended: 'invalid_grant: Token has been expired or revoked',
  account_lacks: 'notACalendarUser: The user must be signed up for Google Calendar',
  places_closed: 'notFound: Shared drive not found',
  too_many_requests: 'rateLimitExceeded, userRateLimitExceeded',
}
const ZOOM: Words = {
  credential_refused: 'invalid_client: Invalid client_id or client_secret',
  rights_missing: '4711: Invalid access token, does not contain scopes',
  sign_in_ended: 'invalid_grant: Invalid Token!',
  no_transcript: '3301: There is no recording for this meeting',
  account_lacks: '200: Only available for paid account',
  too_many_requests: '429: You have reached the maximum per-second rate limit for this API',
}
const SLACK: Words = {
  credential_refused: 'invalid_auth, token_revoked, account_inactive',
  credential_expired: 'token_expired',
  personal_token: 'not_allowed_token_type',
  rights_missing: 'missing_scope',
  policy_blocked: 'access_denied, two_factor_setup_required',
  chat_no_answer: 'Slack: We had some trouble connecting. Try again?',
  chat_app_not_in_channel: 'not_in_channel, channel_not_found',
  chat_thread_gone: 'thread_not_found',
  too_many_requests: 'ratelimited',
}
const TEAMS: Words = {
  ...MICROSOFT,
  chat_app_not_in_channel: 'BotNotInConversationRoster',
  chat_no_answer: 'Teams: Unable to reach app. Please try again.',
  chat_thread_gone: 'NotFound',
}
const NOTION: Words = {
  credential_refused: 'unauthorized: API token is invalid.',
  rights_missing: 'restricted_resource: Insufficient permissions for this endpoint.',
  places_closed: 'object_not_found: Make sure the relevant pages and databases are shared with your integration.',
  too_many_requests: 'rate_limited',
}
const CONFLUENCE: Words = {
  credential_refused: '401 Unauthorized',
  rights_missing: '401 Unauthorized; scope does not match',
  places_closed: '404 Not Found, 403 Forbidden',
  too_many_requests: '429 Too Many Requests',
}

const THEIRS: Partial<Record<TryPlace, Words>> = {
  teams_meetings: { ...MICROSOFT, transcripts_not_allowed: '403 Forbidden: Access to transcripts is not allowed by the tenant administrator' },
  zoom_meetings: ZOOM,
  google_meet: GOOGLE,
  slack: SLACK,
  teams: TEAMS,
  sharepoint: MICROSOFT,
  google_drive: GOOGLE,
  notion: NOTION,
  confluence_cloud: CONFLUENCE,
  confluence_datacenter: CONFLUENCE,
}

/** What the other system calls it; null where nothing of its own belongs to it. */
export const theirWords = (place: TryPlace, wrong: string | null): string | null => (wrong !== null && Object.hasOwn(THEIRS[place] ?? {}, wrong) ? (THEIRS[place]![wrong as TryWrong] ?? null) : null)
