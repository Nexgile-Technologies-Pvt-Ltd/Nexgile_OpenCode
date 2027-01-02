/**
 * What each system says when it refuses, in its own words, and what that means to a run. Both are written here by hand from the documents of the vendor:
 * the common list of `app-tests.ts` takes the meaning from the description of the system, so it agrees with a mistake in there. Every entry under
 * "refusals" of a description has one here (`refusals.test.ts` and `desk-tests.ts` count them), but for Microsoft 365, which has a list by itself
 * (`microsoft-refusals.test.ts`). Where a document has no words for a code, there are none here.
 */
import type { AppDescription, Refusals } from '@nexgile/agent-connectors/schema'
import type { Json, JsonObject } from '../../../../contracts/index.ts'

export interface Refusal {
  /** The entry of the description that it is about: `codes.<code>`, `says_no.<code>`, `statuses.<status>`, or the words of one under "unless". */
  entry: string
  status: number
  headers?: Record<string, string>
  body: Json
  /** What a change that is answered like this ends with. `still_running`: nobody knows yet, so it is looked for later. */
  means: 'sign_in_needed' | 'not_allowed' | 'not_found' | 'version_changed' | 'too_many_calls' | 'server_refused' | 'day_used_up' | 'still_running' | 'in_use'
  /** What a question ends with, when that is something else. */
  read?: 'not_found' | 'bad_input'
  /** The action whose "says_no" finds the refusal, where a part of the system says it inside of an answer that is good. */
  as?: string
}

/** What a description says about refusals, one name for each entry. Two with the same words are told apart by their codes. */
export function refusalsIn({ codes, unless = [], says_no: no, statuses = {} }: Refusals, actions: AppDescription['actions'] = {}): string[] {
  const inside = Object.values(actions).flatMap(({ answer }) => Object.keys(answer?.says_no?.codes ?? {}))
  const again = (says: string) => unless.filter((one) => one.says === says).length > 1
  return [
    ...Object.keys(codes).map((code) => `codes.${code}`), ...unless.map(({ code, status, says }) => (again(says) ? `${code ?? status} ${says}` : says)), ...new Set([...Object.keys(no?.codes ?? {}), ...inside].map((code) => `says_no.${code}`)),
    ...Object.keys(statuses).map((status) => `statuses.${status}`),
  ]
}

const GATE = { code: 401, message: 'Unauthorized; scope does not match' }
/** https://developer.atlassian.com/cloud/confluence/rest/v2/intro/ */
const wiki = (status: number, code: string, title: string): Pick<Refusal, 'status' | 'body'> => ({ status, body: { errors: [{ status, code, title, detail: null }] } })
/** https://docs.github.com/en/graphql/guides/forming-calls-with-graphql, and the answer to a question that names something nobody has. */
const graph = (type: string, message: string): Pick<Refusal, 'status' | 'body'> => ({ status: 200, body: { data: null, errors: [{ type, path: ['node'], locations: [{ line: 1, column: 3 }], message }] } })
/** https://linear.app/developers/graphql#error-handling: `userPresentableMessage` is for a person, and `message` for a programmer. */
const linear = (status: number, code: string, message: string, said: string): Pick<Refusal, 'status' | 'body'> => ({ status, body: { data: null, errors: [{ message, extensions: { code, type: code.toLowerCase().replaceAll('_', ' '), userPresentableMessage: said } }] } })
const clickup = (status: number, ECODE: string, err: string): Pick<Refusal, 'status' | 'body'> => ({ status, body: { err, ECODE } })
const algolia = (status: number, message: string) => ({ status, body: { message, status } })
const contentful = (status: number, id: string, message: string, details?: Json) => ({ status, body: { requestId: '85f-5fc7-6c80-0a1a-ad3e', sys: { type: 'Error', id }, message, ...(details !== undefined && { details }) } })
const notion = (status: number, code: string, message: string, more: JsonObject = {}): Pick<Refusal, 'status' | 'body'> => ({ status, body: { object: 'error', status, code, message, ...more } })
type Means = Refusal['means']
/** One line of a list: the code, what it means, its status and the words. */
type Line = [code: string, means: Means, status: number, words?: string]
/** https://docs.slack.dev/reference/methods/chat.postMessage#errors: "ok" is false, and the status is nearly always 200. */
const SLACK: readonly Line[] = [
  ['invalid_auth', 'sign_in_needed', 401], ['not_authed', 'sign_in_needed', 401], ['token_expired', 'sign_in_needed', 401], ['token_revoked', 'sign_in_needed', 401],
  // "Authentication token is for a deleted user or workspace"
  ['account_inactive', 'sign_in_needed', 401],
  ['missing_scope', 'not_allowed', 403], ['not_allowed_token_type', 'not_allowed', 403], ['no_permission', 'not_allowed', 403], ['access_denied', 'not_allowed', 403], ['not_in_channel', 'not_allowed', 403],
  // "A workspace preference prevents the authenticated user from posting", "Cannot post any message into a read-only channel": its administrators may
  ['restricted_action', 'not_allowed', 403], ['restricted_action_read_only_channel', 'not_allowed', 403],
  // "Cannot post top-level messages into a thread-only channel": nobody can
  ['restricted_action_thread_only_channel', 'server_refused', 403],
  ['channel_not_found', 'not_found', 404], ['thread_not_found', 'not_found', 404], ['file_not_found', 'not_found', 404], ['file_deleted', 'not_found', 404], ['message_not_found', 'not_found', 404], ['user_not_found', 'not_found', 404], ['users_not_found', 'not_found', 404],
  ['is_archived', 'server_refused', 403], ['msg_too_long', 'server_refused', 400], ['message_limit_exceeded', 'server_refused', 403], ['messages_tab_disabled', 'server_refused', 403], ['storage_limit_reached', 'server_refused', 403],
  ['ratelimited', 'too_many_calls', 429], ['rate_limited', 'too_many_calls', 429],
]
/** https://developers.google.com/workspace/drive/api/guides/handle-errors: a limit is a 403 there too, and no right that is missing. */
const GOOGLE: readonly Line[] = [
  ['userRateLimitExceeded', 'too_many_calls', 403, 'User Rate Limit Exceeded'], ['rateLimitExceeded', 'too_many_calls', 403, 'Rate Limit Exceeded'],
  ['sharingRateLimitExceeded', 'too_many_calls', 403, 'Rate limit exceeded. User message: "These item(s) could not be shared because a rate limit was exceeded: Plan.txt"'],
  ['dailyLimitExceeded', 'day_used_up', 403, 'Daily Limit Exceeded'], ['quotaExceeded', 'day_used_up', 403, 'Quota exceeded'], ['conditionNotMet', 'version_changed', 412, 'Precondition Failed'],
  ['storageQuotaExceeded', 'server_refused', 403, "The user's Drive storage quota has been exceeded."],
  ['activeItemCreationLimitExceeded', 'server_refused', 403, 'This account has exceeded the creation limit of 500 million items. To create more items, permanently delete some items.'],
  ['numChildrenInNonRootLimitExceeded', 'server_refused', 403, "The limit for this folder's number of children (files and folders) has been exceeded."],
  ['teamDriveFileLimitExceeded', 'server_refused', 403, 'The file limit for this shared drive has been exceeded.'], ['teamDriveHierarchyTooDeep', 'server_refused', 403, 'The shared drive hierarchy depth will exceed the limit.'],
  ['myDriveHierarchyDepthLimitExceeded', 'server_refused', 403, "Your My Drive can't contain more than 100 levels of folders."],
  // https://developers.google.com/workspace/drive/api/guides/manage-downloads
  ['exportSizeLimitExceeded', 'server_refused', 403, 'This file is too large to be exported.'], ['cannotDownloadAbusiveFile', 'server_refused', 403, 'This file has been identified as malware or spam and cannot be downloaded.'],
  ['cannotDownloadFile', 'server_refused', 403, 'This file cannot be downloaded by the user.'],
]
/** https://developer.box.com/guides/api-calls/permissions-and-errors/common-errors */
const BOX: readonly Line[] = [
  ['unauthorized', 'sign_in_needed', 401, 'Unauthorized'], ['invalid_token', 'sign_in_needed', 401, 'The access token provided is invalid.'],
  ['access_denied_insufficient_permissions', 'not_allowed', 403, 'Access denied – insufficient permission'], ['insufficient_scope', 'not_allowed', 403, 'The request requires higher privileges than provided by the access token.'], ['forbidden', 'not_allowed', 403],
  ['not_found', 'not_found', 404], ['trashed', 'not_found', 404, 'Item is trashed'], ['not_trashed', 'not_found', 404, 'Item is not trashed'], ['method_not_allowed', 'not_found', 405, 'Method Not Allowed'],
  ['precondition_failed', 'version_changed', 412, 'The resource has been modified. Retrieve the resource again and retry'], ['sync_state_precondition_failed', 'version_changed', 412, 'The resource has been modified. Retrieve the resource again and retry'],
  ['rate_limit_exceeded', 'too_many_calls', 429, 'Request rate limit exceeded, try again later.'], ['operation_blocked_temporary', 'in_use', 409, 'The operation is blocked by another ongoing operation'],
  ['name_temporarily_reserved', 'still_running', 409, 'The item name is reserved by another processing item. Wait 60 seconds and then retry the request'],
  ['access_denied_item_locked', 'in_use', 403, 'Access denied – item locked'], ['file_size_limit_exceeded', 'server_refused', 403, "File size exceeds the folder owner's file size limit"],
  ['storage_limit_exceeded', 'server_refused', 403, 'Account storage limit reached'], ['forbidden_by_policy', 'server_refused', 403, 'Access denied – Blocked by Shield Access Policy'],
  ['folder_not_empty', 'server_refused', 400, 'Cannot delete – folder not empty'], ['user_already_collaborator', 'server_refused', 400, 'User is already a collaborator'],
]
/** From the whole to its part, and the last word that means something counts. https://docs.dropboxapi.com/dropbox-api/docs/error-handling */
const DROPBOX: ReadonlyArray<[code: string, means: Means, status: number, summary: string]> = [
  ['expired_access_token', 'sign_in_needed', 401, 'expired_access_token/'], ['invalid_access_token', 'sign_in_needed', 401, 'invalid_access_token/..'], ['user_suspended', 'sign_in_needed', 401, 'user_suspended/.'],
  ['missing_scope', 'not_allowed', 401, 'missing_scope/..'], ['no_permission', 'not_allowed', 422, 'no_permission/'], ['no_write_permission', 'not_allowed', 409, 'path/no_write_permission/..'],
  ['not_a_member', 'not_allowed', 409, 'access_error/not_a_member/...'], ['access_error', 'not_allowed', 409, 'access_error/unmounted/..'], ['access_denied', 'not_allowed', 409, 'access_denied/.'],
  ['not_found', 'not_found', 409, 'path/not_found/..'], ['invalid_file', 'not_found', 409, 'access_error/invalid_file/.'], ['invalid_id', 'not_found', 409, 'access_error/invalid_id/..'],
  ['too_many_requests', 'too_many_calls', 429, 'too_many_requests/..'], ['too_many_write_operations', 'too_many_calls', 429, 'too_many_write_operations/..'],
  ['conflict', 'server_refused', 409, 'path/conflict/file/..'], ['insufficient_space', 'server_refused', 409, 'path/insufficient_space/...'], ['disallowed_name', 'server_refused', 409, 'path/disallowed_name/..'],
  ['malformed_path', 'server_refused', 409, 'path/malformed_path/..'], ['team_folder', 'server_refused', 409, 'path_write/team_folder/..'], ['locked', 'in_use', 409, 'path/locked/.'],
  ['restricted_content', 'server_refused', 409, 'path/restricted_content/..'], ['email_unverified', 'server_refused', 409, 'access_error/email_unverified/..'], ['insufficient_plan', 'server_refused', 409, 'insufficient_plan/..'],
  ['cant_share_outside_team', 'server_refused', 409, 'cant_share_outside_team/.'], ['upload_traffic_limit_reached', 'server_refused', 409, 'upload_traffic_limit_reached/..'],
]
/**
 * https://developers.docusign.com/docs/esign-rest-api/esign101/error-codes/troubleshooting-common-errors/, and for the limits
 * https://community.docusign.com/esignature-api-63/updated-api-error-messages-and-http-status-codes-26920
 */
