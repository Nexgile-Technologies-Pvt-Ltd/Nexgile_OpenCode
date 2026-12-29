/**
 * What each system says when it refuses, in its own words, and what that means to a run. Both are written here by hand from the documents of the vendor:
 * the common list of `app-tests.ts` takes the meaning from the description of the system, so it agrees with a mistake in there. Every entry under
 * "refusals" of a description has one here (`desk-tests.ts` counts them).
 */
import type { JsonObject } from '../../../../contracts/index.ts'

export interface Refusal {
  /** The entry of the description that it is about: `codes.<code>`, `says_no.<code>`, or the words of one under "unless". */
  entry: string
  status: number
  headers?: Record<string, string>
  body: JsonObject | string
  /** What a change that is answered like this ends with. */
  means: 'sign_in_needed' | 'not_allowed' | 'not_found' | 'version_changed' | 'too_many_calls' | 'server_refused'
  /** What a question ends with, when that is something else. */
  read?: 'not_found' | 'bad_input'
}

const GATE = { code: 401, message: 'Unauthorized; scope does not match' }
/** https://developer.atlassian.com/cloud/confluence/rest/v2/intro/ */
const wiki = (status: number, code: string, title: string): Pick<Refusal, 'status' | 'body'> => ({ status, body: { errors: [{ status, code, title, detail: null }] } })
/** https://docs.github.com/en/graphql/guides/forming-calls-with-graphql, and the answer to a question that names something nobody has. */
const graph = (type: string, message: string): Pick<Refusal, 'status' | 'body'> => ({ status: 200, body: { data: null, errors: [{ type, path: ['node'], locations: [{ line: 1, column: 3 }], message }] } })
/** https://linear.app/developers/graphql#error-handling: `userPresentableMessage` is for a person, and `message` for a programmer. */
const linear = (status: number, code: string, message: string, said: string): Pick<Refusal, 'status' | 'body'> => ({ status, body: { data: null, errors: [{ message, extensions: { code, type: code.toLowerCase().replaceAll('_', ' '), userPresentableMessage: said } }] } })
const clickup = (status: number, ECODE: string, err: string): Pick<Refusal, 'status' | 'body'> => ({ status, body: { err, ECODE } })
const notion = (status: number, code: string, message: string, more: JsonObject = {}): Pick<Refusal, 'status' | 'body'> => ({ status, body: { object: 'error', status, code, message, ...more } })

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
  trello: [
    { entry: 'codes.API_TOKEN_LIMIT_EXCEEDED', status: 429, body: { error: 'API_TOKEN_LIMIT_EXCEEDED', message: 'Rate limit exceeded' }, means: 'too_many_calls' },
    { entry: 'codes.API_KEY_LIMIT_EXCEEDED', status: 429, body: { error: 'API_KEY_LIMIT_EXCEEDED', message: 'Rate limit exceeded' }, means: 'too_many_calls' },
    { entry: 'permission requested', status: 401, body: 'unauthorized card permission requested', means: 'not_allowed' },
  ],
  // "Token not found": somebody has taken the access back. "Team not authorized": its person has not chosen this workspace. https://developer.clickup.com/docs/common_errors
  clickup: [
    { entry: 'codes.OAUTH_017', ...clickup(400, 'OAUTH_017', 'Authorization header required'), means: 'sign_in_needed' },
    ...['OAUTH_019', 'OAUTH_021', 'OAUTH_025', 'OAUTH_077'].map((code): Refusal => ({ entry: `codes.${code}`, ...clickup(401, code, 'Token not found'), means: 'sign_in_needed' })),
    ...['OAUTH_023', 'OAUTH_026', 'OAUTH_027'].map((code): Refusal => ({ entry: `codes.${code}`, ...clickup(401, code, 'Team not authorized'), means: 'not_allowed' })),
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
    { entry: 'codes.conflict_error', ...notion(409, 'conflict_error', 'Conflict occurred while saving. Please try again.'), means: 'too_many_calls' },
    { entry: 'codes.rate_limited', ...notion(429, 'rate_limited', 'You have been rate limited. Please try again later.', { additional_data: { rate_limit_reason: 'public_api_request_rate_limit', retry_after: '1' } }), means: 'too_many_calls' },
    { entry: 'public_api_request_blocked', ...notion(429, 'rate_limited', 'This connection\'s API access has been restricted.', { additional_data: { rate_limit_reason: 'public_api_request_blocked' } }), means: 'not_allowed' },
  ],
}