const DOCUSIGN: readonly Line[] = [
  ['AUTHORIZATION_INVALID_TOKEN', 'sign_in_needed', 401, 'The access token provided is expired, revoked or malformed.'], ['USER_AUTHENTICATION_FAILED', 'sign_in_needed', 401, 'One or both of Username and Password are invalid. Invalid access token.'],
  ['PARTNER_AUTHENTICATION_FAILED', 'sign_in_needed', 401, 'The specified Integrator Key was not found or is disabled.'], ['USER_LACKS_MEMBERSHIP', 'not_allowed', 401, 'The UserID does not have a valid membership in this Account.'],
  ['USER_DOES_NOT_BELONG_TO_SPECIFIED_ACCOUNT', 'not_allowed', 401, 'The specified User is not a member of the specified Account.'], ['USER_LACKS_PERMISSIONS', 'not_allowed', 401, 'This User lacks sufficient permissions.'],
  ['ACCOUNT_LACKS_PERMISSIONS', 'not_allowed', 401, 'This Account lacks sufficient permissions.'], ['ACCOUNT_NOT_AUTHORIZED_FOR_ENVELOPE', 'not_allowed', 400, 'This account is not authorized to access the requested envelope.'],
  ['USER_NOT_ENVELOPE_SENDER_OR_RECIPIENT', 'not_allowed', 400, 'This user is not the sender or a recipient of the envelope. Only the sender or a recipient of the envelope may perform the requested operation.'],
  ['ENVELOPE_DOES_NOT_EXIST', 'not_found', 400, 'The envelope specified does not exist.'], ['DOCUMENT_DOES_NOT_EXIST', 'not_found', 404, 'The document specified was not found.'], ['RESOURCE_NOT_FOUND', 'not_found', 404, 'The URL provided does not resolve to a resource.'],
  ['INVALID_REQUEST_PARAMETER', 'server_refused', 400, 'The request contained at least one invalid parameter.'], ['INVALID_EMAIL_ADDRESS_FOR_RECIPIENT', 'server_refused', 400, 'The email address for the recipient is invalid. The recipient Id follows. 1'],
  ['INVALID_USERNAME_FOR_RECIPIENT', 'server_refused', 400, 'The user name for the recipient is invalid.'], ['ENVELOPE_HAS_DUPLICATE_RECIPIENTS', 'server_refused', 400, 'The specified envelope has duplicate recipients.'],
  ['ENVELOPE_IS_INCOMPLETE', 'server_refused', 400, 'The Envelope is not Complete. A Complete Envelope Requires Documents, Recipients, Tabs, and a Subject Line.'],
  ['NO_DOCUMENT_RECEIVED', 'server_refused', 400, 'The document element did not contain the encoded document, or there is a problem with the encoding.'], ['UNABLE_TO_LOAD_DOCUMENT', 'server_refused', 400, 'Unable to load the document.'],
  ['PDF_VALIDATION_FAILED', 'server_refused', 400, 'The validation of the PDF file failed.'], ['ANCHOR_TAB_STRING_NOT_FOUND', 'server_refused', 400, 'The specified Anchor Tab string was not found in the document.'],
  ['ONESIGNALLSIGN_NOT_SATISFIED', 'server_refused', 400, 'Freeform signing is not allowed for your account because it conflicts with other settings, please place signing tabs for each signer.'],
  ['ENVELOPE_ALLOWANCE_EXCEEDED', 'server_refused', 400, 'This account is out of credits. Ask your administrator to add more.'], ['ENVELOPE_SEND_LIMIT_EXCEEDED', 'server_refused', 400],
  ['ENVELOPE_DRAFT_LIMIT_EXCEEDED', 'server_refused', 400, 'Your Drafts folder is full. Please Send or Delete draft transactions to re-enable the ability to save more drafts.'],
  ['RECIPIENT_LIMIT_EXCEEDED', 'server_refused', 400, 'You have reached the maximum number of recipients allowed for a single transaction.'], ['DOCUMENT_LIMIT_EXCEEDED', 'server_refused', 400, 'You have reached the maximum number of documents.'],
  ['DOCUMENT_SIZE_LIMIT_EXCEEDED', 'server_refused', 400, 'You have reached the maximum upload limit allowed for a single transaction.'], ['PLAN_ITEM_NOT_ENABLED', 'server_refused', 400, 'A request plan item is not enabled for this account.'],
  ['ENVELOPE_CANNOT_VOID_INVALID_STATE', 'server_refused', 400, "Only envelopes in the 'Sent' or 'Delivered' states may be voided."], ['ENVELOPE_INVALID_STATUS', 'server_refused', 400, 'Invalid envelope status. The envelope is not in draft state.'],
  ['EDIT_LOCK_NOT_LOCK_OWNER', 'in_use', 400, 'The user is not the owner of the lock. The envelope is locked by another user or in another application.'], ['EDIT_LOCK_ENVELOPE_ALREADY_LOCKED', 'in_use', 400, 'The envelope is already locked.'],
  ...['HOURLY_APIINVOCATION_LIMIT_EXCEEDED', 'BURST_APIINVOCATION_LIMIT_EXCEEDED', 'HOURLY_ENVELOPE_POLLING_LIMIT_EXCEEDED', 'BURST_ENVELOPE_POLLING_LIMIT_EXCEEDED', 'Hourly_APIInvocation_Envelope_Limit_Exceeded', 'Burst_APIInvocation_Envelope_Limit_Exceeded']
    // before the summer of 2026 it was 400
    .map((code): Line => [code, 'too_many_calls', 400, 'Please try again later.']),
  ['API_REQUEST_IS_THROTTLED', 'too_many_calls', 429],
]
/** https://developer.salesforce.com/docs/atlas.en-us.api_rest.meta/api_rest/errorcodes.htm */
const SALESFORCE: readonly Line[] = [
  ['INVALID_SESSION_ID', 'sign_in_needed', 401, 'Session expired or invalid'], ['REQUEST_LIMIT_EXCEEDED', 'day_used_up', 403, 'TotalRequests Limit exceeded.'],
  ['API_DISABLED_FOR_ORG', 'not_allowed', 403, 'The REST API is not enabled for this Organization.'], ['API_CURRENTLY_DISABLED', 'not_allowed', 403, 'API is currently disabled for this user.'],
  ['INSUFFICIENT_ACCESS', 'not_allowed', 403, 'insufficient access rights on object id'], ['INSUFFICIENT_ACCESS_OR_READONLY', 'not_allowed', 400, 'insufficient access rights on object id'],
  ['INSUFFICIENT_ACCESS_ON_CROSS_REFERENCE_ENTITY', 'not_allowed', 400, 'insufficient access rights on cross-reference id'], ['NOT_FOUND', 'not_found', 404, 'The requested resource does not exist'], ['ENTITY_IS_DELETED', 'not_found', 400, 'entity is deleted'],
  ['UNABLE_TO_LOCK_ROW', 'in_use', 400, 'unable to obtain exclusive access to this record or 1 records'], ['SERVER_UNAVAILABLE', 'too_many_calls', 503, 'Server Unavailable'],
]
const salesforce = (status: number, errorCode: string, message: string): Pick<Refusal, 'status' | 'body'> => ({ status, body: [{ message, errorCode }] })
const sap = (status: number, code: string, value: string): Pick<Refusal, 'status' | 'body' | 'means'> => ({ status, body: { error: { code, message: { lang: 'en', value } } }, means: 'in_use' })
/** https://shopify.dev/docs/api/admin-graphql/latest#status-and-error-codes */
const shopify = (code: string, message: string): Pick<Refusal, 'status' | 'body'> => ({ status: 200, body: { errors: [{ message, extensions: { code } }] } })
const stripe = (status: number, code: string, message: string, type = 'invalid_request_error'): Pick<Refusal, 'status' | 'body'> => ({ status, body: { error: { type, code, message, doc_url: `https://docs.stripe.com/error-codes/${code.replaceAll('_', '-')}` } } })
const workday = (status: number, code: string, error: string): Pick<Refusal, 'status' | 'body'> => ({ status, body: { error, errors: [{ error, code }] } })
const intercom = (status: number, code: string, message: string): Pick<Refusal, 'status' | 'body'> => ({ status, body: { type: 'error.list', request_id: '0', errors: [{ code, message }] } })
const dynamics = (status: number, code: string, message: string): Pick<Refusal, 'status' | 'body'> => ({ status, body: { error: { code, message } } })
const telegram = (error_code: number, description: string): Pick<Refusal, 'status' | 'body'> => ({ status: error_code, body: { ok: false, error_code, description } })
const discord = (status: number, code: number, message: string): Pick<Refusal, 'status' | 'body'> => ({ status, body: { message, code } })

/** The newer services of Google Maps: https://github.com/googleapis/googleapis/blob/master/google/api/error_reason.proto */
const maps = (status: number, word: string, reason: string, message: string): Pick<Refusal, 'status' | 'body'> => ({ status, body: { error: { code: status, message, status: word, details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason, domain: 'googleapis.com', metadata: { service: 'routes.googleapis.com' } }] } } })
/** The older ones say it with 200: https://developers.google.com/maps/documentation/timezone/requests-timezone#timezone-responses */
const oldMaps = (status: string, message: string): Pick<Refusal, 'status' | 'body' | 'as'> => ({ status: 200, body: { status, errorMessage: message }, as: 'read-time-zone' })

export const REFUSALS: Readonly<Record<string, readonly Refusal[]>> = {
  // https://developer.atlassian.com/cloud/jira/platform/rest/v3/intro/#status-codes
  jira: [
    { entry: 'codes.401', status: 401, body: { code: 401, message: 'Unauthorized' }, means: 'sign_in_needed' },
    { entry: 'scope does not match', status: 401, body: GATE, means: 'not_allowed' },
  ],
  // https://confluence.atlassian.com/enterprise/using-personal-access-tokens-1026032365.html
  'jira-data-center': [{ entry: 'codes.401', status: 401, body: { message: 'Client must be authenticated to access this resource.', 'status-code': 401 }, means: 'sign_in_needed' }],
  confluence: [
    { entry: 'codes.CONFLICT', ...wiki(409, 'CONFLICT', 'Version must be incremented when updating a page. Current Version: [3]. Provided version: [3]'), means: 'version_changed' },
    { entry: 'approval', ...wiki(409, 'CONFLICT', 'The page needs an approval before it can be published'), means: 'server_refused' },
    { entry: 'scope does not match', status: 401, body: GATE, means: 'not_allowed' },
    // whoever may read a page and not change it hears that it is not there
    { entry: 'not found', ...wiki(404, 'NOT_FOUND', 'Not Found'), means: 'not_allowed', read: 'not_found' },
  ],
  // https://developer.atlassian.com/server/confluence/confluence-rest-api-examples/
  'confluence-data-center': [
    { entry: 'codes.401', status: 401, body: { statusCode: 401, message: 'Client must be authenticated to access this resource.' }, means: 'sign_in_needed' },
    { entry: 'codes.409', status: 409, body: { statusCode: 409, data: { authorized: false, valid: true, errors: [], successful: false }, message: 'Version must be incremented on update. Current version is: 3', reason: 'Conflict' }, means: 'version_changed' },
  ],
  // https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api
  github: [
    { entry: 'codes.missing_field', status: 422, body: { message: 'Validation Failed', errors: [{ resource: 'Issue', field: 'title', code: 'missing_field' }], status: '422' }, means: 'server_refused' },
    { entry: 'rate limit', status: 403, headers: { 'retry-after': '60' }, body: { message: 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.' }, means: 'too_many_calls' },
    { entry: 'does not match', status: 409, body: { message: 'README.md does not match 95b966ae1c166bd92f8ae7d1c313e738c731dfc3', status: '409' }, means: 'version_changed' },
    { entry: "wasn't supplied", status: 422, body: { message: 'Invalid request.\n\n"sha" wasn\'t supplied.', status: '422' }, means: 'version_changed' },
    { entry: 'not a fast forward', status: 422, body: { message: 'Update is not a fast forward', status: '422' }, means: 'version_changed' },
    { entry: 'expected head sha', status: 422, body: { message: "expected head sha didn't match current head ref.", status: '422' }, means: 'version_changed' },
    { entry: 'Not Found', status: 404, body: { message: 'Not Found', status: '404' }, means: 'not_allowed', read: 'not_found' },
    { entry: 'says_no.NOT_FOUND', ...graph('NOT_FOUND', "Could not resolve to a node with the global id of 'x'."), means: 'not_found' },
    { entry: 'says_no.FORBIDDEN', ...graph('FORBIDDEN', 'Resource not accessible by personal access token'), means: 'not_allowed' },
    { entry: 'says_no.INSUFFICIENT_SCOPES', ...graph('INSUFFICIENT_SCOPES', "Your token has not been granted the required scopes to execute this query. The 'id' field requires one of the following scopes: ['read:project']."), means: 'not_allowed' },
    { entry: 'says_no.RATE_LIMITED', ...graph('RATE_LIMITED', 'API rate limit exceeded for user ID 1.'), means: 'too_many_calls' },
  ],
  // the limit answers 400: https://linear.app/developers/rate-limiting
  linear: [
    { entry: 'codes.AUTHENTICATION_ERROR', ...linear(401, 'AUTHENTICATION_ERROR', 'Authentication required, not authenticated', 'You need to authenticate to access this operation.'), means: 'sign_in_needed' },
    { entry: 'codes.FORBIDDEN', ...linear(400, 'FORBIDDEN', 'Invalid scope: `write` required', 'Your access does not have the scope for this.'), means: 'not_allowed' },
    { entry: 'codes.RATELIMITED', ...linear(400, 'RATELIMITED', 'Rate limit exceeded', 'Rate limit exceeded. Only 2500 requests are allowed per 1 hour.'), means: 'too_many_calls' },
    { entry: 'INPUT_ERROR entity not found', ...linear(200, 'INPUT_ERROR', 'Entity not found: Issue', 'Could not find referenced Issue.'), means: 'not_found' },
    { entry: 'INVALID_INPUT entity not found', ...linear(200, 'INVALID_INPUT', 'Entity not found: Issue', 'Could not find referenced Issue.'), means: 'not_found' },
    { entry: 'says_no.INPUT_ERROR', ...linear(200, 'INPUT_ERROR', 'Argument Validation Error', 'priority must not be greater than 4.'), means: 'server_refused' },
    { entry: 'says_no.INVALID_INPUT', ...linear(200, 'INVALID_INPUT', 'Argument Validation Error', 'priority must not be greater than 4.'), means: 'server_refused' },
    { entry: 'says_no.USAGE_LIMIT_EXCEEDED', ...linear(200, 'USAGE_LIMIT_EXCEEDED', 'Usage limit exceeded', 'Your workspace has as many issues as its plan allows.'), means: 'server_refused' },
    { entry: 'says_no.FEATURE_NOT_ACCESSIBLE', ...linear(200, 'FEATURE_NOT_ACCESSIBLE', 'Feature not accessible', 'The plan of your workspace does not have this.'), means: 'server_refused' },
    { entry: 'says_no.FORBIDDEN', ...linear(200, 'FORBIDDEN', 'You are not authorized to perform this action', 'You are not allowed to change this.'), means: 'not_allowed' },
    { entry: 'says_no.AUTHENTICATION_ERROR', ...linear(200, 'AUTHENTICATION_ERROR', 'Authentication required, not authenticated', 'You need to authenticate to access this operation.'), means: 'sign_in_needed' },
    { entry: 'says_no.RATELIMITED', ...linear(200, 'RATELIMITED', 'Rate limit exceeded', 'Rate limit exceeded. Only 2500 requests are allowed per 1 hour.'), means: 'too_many_calls' },
  ],
  // https://developers.asana.com/docs/errors
  asana: [{ entry: 'codes.unauthorized', status: 401, body: { errors: [{ message: 'Not Authorized', code: 'unauthorized', help: 'For more information on API status codes and how to handle them, read the docs on errors.' }] }, means: 'sign_in_needed' }],
  // https://developer.atlassian.com/cloud/trello/guides/rest-api/status-codes/ and .../rate-limits/
  // The last two are in no document of Trello, but in answers that developers show: https://community.developer.atlassian.com/t/75410 and /t/80222
  trello: [
    { entry: 'codes.API_TOKEN_LIMIT_EXCEEDED', status: 429, body: { error: 'API_TOKEN_LIMIT_EXCEEDED', message: 'Rate limit exceeded' }, means: 'too_many_calls' },
    { entry: 'codes.API_KEY_LIMIT_EXCEEDED', status: 429, body: { error: 'API_KEY_LIMIT_EXCEEDED', message: 'Rate limit exceeded' }, means: 'too_many_calls' },
    { entry: 'permission requested', status: 401, body: 'unauthorized card permission requested', means: 'not_allowed' },
    { entry: 'read-only workspace', status: 401, body: 'Unauthorized for read-only workspace', means: 'not_allowed' },
    { entry: 'codes.BOARD_TOO_MANY_OPEN_LISTS', status: 401, body: { error: 'BOARD_TOO_MANY_OPEN_LISTS', message: 'Board has too many open lists' }, means: 'server_refused' },
  ],
  // "Token not found": somebody has taken the access back. "Team not authorized": its person has not chosen this workspace. https://developer.clickup.com/docs/common_errors
  clickup: [
    { entry: 'codes.OAUTH_017', ...clickup(400, 'OAUTH_017', 'Authorization header required'), means: 'sign_in_needed' },
    ...['OAUTH_019', 'OAUTH_021', 'OAUTH_025', 'OAUTH_077'].map((code): Refusal => ({ entry: `codes.${code}`, ...clickup(401, code, 'Token not found'), means: 'sign_in_needed' })),
    // it writes "Team not authorized" beside them, which says it by itself (below). So the code is alone here
    ...['OAUTH_023', 'OAUTH_026', 'OAUTH_027'].map((code): Refusal => ({ entry: `codes.${code}`, ...clickup(401, code, ''), means: 'not_allowed' })),
    // the same with the other numbers that the document has for it
    { entry: 'not authorized', ...clickup(401, 'OAUTH_035', 'Team not authorized'), means: 'not_allowed' },
    { entry: 'access', ...clickup(401, 'ACCESS_015', 'You do not have access to this task'), means: 'not_allowed' },
    { entry: 'codes.APP_002', ...clickup(429, 'APP_002', 'Rate limit reached'), means: 'too_many_calls' },
  ],
  // https://developers.notion.com/reference/status-codes
  notion: [
    { entry: 'codes.unauthorized', ...notion(401, 'unauthorized', 'API token is invalid.'), means: 'sign_in_needed' },
    { entry: 'codes.restricted_resource', ...notion(403, 'restricted_resource', 'API token does not have access to this resource.'), means: 'not_allowed' },
    // a row is read with the fields of its database, so there it is the input that names a database which is not there
    { entry: 'codes.object_not_found', ...notion(404, 'object_not_found', 'Could not find page with ID: 0. Make sure the relevant pages and databases are shared with your connection.'), means: 'not_found', read: 'bad_input' },
    { entry: 'codes.conflict_error', ...notion(409, 'conflict_error', 'Conflict occurred while saving. Please try again.'), means: 'in_use' },
    { entry: 'codes.rate_limited', ...notion(429, 'rate_limited', 'You have been rate limited. Please try again later.', { additional_data: { rate_limit_reason: 'public_api_request_rate_limit', retry_after: '1' } }), means: 'too_many_calls' },
    { entry: 'public_api_request_blocked', ...notion(429, 'rate_limited', 'This connection\'s API access has been restricted.', { additional_data: { rate_limit_reason: 'public_api_request_blocked' } }), means: 'not_allowed' },
  ],
  // the same code stands in an answer that is good and in one that is not
  slack: SLACK.flatMap(([code, means, status]): Refusal[] => {
    const body = { ok: false, error: code, ...(code === 'missing_scope' && { needed: 'chat:write', provided: 'channels:read' }) }
    return [{ entry: `codes.${code}`, status, body, means }, { entry: `says_no.${code}`, status: 200, body, means }]
  }),
  'google-workspace': GOOGLE.map(([code, means, status, message = '']) => ({ entry: `codes.${code}`, status, body: { error: { code: status, message, errors: [{ domain: 'usageLimits', reason: code, message }] } }, means })),
  'google-maps': [
    { entry: 'codes.API_KEY_INVALID', ...maps(400, 'INVALID_ARGUMENT', 'API_KEY_INVALID', 'API key not valid. Please pass a valid API key.'), means: 'sign_in_needed' },
    { entry: 'codes.CREDENTIALS_MISSING', ...maps(401, 'UNAUTHENTICATED', 'CREDENTIALS_MISSING', 'Request is missing required authentication credential.'), means: 'sign_in_needed' },
    { entry: 'codes.SERVICE_DISABLED', ...maps(403, 'PERMISSION_DENIED', 'SERVICE_DISABLED', 'Routes API has not been used in project 0 before or it is disabled.'), means: 'not_allowed' },
    { entry: 'codes.API_KEY_SERVICE_BLOCKED', ...maps(403, 'PERMISSION_DENIED', 'API_KEY_SERVICE_BLOCKED', 'Requests to this API routes.googleapis.com method are blocked.'), means: 'not_allowed' },
    ...['API_KEY_IP_ADDRESS_BLOCKED', 'API_KEY_HTTP_REFERRER_BLOCKED', 'API_KEY_ANDROID_APP_BLOCKED', 'API_KEY_IOS_APP_BLOCKED'].map((reason): Refusal => ({ entry: `codes.${reason}`, ...maps(403, 'PERMISSION_DENIED', reason, 'The provided API key has a restriction, and this call violates it.'), means: 'server_refused' })),
    { entry: 'codes.BILLING_DISABLED', ...maps(403, 'PERMISSION_DENIED', 'BILLING_DISABLED', 'This API method requires billing to be enabled.'), means: 'server_refused' },
    { entry: 'codes.CONSUMER_SUSPENDED', ...maps(403, 'PERMISSION_DENIED', 'CONSUMER_SUSPENDED', "Permission denied: Consumer 'projects/0' has been suspended."), means: 'server_refused' },
    { entry: 'codes.RATE_LIMIT_EXCEEDED', ...maps(429, 'RESOURCE_EXHAUSTED', 'RATE_LIMIT_EXCEEDED', "Quota exceeded for quota metric 'Requests' and limit 'Requests per minute' of service 'routes.googleapis.com'."), means: 'too_many_calls' },
    { entry: 'codes.RESOURCE_QUOTA_EXCEEDED', ...maps(429, 'RESOURCE_EXHAUSTED', 'RESOURCE_QUOTA_EXCEEDED', 'Quota exceeded.'), means: 'too_many_calls' },
    { entry: 'per day', ...maps(429, 'RESOURCE_EXHAUSTED', 'RATE_LIMIT_EXCEEDED', "Quota exceeded for quota metric 'Requests' and limit 'Requests per day' of service 'routes.googleapis.com'."), means: 'day_used_up' },
    { entry: 'PerDay', ...maps(429, 'RESOURCE_EXHAUSTED', 'RATE_LIMIT_EXCEEDED', "Quota exceeded for quota metric 'SearchTextRequest' and limit 'SearchTextRequestPerDay' of service 'places.googleapis.com'."), means: 'day_used_up' },
    { entry: 'says_no.ZERO_RESULTS', ...oldMaps('ZERO_RESULTS', ''), means: 'not_found' },
    { entry: 'says_no.DATA_NOT_AVAILABLE', ...oldMaps('DATA_NOT_AVAILABLE', ''), means: 'not_found' },
    { entry: 'says_no.INVALID_REQUEST', ...oldMaps('INVALID_REQUEST', ''), means: 'server_refused' },
    { entry: 'says_no.UNKNOWN_ERROR', ...oldMaps('UNKNOWN_ERROR', ''), means: 'still_running' },
    { entry: 'says_no.OVER_QUERY_LIMIT', ...oldMaps('OVER_QUERY_LIMIT', 'You have exceeded your rate-limit for this API.'), means: 'too_many_calls' },
    { entry: 'says_no.OVER_DAILY_LIMIT', ...oldMaps('OVER_DAILY_LIMIT', 'You have exceeded your daily request quota for this API.'), means: 'server_refused' },
    { entry: 'says_no.REQUEST_DENIED', ...oldMaps('REQUEST_DENIED', 'This API is not activated on your API project.'), means: 'not_allowed' },
    { entry: 'REQUEST_DENIED API key is invalid', ...oldMaps('REQUEST_DENIED', 'The provided API key is invalid. '), means: 'sign_in_needed' },
    { entry: 'REQUEST_DENIED is not authorized to use this API key', ...oldMaps('REQUEST_DENIED', 'This IP, site or mobile application is not authorized to use this API key.'), means: 'server_refused' },
    { entry: 'enable Billing', ...oldMaps('REQUEST_DENIED', 'You must enable Billing on the Google Cloud Project.'), means: 'server_refused' },
    { entry: '403 API key is invalid', status: 403, body: 'The Google Maps Platform server rejected your request. The provided API key is invalid. ', means: 'sign_in_needed' },
    { entry: '403 is not authorized to use this API key', status: 403, body: 'The Google Maps Platform server rejected your request. This IP, site or mobile application is not authorized to use this API key.', means: 'server_refused' },
  ],
  // https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api#api-error-details, and /shared/api-guide/concepts/error-handling
  linkedin: [
    { entry: 'codes.ACCESS_DENIED', status: 403, body: { status: 403, code: 'ACCESS_DENIED', message: 'Not enough permissions to access: partnerApiPostsExternal.CREATE' }, means: 'not_allowed' },
    { entry: 'codes.EMPTY_ACCESS_TOKEN', status: 401, body: { status: 401, code: 'EMPTY_ACCESS_TOKEN', message: 'Empty oauth2 access token' }, means: 'sign_in_needed' },
    { entry: 'codes.NOT_FOUND', status: 404, body: { status: 404, code: 'NOT_FOUND', message: 'Could not find entity' }, means: 'not_found' },
    { entry: 'codes.CONFLICT', status: 409, body: { status: 409, code: 'CONFLICT', message: 'A write conflict occurred. Retry the request.' }, means: 'in_use' },
    { entry: 'throttle limit for calls', status: 429, body: { status: 429, code: 'TOO_MANY_REQUESTS', message: 'Resource level throttle limit for calls to this resource is reached.' }, means: 'day_used_up' },
  ],
  // https://docs.x.com/fundamentals/response-codes-and-errors, the kinds of problems at the end of https://docs.x.com/x-api/posts/create-post, and https://docs.x.com/x-api/fundamentals/rate-limits
  x: [
    ...([
      ['resource-not-found', 404, 'not_found', 'Could not find post with id: [12].'], ['dm-conversation-not-found', 404, 'not_found', 'The conversation was not found.'], ['dm-recipient-not-found', 404, 'not_found', 'The recipient of the message was not found.'],
      ['not-authorized-for-resource', 403, 'not_allowed', 'Sorry, you are not authorized to see the post with id: [12].'], ['not-authorized-for-field', 403, 'not_allowed', 'Field Authorization Error: [non_public_metrics]'], ['field-unauthorized', 403, 'not_allowed', 'Field Authorization Error: [non_public_metrics]'],
      ['disallowed-resource', 403, 'not_allowed', 'You may not see this.'], ['missing-scopes', 403, 'not_allowed', 'This request requires the OAuth 2.0 scope tweet.write.'], ['client-forbidden', 403, 'server_refused', 'You must use keys and tokens from a developer App that is attached to a Project.'],
      ['credits-depleted', 402, 'server_refused', 'Your enrolled account does not have any credits to fulfill this request.'], ['spend-cap-reached', 403, 'server_refused', 'Your enrolled account has reached its billing cycle spend cap.'], ['usage-capped', 429, 'server_refused', 'Usage cap exceeded: Monthly product cap'],
      ['user-suspended', 403, 'server_refused', 'The authenticated user is suspended and cannot perform this action.'], ['user-deactivated', 403, 'server_refused', 'The authenticated user is deactivated.'], ['dm-safety-rejected', 403, 'server_refused', 'The message was rejected.'],
      ['dm-safety-limited', 403, 'server_refused', 'The account may not send messages for now.'], ['dm-bad-url', 400, 'server_refused', 'The message has an address that is not allowed.'], ['dm-recipient-not-accepting', 403, 'server_refused', 'The recipient does not accept Direct Messages from this account.'],
      ['dm-recipient-blocks-sender', 403, 'server_refused', 'The recipient has blocked the sender.'], ['dm-recipient-cannot-receive', 403, 'server_refused', 'The recipient cannot get messages.'], ['dm-sender-not-permitted', 403, 'server_refused', 'The sender may not send messages.'],
      ['dm-rate-limited', 429, 'too_many_calls', 'Too many messages.'], ['too-many-requests', 429, 'too_many_calls', 'Too Many Requests'], ['dm-request-in-progress', 409, 'still_running', 'The same message is on its way.'],
      ['idempotency-conflict', 409, 'still_running', 'A request with this Idempotency-Key is on its way.'], ['idempotency-response-unavailable', 409, 'still_running', 'The first request with this Idempotency-Key was done, and its response is not there any more.'],
    ] as const).map(([code, status, means, detail]) => ({ entry: `codes.${code}`, status, body: { title: 'Refused', type: `https://api.x.com/2/problems/${code}`, detail, status }, means })),
    ...([
      ['per 24 hours', 429, 'day_used_up', 'Rate limit exceeded: the per-user limit of 100 requests per 24 hours for this endpoint has been reached (0 requests remaining).'], ['duplicate content', 403, 'server_refused', 'You are not allowed to create a Tweet with duplicate content.'],
      ['Reply to this conversation', 403, 'server_refused', 'Reply to this conversation is not allowed because you have not been mentioned or otherwise engaged by the author of the post you are replying to.'],
      ['reply to a Tweet that is deleted', 403, 'server_refused', 'You attempted to reply to a Tweet that is deleted or not visible to you.'], ['cashtag', 403, 'server_refused', 'Posts created with this App can have one cashtag at most.'],
    ] as const).map(([entry, status, means, detail]) => ({ entry, status, body: { title: 'Forbidden', type: 'about:blank', detail, status }, means })),
  ],
  // https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/error-codes, https://developers.facebook.com/docs/graph-api/guides/error-handling and .../instagram-api-with-instagram-login/messaging-api
  instagram: ([
    ['190', 'sign_in_needed', 400, 190, 463, 'Error validating access token: Session has expired.'], ['10', 'not_allowed', 403, 10, undefined, '(#10) Application does not have permission for this action'], ['200', 'not_allowed', 403, 200, undefined, 'Permissions error'],
    ['4', 'too_many_calls', 400, 4, undefined, '(#4) Application request limit reached'], ['17', 'too_many_calls', 400, 17, undefined, 'User request limit reached'], ['32', 'too_many_calls', 400, 32, undefined, 'Page request limit reached'],
    ['613', 'too_many_calls', 400, 613, undefined, 'Calls to this api have exceeded the rate limit.'], ['80002', 'too_many_calls', 400, 80002, undefined, 'There have been too many calls to this Instagram account.'],
    ['33', 'not_found', 400, 100, 33, "Unsupported get request. Object with ID '12345' does not exist"], ['24', 'not_found', 400, 24, 2207006, 'The media with this number cannot be found'], ['2534014', 'not_found', 400, 100, 2534014, '(#100) No matching user found'],
    ['2207042', 'day_used_up', 400, 9, 2207042, 'You reached maximum number of posts that is allowed to be published by Content Publishing API.'], ['2207051', 'server_refused', 400, 4, 2207051, 'We restrict certain activity to protect our community.'],
    ['2207050', 'server_refused', 400, 25, 2207050, 'The Instagram account is restricted.'], ['25', 'server_refused', 400, 25, undefined, 'The Instagram account is restricted.'],
    ['2534022', 'server_refused', 403, 10, 2534022, '(#10) This message is sent outside of allowed window.'], ['2018278', 'server_refused', 403, 10, 2018278, '(#10) This message is sent outside of allowed window.'], ['551', 'server_refused', 400, 551, undefined, "This person isn't available right now."],
    ['9004', 'server_refused', 400, 9004, 2207052, 'The media could not be fetched from this uri'], ['36000', 'server_refused', 400, 36000, 2207004, 'The image is too large to download. It should be less than 8 MiB.'], ['36001', 'server_refused', 400, 36001, 2207005, 'The image format PNG is not supported.'],
    ['36003', 'server_refused', 400, 36003, 2207009, 'The submitted image with aspect ratio (3.00:1) cannot be published.'], ['36004', 'server_refused', 400, 36004, 2207010, 'The caption was 2300 characters long.'], ['352', 'server_refused', 400, 352, 2207026, 'Unsupported format. Please check whether your video follows our specifications.'],
  ] as const).map(([code, means, status, said, subcode, message]) => ({ entry: `codes.${code}`, status, body: { error: { message, type: 'OAuthException', code: said, ...(subcode !== undefined && { error_subcode: subcode }), fbtrace_id: 'A-made-up' } }, means })).concat([
    { entry: 'not a professional account', status: 400, body: { error: { message: '(#10) The Instagram account is not a professional account.', type: 'OAuthException', code: 10, fbtrace_id: 'A-made-up' } }, means: 'server_refused' } as never,
  ]),
  // https://www.algolia.com/doc/rest-api/search and /rest-api/analytics: an error has a message and its status, and no code
  algolia: [
    { entry: 'codes.402', ...algolia(402, 'Feature not enabled for this application'), means: 'server_refused' },
    { entry: 'codes.403', ...algolia(403, 'Method not allowed with this API key'), means: 'not_allowed' },
    { entry: 'codes.404', ...algolia(404, 'Index products does not exist'), means: 'not_found' },
    { entry: 'codes.429', ...algolia(429, 'Too many requests'), means: 'too_many_calls' },
    { entry: 'Invalid Application-ID or API key', ...algolia(403, 'Invalid Application-ID or API key'), means: 'sign_in_needed' },
    { entry: 'replica', ...algolia(403, 'cannot write to a replica index, write to its primary instead'), means: 'server_refused' },
    { entry: 'quota', ...algolia(403, 'Record quota exceeded. Change plan or delete records.'), means: 'server_refused' },
  ],
  // https://www.contentful.com/developers/docs/references/errors/
  contentful: [
    { entry: 'codes.AccessTokenInvalid', ...contentful(401, 'AccessTokenInvalid', 'The access token you sent could not be found or is invalid.'), means: 'sign_in_needed' },
    { entry: 'codes.AccessDenied', ...contentful(403, 'AccessDenied', 'Forbidden'), means: 'not_allowed' },
    { entry: 'codes.NotFound', ...contentful(404, 'NotFound', 'The resource could not be found.'), means: 'not_found' },
    { entry: 'codes.VersionMismatch', ...contentful(409, 'VersionMismatch', ''), means: 'version_changed' },
    { entry: 'codes.ValidationFailed', ...contentful(422, 'ValidationFailed', 'Validation error', { errors: [{ name: 'required', path: ['fields', 'title', 'de-DE'], details: 'The property "title" is required here' }] }), means: 'server_refused' },
    { entry: 'codes.UnresolvedLinks', ...contentful(422, 'UnresolvedLinks', 'Validation error', { errors: [{ name: 'notResolvable', path: ['fields', 'author', 'en-US'], link: { type: 'Link', linkType: 'Entry', id: 'nobody' } }] }), means: 'server_refused' },
    { entry: 'codes.InvalidEntry', ...contentful(422, 'InvalidEntry', 'Validation error'), means: 'server_refused' },
    { entry: 'codes.UnknownField', ...contentful(422, 'UnknownField', 'A field that was sent is unknown.'), means: 'server_refused' },
    { entry: 'codes.BadRequest', ...contentful(400, 'BadRequest', 'The body of your request must contain a valid JSON object'), means: 'server_refused' },
    { entry: 'codes.InvalidQuery', ...contentful(400, 'InvalidQuery', 'The query you sent was invalid.'), means: 'server_refused' },
    { entry: 'codes.RateLimitExceeded', ...contentful(429, 'RateLimitExceeded', 'You have exceeded the rate limit of the Organization this Space belongs to by making too many API requests within a short timespan.'), headers: { 'X-Contentful-RateLimit-Reset': '1' }, means: 'too_many_calls' },
  ],
  // https://docs.n8n.io/connect/n8n-api/build-and-run/workflows#publish-a-workflow: "then `reason` is `review_required` and `versionId` is present"
  n8n: [{ entry: 'codes.review_required', status: 409, body: { message: 'This version needs a review before it can be published.', reason: 'review_required', versionId: 'e4c4c91a-76d7-4e8a-a15e-02e7822e44c5' }, means: 'server_refused' }],
  // https://developer.instantly.ai/api-reference/campaign/create-campaign: a field that is wrong or does not exist
  instantly: [{ entry: 'codes.FST_ERR_VALIDATION', status: 400, body: { statusCode: 400, code: 'FST_ERR_VALIDATION', error: 'Bad Request', message: 'body/name must NOT have fewer than 1 characters' }, means: 'server_refused' }],
  // https://docs.apollo.io/reference/error-codes, /reference/status-codes, and the examples on the pages of contacts, deals and conversations for what has no code yet
  apollo: [
    { entry: 'codes.AUTHENTICATION', status: 401, body: { error_details: { code: 'AUTH.AUTHENTICATION.API_KEY_INVALID', message: 'This API key is not valid.', suggestions: [], context: {} } }, means: 'sign_in_needed' },
    { entry: 'codes.AUTHORIZATION', status: 403, body: { error_details: { code: 'AUTH.AUTHORIZATION.API_KEY_SCOPE_DENIED', message: 'This API key does not have access to this endpoint.', suggestions: [], context: {} } }, means: 'not_allowed' },
    { entry: 'codes.API_ACCESS_NOT_ENABLED', status: 403, body: { error_details: { code: 'AUTH.AUTHORIZATION.API_ACCESS_NOT_ENABLED', message: 'API access is not enabled for your team.', suggestions: [], context: {} } }, means: 'server_refused' },
    { entry: 'codes.RATE_LIMIT', status: 429, body: { error_details: { code: 'USAGE.RATE_LIMIT.PLATFORM_RATE_LIMIT', message: 'Apollo is temporarily rejecting API requests because of unusually high load across the platform.', suggestions: [], context: {} } }, means: 'too_many_calls' },
    { entry: 'codes.NOT_FOUND', status: 404, body: { error_details: { code: 'WEBHOOK_RESULT.NOT_FOUND.REQUEST_ID_UNKNOWN', message: 'No result with this request_id is known.', suggestions: [], context: {} } }, means: 'not_found' },
    { entry: 'on paid plans', status: 403, body: { message: 'This endpoint is only available to Apollo users on paid plans.' }, means: 'server_refused' },
    { entry: 'Insufficient credits', status: 422, body: { error: 'Insufficient credits. Please upgrade your plan.' }, means: 'server_refused' },
    ...[['does not exist', 'Oops! This contact does not exist in Apollo.'], ['is not a valid ID', 'Parameters misconfigured. 2342432 is not a valid ID'], ['has been deleted', 'This contact has been deleted.'], ['as it is deleted', 'Cannot update contact as it is deleted.'], ['You are not authorized to view this page', 'You are not authorized to view this page.']].map(([entry, error]) => ({ entry: entry!, status: 422, body: { error: error! }, means: 'not_found' as const })),
  ],
  // https://developer.calendly.com/api-docs/error-responses
  calendly: ['Event in the past', 'Event is already canceled'].map((message) => ({ entry: `codes.${message}`, status: 403, body: { title: 'Permission Denied', message }, means: 'server_refused' })),
  // https://help.sap.com/docs/SAP_NETWEAVER_AS_ABAP_FOR_SOH_740/68bf513362174d54b58cddec28794093/ (service that nobody may call), and RFC 6585 for 428: the change came without the version
  'sap-s4hana': [
    { entry: 'codes./IWFND/MED/170', status: 403, body: { error: { code: '/IWFND/MED/170', message: { lang: 'en', value: "No service found for namespace '', name 'API_SUPPLIERINVOICE_PROCESS_SRV', version '0001'" } } }, means: 'not_allowed' },
    { entry: 'statuses.428', status: 428, body: { error: { code: '/IWBEP/CM_MGW_RT/042', message: { lang: 'en', value: 'Precondition required' } } }, means: 'version_changed' },
    // the messages with their numbers: https://www.sapdatasheet.org/abap/msag/v1-042.html, https://userapps.support.sap.com/sap/support/knowledge/en/2464775, https://www.erplingo.com/sap-error-messages/en/m3/m3024
    ...[400, 409].flatMap((status): Refusal[] => [
      { entry: `${status} being processed`, ...sap(status, 'V1/042', 'Sales document 4711 is currently being processed (by user MILLER)') },
      { entry: `${status} already processing`, ...sap(status, 'ME/006', 'User MILLER already processing purchase order 4500000001') },
      { entry: `${status} locked by`, ...sap(status, 'M3/024', 'Valuation data for material 100 is locked by the user MILLER') },
    ]),
  ],
  successfactors: [{ entry: 'codes.NotFoundException', status: 404, body: { error: { code: 'NotFoundException', message: { lang: 'en-US', value: 'Requested entity could not be found.' } } }, means: 'not_found' }],
  workday: [
    { entry: 'codes.S19', ...workday(401, 'S19', 'invalid authorization header or access token'), means: 'sign_in_needed' },
    { entry: 'codes.S21', ...workday(404, 'S21', 'resource not found'), means: 'not_found' },
    { entry: 'codes.S22', ...workday(403, 'S22', 'permission denied'), means: 'not_allowed' },
  ],
  // https://developers.google.com/youtube/v3/docs/errors, and the errors below each method
  youtube: ([
    ['userRateLimitExceeded', 'too_many_calls', 403, 'User Rate Limit Exceeded'], ['rateLimitExceeded', 'too_many_calls', 403, 'Rate Limit Exceeded'], ['uploadRateLimitExceeded', 'too_many_calls', 429, 'The channel has uploaded too many thumbnails recently. Please try the request again later.'],
    ['quotaExceeded', 'day_used_up', 403, 'The request cannot be completed because you have exceeded your quota.'], ['dailyLimitExceeded', 'day_used_up', 403, 'Daily Limit Exceeded'], ['uploadLimitExceeded', 'day_used_up', 400, 'The user has exceeded the number of videos they may upload.'],
    ['conflict', 'version_changed', 409, 'The API request cannot be completed because the requested operation would conflict with an existing item.'], ['insufficientPermissions', 'not_allowed', 403, 'Request had insufficient authentication scopes.'],
    ['youtubeSignupRequired', 'server_refused', 401, 'Unauthorized'], ['ineligibleAccount', 'server_refused', 403, 'The YouTube account used to authorize the API request must be merged with the user\'s Google account.'],
    ['authenticatedUserAccountClosed', 'server_refused', 403, 'The YouTube account of the authenticated user is closed.'], ['authenticatedUserAccountSuspended', 'server_refused', 403, 'The YouTube account of the authenticated user is suspended.'],
    ['authenticatedUserNotChannel', 'server_refused', 403, 'The API server failed to associate the request with a YouTube channel.'], ['unsupportedSupervisedAccount', 'server_refused', 403, 'The authenticated user is a supervised account.'],
    ['channelClosed', 'server_refused', 403, 'The channel has been closed.'], ['channelSuspended', 'server_refused', 403, 'The channel has been suspended.'], ['commentsDisabled', 'server_refused', 403, 'The video has disabled comments.'],
    ['mfkWrite', 'server_refused', 400, 'The API does not support the ability to insert or update a video that has been designated as "made for kids."'], ['operationNotSupported', 'server_refused', 400, 'The API user is not able to insert a comment in reply to the top-level comment.'],
    ['forbiddenPrivacySetting', 'server_refused', 403, 'The request attempts to set an invalid privacy setting for the video.'], ['UPDATE_TITLE_NOT_ALLOWED_DURING_TEST_AND_COMPARE', 'server_refused', 400, 'The title cannot be changed while a test runs.'],
  ] as const).map(([code, means, status, message]) => ({ entry: `codes.${code}`, status, body: { error: { code: status, message, errors: [{ domain: 'youtube.quota', reason: code, message }] } }, means })),
  box: BOX.map(([code, means, status, message = '']) => ({ entry: `codes.${code}`, status, body: { type: 'error', status, code, message, request_id: '0' }, means })),
  dropbox: DROPBOX.map(([code, means, status, error_summary]) => ({ entry: `codes.${code}`, status, body: { error_summary, error: { '.tag': error_summary.split('/')[0]! } }, means })),
  docusign: [
    ...DOCUSIGN.map(([errorCode, means, status, message = '']): Refusal => ({ entry: `codes.${errorCode}`, status, body: { errorCode, message }, means })),
    // https://developers.docusign.com/docs/esign-rest-api/esign101/rules-and-limits/: a connection that is closed because there are too many
    { entry: 'statuses.444', status: 444, body: '', means: 'too_many_calls' },
  ],
  // https://docs.stripe.com/error-codes
  stripe: [
    { entry: 'codes.resource_missing', ...stripe(404, 'resource_missing', "No such charge: 'ch_0'"), means: 'not_found' },
    { entry: 'codes.lock_timeout', ...stripe(429, 'lock_timeout', "This object can't be accessed right now because another API request or Stripe process is currently accessing it."), means: 'in_use' },
    { entry: 'codes.rate_limit', ...stripe(429, 'rate_limit', 'Too many requests hit the API too quickly.'), means: 'too_many_calls' },
    { entry: 'codes.api_key_expired', ...stripe(401, 'api_key_expired', 'Expired API Key provided'), means: 'sign_in_needed' },
    { entry: 'codes.charge_already_refunded', ...stripe(400, 'charge_already_refunded', 'Charge ch_0 has already been refunded.'), means: 'server_refused' },
    { entry: 'codes.charge_disputed', ...stripe(400, 'charge_disputed', 'Charge ch_0 has been charged back; cannot issue a refund.'), means: 'server_refused' },
    { entry: 'codes.refund_disputed_payment', ...stripe(400, 'refund_disputed_payment', "You can't refund a disputed payment."), means: 'server_refused' },
    { entry: 'codes.action_blocked', ...stripe(400, 'action_blocked', 'An approval rule on this account blocks this action.'), means: 'not_allowed' },
    { entry: 'codes.anomalous_money_movement_request', ...stripe(400, 'anomalous_money_movement_request', 'Stripe blocked this request because it detected unusual money movement.'), means: 'not_allowed' },
    // "The idempotency key provided is currently being used in another request"
    { entry: 'statuses.409', ...stripe(409, 'idempotency_key_in_use', 'There is currently another in-progress request using this Idempotent Key.', 'idempotency_error'), means: 'still_running' },
  ],
  shopify: [
    { entry: 'statuses.423', status: 423, body: { errors: 'Locked' }, means: 'server_refused' },
    { entry: 'codes.ACCESS_DENIED', ...shopify('ACCESS_DENIED', 'Access denied for orders field.'), status: 403, means: 'not_allowed' },
    { entry: 'codes.THROTTLED', ...shopify('THROTTLED', 'Throttled'), status: 429, means: 'too_many_calls' },
    { entry: 'says_no.ACCESS_DENIED', ...shopify('ACCESS_DENIED', 'Access denied for orders field. Required access: `read_orders` access scope.'), means: 'not_allowed' },
    { entry: 'says_no.THROTTLED', ...shopify('THROTTLED', 'Throttled'), means: 'too_many_calls' },
    { entry: 'says_no.SHOP_INACTIVE', ...shopify('SHOP_INACTIVE', 'The shop is not active.'), means: 'server_refused' },
    { entry: 'says_no.MAX_COST_EXCEEDED', ...shopify('MAX_COST_EXCEEDED', 'Query cost is 2003, which exceeds the single query max cost limit (1000).'), means: 'server_refused' },
    // it may have been done all the same
    { entry: 'says_no.INTERNAL_SERVER_ERROR', ...shopify('INTERNAL_SERVER_ERROR', 'Internal error. Looks like something went wrong on our end.'), means: 'still_running' },
    { entry: 'says_no.TIMEOUT', ...shopify('TIMEOUT', 'Timeout'), means: 'still_running' },
  ],
  // the text is all that says it: https://core.telegram.org/bots/api#making-requests
  telegram: [
    { entry: 'codes.Bad Request: chat not found', ...telegram(400, 'Bad Request: chat not found'), means: 'not_found' },
    { entry: 'codes.Bad Request: message is too long', ...telegram(400, 'Bad Request: message is too long'), means: 'server_refused' },
    { entry: 'codes.Bad Request: not enough rights to send text messages to the chat', ...telegram(400, 'Bad Request: not enough rights to send text messages to the chat'), means: 'not_allowed' },
    { entry: 'upgraded to a supergroup', ...telegram(400, 'Bad Request: group chat was upgraded to a supergroup chat'), means: 'not_found' },
    { entry: '400 not found', ...telegram(400, 'Bad Request: message to edit not found'), means: 'not_found' },
    { entry: 'enough rights', ...telegram(400, 'Bad Request: not enough rights to manage pinned messages in the chat'), means: 'not_allowed' },
    { entry: 'administrator rights', ...telegram(400, 'Bad Request: need administrator rights in the channel chat'), means: 'not_allowed' },
    { entry: "can't be", ...telegram(400, "Bad Request: message can't be edited"), means: 'server_refused' },
    { entry: 'already been closed', ...telegram(400, 'Bad Request: poll has already been closed'), means: 'server_refused' },
    // the token stands in the address, so a wrong one is an address that is not there
    { entry: '404 not found', ...telegram(404, 'Not Found'), means: 'sign_in_needed' },
  ],
  // https://docs.discord.com/developers/topics/opcodes-and-status-codes#json
  discord: [
    { entry: 'codes.50001', ...discord(403, 50001, 'Missing access'), means: 'not_allowed' },
    { entry: 'codes.50013', ...discord(403, 50013, 'You lack permissions to perform that action'), means: 'not_allowed' },
    { entry: 'codes.10003', ...discord(404, 10003, 'Unknown channel'), means: 'not_found' },
    { entry: 'codes.50006', ...discord(400, 50006, 'Cannot send an empty message'), means: 'server_refused' },
    { entry: 'codes.50005', ...discord(403, 50005, 'Cannot edit a message authored by another user'), means: 'not_allowed' },
    ...([[10004, 'Unknown guild'], [10007, 'Unknown member'], [10008, 'Unknown message'], [10011, 'Unknown role'], [10013, 'Unknown user']] as const)
      .map(([code, message]): Refusal => ({ entry: `codes.${code}`, ...discord(404, code, message), means: 'not_found' })),
    ...([
      [10014, 'Unknown emoji'], [30010, 'Maximum number of reactions reached (20)'], [30013, 'Maximum number of guild channels reached (500)'], [50024, 'Cannot execute action on this channel type'],
      [50074, 'Cannot delete a channel required for Community guilds'], [50083, 'Tried to perform an operation on an archived thread'], [160004, 'A thread has already been created for this message'],
    ] as const).map(([code, message]): Refusal => ({ entry: `codes.${code}`, ...discord(400, code, message), means: 'server_refused' })),
    { entry: 'codes.40005', ...discord(413, 40005, 'Request entity too large'), means: 'server_refused' },
    { entry: 'codes.160005', ...discord(400, 160005, 'This thread is locked'), means: 'server_refused' },
  ],
  // https://developers.intercom.com/docs/references/rest-api/errors/error-codes
  intercom: [
    { entry: 'codes.token_unauthorized', ...intercom(401, 'token_unauthorized', 'Not authorized to access resource'), means: 'not_allowed' },
    { entry: 'codes.api_plan_restricted', ...intercom(403, 'api_plan_restricted', "The API or feature is not available on this App's Plan or workspace"), means: 'not_allowed' },
    // it is about the version of the interface, and nobody has changed the record
    { entry: 'codes.intercom_version_invalid', ...intercom(400, 'intercom_version_invalid', 'The requested version could not be found'), means: 'server_refused' },
    { entry: 'codes.rate_limit_exceeded', ...intercom(429, 'rate_limit_exceeded', 'The rate limit for the App has been exceeded'), means: 'too_many_calls' },
  ],
  // https://developers.hubspot.com/docs/developer-tooling/platform/usage-guidelines
  hubspot: [{ entry: 'codes.DAILY', status: 429, body: { status: 'error', message: 'You have reached your daily limit.', errorType: 'RATE_LIMIT', correlationId: '0', policyName: 'DAILY' }, means: 'day_used_up' }],
  salesforce: [
    // a question begins with the fields of its kind of record, and this is what it hears of a kind that is not there
    ...SALESFORCE.map(([code, means, status, message = '']): Refusal => ({ entry: `codes.${code}`, ...salesforce(status, code, message), means, ...(code === 'NOT_FOUND' && { read: 'bad_input' as const }) })),
    { entry: 'concurrent', ...salesforce(403, 'REQUEST_LIMIT_EXCEEDED', 'ConcurrentRequests (Concurrent API Requests) Limit exceeded.'), means: 'too_many_calls' },
    { entry: 'every 60 minutes', ...salesforce(403, 'FORBIDDEN', "You can't run more than 500 reports synchronously every 60 minutes. Try again later."), means: 'too_many_calls' },
    { entry: '"INSUFFICIENT_ACCESS', status: 400, body: [{ actionName: 'emailSimple', errors: [{ statusCode: 'INSUFFICIENT_ACCESS', message: 'You need the "Send Email" permission to perform this action.', fields: [] }], isSuccess: false, outputValues: null, version: 1 }], means: 'not_allowed' },
    { entry: 'requests at a time', ...salesforce(403, 'FORBIDDEN', "Reports and Dashboards REST API can't process the request because it can accept only as many as 20 requests at a time to run reports synchronously."), means: 'too_many_calls' },
    { entry: 'statuses.409', ...salesforce(409, 'IDEMPOTENCY_IN_PROGRESS', 'A request with this key is in progress.'), means: 'still_running' },
    { entry: 'statuses.410', ...salesforce(410, 'GONE', 'The requested resource has been retired or removed. Delete or update any references to the resource.'), means: 'not_found' },
  ],
  // https://learn.microsoft.com/en-us/power-apps/developer/data-platform/reference/web-service-error-codes and .../api-limits
  dynamics: [
    { entry: 'codes.0x80040217', ...dynamics(404, '0x80040217', "Entity 'Contact' With Id = 00000000-0000-0000-0000-000000000001 Does Not Exist"), means: 'not_found' },
    { entry: 'codes.0x80040220', ...dynamics(403, '0x80040220', 'Principal user is missing prvReadContact privilege'), means: 'not_allowed' },
    { entry: 'codes.0x80072560', ...dynamics(403, '0x80072560', 'The user is not a member of the organization.'), means: 'not_allowed' },
    { entry: 'codes.0x8004f507', ...dynamics(403, '0x8004f507', 'The user does not have update permissions to a secured field. The requested operation could not be completed.'), means: 'not_allowed' },
    { entry: 'codes.0x80060882', ...dynamics(412, '0x80060882', "The version of the existing record doesn't match the RowVersion property provided."), means: 'version_changed' },
    { entry: 'codes.0x80072321', ...dynamics(429, '0x80072321', 'Combined execution time of incoming requests exceeded limit of 1,200,000 milliseconds over time window of 300 seconds.'), means: 'too_many_calls' },
    { entry: 'codes.0x80072322', ...dynamics(429, '0x80072322', 'Number of requests exceeded the limit of 6000 over time window of 300 seconds.'), means: 'too_many_calls' },
    { entry: 'codes.0x80072326', ...dynamics(429, '0x80072326', 'Number of concurrent requests exceeded the limit of 52.'), means: 'too_many_calls' },
  ],
  // https://developer.zendesk.com/documentation/ticketing/managing-tickets/creating-and-updating-tickets/#protecting-against-ticket-update-collisions
  zendesk: [{ entry: 'codes.UpdateConflict', status: 409, body: { error: 'UpdateConflict', description: 'Safe Update prevented the update due to outdated ticket data. Please fetch the latest ticket data and try again.' }, means: 'version_changed' }],
}
