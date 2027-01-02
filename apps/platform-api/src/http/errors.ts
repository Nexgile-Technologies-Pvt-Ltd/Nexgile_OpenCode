/**
 * ApiError and the one error response of platform-api.
 *
 * Throw `new ApiError(code, message?, { details, headers })` from any handler or middleware. The code must be in
 * `ERROR_CODES` (packages/platform-client/src/errors.ts); its status comes from there. A 500 never carries a stack
 * trace or the exception message: the `request_failed` log line has them, with the same `requestId`.
 */
import { isRowGone, sqlState } from '@nexgile/db'
import { ERROR_CODES, isErrorCode, type ApiErrorBody, type ErrorCode } from '@nexgile/platform-client'
import { HTTPException } from 'hono/http-exception'
import type { ContentfulStatusCode } from 'hono/utils/http-status'

/** Default English messages; clients show the i18n text of the code instead. */
export const DEFAULT_MESSAGES: Record<ErrorCode, string> = {
  bad_request: 'The request is malformed.',
  validation_failed: 'The request did not pass validation.',
  domain_not_allowed: 'Public email domains cannot be verified by an organisation.',
  confirm_mismatch: 'The confirmation does not match.',
  sign_in_code_invalid: 'This sign-in code is wrong or no longer valid.',
  unauthenticated: 'Sign in to continue.',
  reauth_required: 'Sign in again to continue: this action needs a recent sign-in.',
  quota_exceeded: 'A usage limit has been reached.',
  csrf_invalid: 'The request was refused by the cross-site request check.',
  forbidden: 'You do not have permission to do this.',
  feature_disabled: 'This feature is turned off for now.',
  not_in_beta: 'Nexgile is in a private beta; this email is not on the list yet. Join the waitlist.',
  account_suspended: 'This account is suspended. Contact support.',
  org_suspended: 'This organisation is suspended. Contact support.',
  legal_not_accepted: 'Accept the current terms of service, acceptable use policy and privacy notice first (GET /api/v1/legal/required).',
  sso_required: 'This organisation requires signing in through its single sign-on provider.',
  address_refused: 'This organisation is reached only from its own addresses, and you are at another one.',
  own_key_refused: 'The data of this organisation lies under its own key, and that key cannot be used now.',
  single_org: 'This installation runs for one organisation only: a second organisation or a personal space cannot be made.',
  sign_in_refused: 'This sign-in was refused.',
  workspace_suspended: 'This workspace is suspended. Contact support.',
  not_found: 'Not found.',
  method_not_allowed: 'This method is not allowed here.',
  conflict: 'The request conflicts with the current state.',
  domain_taken: 'Another organisation has verified this domain.',
  sole_owner: 'You are the only owner of an organisation that has other members: make another member an owner, or delete it, first.',
  legal_version_outdated: 'That version is not the current one; accept the current version.',
  gone: 'This resource is being deleted.',
  precondition_failed: 'A precondition of the request failed; nothing was changed.',
  payload_too_large: 'The request body is too large.',
  unsupported_media_type: 'This content type is not accepted here.',
  rate_limited: 'Too many requests. Try again later.',
  key_taken: 'Another project of this organisation uses this key.',
  key_locked: 'The project key cannot change once a work item exists.',
  last_owner: 'A project needs at least one owner.',
  invalid_key: 'A project key is 2 to 6 capital letters and digits, starting with a letter.',
  key_reserved: 'These letters have a meaning of their own in every project (see details.means): choose others.',
  invalid_name: 'This name has no letters or digits to make a spec name from.',
  not_org_member: 'This person is not a member of the organisation.',
  project_member: 'This person has a role on the whole project, so a part of it would not limit them.',
  project_open: 'The whole organisation can read this project, so a role on a part of it would not limit anybody.',
  limit_reached: 'A limit has been reached.',
  invalid_feedback: 'A field of the feedback is not accepted: see details.field and details.rule.',
  invalid_test_data: 'The test data is not accepted: see details.field and details.rule.',
  invalid_test_case: 'A field of the test case is not accepted: see details.field and details.rule.',
  invalid_test_run: 'A field of the test run is not accepted: see details.field and details.rule.',
  cases_not_active: 'A run takes Active test cases only: see details.cases.',
  comment_required: 'A result other than Pass needs a comment.',
  run_completed: 'The test run has ended: its results are locked.',
  run_not_in_progress: 'Only a test run in progress can be ended.',
  invalid_agent_run: 'A field of Run with agent is not accepted: see details.field and details.rule.',
  agent_run_active: 'The agent is running test cases of this project already: wait for it to finish or stop it.',
  host_not_allowed: "The test environment's host is not on the organisation's network allow-list: an owner or admin adds it under Settings, Network access.",
  invalid_test_account: 'The test account is not accepted: see details.field and details.rule.',
  test_accounts_file_changed: "The project's .nexgile/browser.json changed since it was read: read it again and review what it allows before approving.",
  test_accounts_nothing_to_approve: "There is no .nexgile/browser.json to approve: see details.state.",
  invalid_test_bug: 'A field of the bug is not accepted: see details.field and details.rule.',
  invalid_action: "The automation's action is not accepted: see details.field.",
  webhook_refused: 'The webhook was refused before any connection: its address is not allowed.',
  bundle_invalid: 'This skill breaks a rule of the Skills Library, so it was not published.',
  scan_blocked: 'The security scan found high-severity findings, which this organisation blocks.',
  bundle_too_large: 'This skill is over 10 MB, so it cannot be published.',
  self_review_not_allowed: 'You published this version, so another Admin or Owner reviews it.',
  checksum_mismatch: 'The file does not have the SHA-256 declared for it.',
  scope_not_requested: 'The app did not ask for this permission.',
  anchor_not_found: 'The text this suggestion points at is not in the document.',
  anchor_ambiguous: 'The quoted text occurs more than once in the document; add text before or after it.',
  already_decided: 'Someone already decided this suggestion.',
  suggestion_outdated: 'The text this suggestion changed is no longer in the document.',
  suggestion_id_taken: 'Another person registered a suggestion with this id.',
  document_locked: 'The document is approved; suggestions on it cannot be decided now.',
  demands_refused: 'These demands cannot be read or taken: see details.problem.',
  source_refused: 'This source cannot be attached: see details.problem.',
  requirement_not_shareable: 'This requirement cannot be published for other projects: see details.problem.',
  change_request_required: 'Reopening this phase needs an accepted change request that names it.',
  change_request_incomplete: 'The request cannot be sent yet: see details.missing.',
  open_point_exists: 'The project has an open point about the same passages: see details.number.',
  suggestions_paused: 'Too many suggestions from this source in this document in the last hour. Try again later.',
  release_name_taken: 'Another release of the project has this name.',
  release_frozen: 'The release is frozen: nothing of it can change.',
  release_not_frozen: 'The release is only planned: it holds nothing until it is frozen.',
  release_blocked: "The project's policy stops this freeze: see details.blockedBy.",
  programme_not_ready: 'Projects of the programme are not ready: see details.projects. Nothing was frozen.',
  week_sent: 'The page was sent: nothing of it can change.',
  week_sentence_unproven: 'Every sentence needs a number or a link: see details.sentences.',
  release_signed: 'A signed approval names this release: it cannot be deleted.',
  release_scope_invalid: 'The scope holds no document, or names a spec or feature the project does not have.',
  scope_need_invalid: 'A requirement cannot need itself, or one that needs it.',
  requirement_not_now: 'What this work item is for is "not now": sort it again on the Scope board first.',
  name_taken: 'Another product or steering document of the project, or a system design document\'s export file, has this name.',
  name_locked: 'The document has been exported to a repository, where its name is its file name: it cannot change.',
  skill_front_matter_invalid: 'The front matter of the file is not YAML, or too large or complex to read; the skill was not made.',
  skill_protected: "This is one of the project's writing-rules skills: it can be edited and renamed, but not deleted.",
  tree_invalid: 'The feature cannot go there.',
  folder_not_empty: 'This folder holds files or folders: move or delete them first.',
  skill_present: 'This project has this skill already.',
  skill_up_to_date: 'This skill holds the newest built-in version already, or its team chose to keep it as it is.',
  invalid_target: 'The agent job names no document it can work on.',
  document_too_large: 'This document is too long for the agent to return whole: select the passage to change.',
  phase_gate: "The spec's flow does not let this document be written yet.",
  phase_approved: 'This document is approved: reopen it first.',
  job_running: 'An agent job of this document is still running.',
  agent_not_ready: "The project's agent has no AI connection to work with: an organisation owner or admin sets one up.",
  turn_in_progress: 'An answer of this chat is still streaming.',
  chat_full: 'This chat is full. Start a new chat.',
  chat_empty: 'This chat has no answer yet, so there is nothing to go on from. Ask your question here.',
  summary_closed: 'The first question of this chat was asked, so its summary can no longer be changed.',
  proposal_applied: 'This proposal was applied already.',
  confirmation_required: 'Moving or deleting needs a confirmation: send confirm: true once the person confirmed.',
  questions_closed: 'These questions were answered or skipped already, or a later message closed them.',
  not_queued: 'This message no longer waits: its turn started, or it was removed.',
  task_off: 'This task is switched off, so nothing starts it.',
  message_refused: 'This message is not taken: see details.reason.',
  too_many_items: 'A check against code reads at most 100 work items: choose fewer.',
  no_repository: 'The project has no connected repository, so there is no code to check.',
  stale: 'The work item changed since the check, or the proposal was rejected: it can no longer be accepted.',
  mention_not_member: 'A person mentioned cannot read this document.',
  too_many_mentions: 'A comment can mention at most 10 people.',
  edit_window_closed: 'This comment is more than 7 days old and can no longer be edited.',
  secret_in_comment: 'The comment looks like it holds a credential, so it was not posted. Remove it and post again.',
  past_version_refused: 'This entry cannot be taken over.',
  file_is_proof: 'This file proves what was taken over into the history of a document, so it is not deleted. Remove those entries first.',
  secret_in_description: 'The description looks like it holds a credential, so it was not saved. Remove it and save again.',
  secret_in_page: 'The text looks like it holds a credential, so it was not saved. Remove it and save again.',
  recording_not_agreed: 'Say that everyone in the recording agreed to be recorded and that it is written down (recordingAgreed), then upload it.',
  personal_data_found: 'The text holds personal data: hide it, or say why it is kept (details.found has the kinds).',
  personal_data_refused: 'The text or file holds personal data this organisation does not store: see details.found.',
  personal_data_reason: 'Say why the personal data that stays is kept.',
  not_current_phase: 'This phase is not the current step of the spec.',
  stale_revision: 'The document changed since you looked at it: review it again, then approve.',
  pending_suggestions: 'The document has pending suggestions: decide them before approving.',
  open_comments: 'The document has open comments: resolve them before approving.',
  open_points: 'Open points concern this spec: decide them before approving.',
  changed_sources: 'Sources of the document changed: look at each of them before approving.',
  impact_not_looked_at: "What this spec touches has to be looked at before its design is approved: mark each open entry on the spec's page Impact.",
  already_approved: 'You already approved this phase.',
  signature_required: 'This approval needs a signature: approve in the web app, choose what your signature means, and sign in again.',
  phase_not_approved: 'This phase is not approved, so there is nothing to reopen.',
  guest_not_allowed: 'This organisation does not allow this guest.',
  approvals_missing: 'This phase does not have the approvals it needs yet.',
rehearsal_missing: 'The approval policy asks for a rehearsal in which every check held.',
  rehearsal_no_checks: "The spec's requirements have no table of checks that must hold, or no check in it.",
  case_decided: "This theme's business case is decided: reopen it, with a reason, to change it.",
  case_reason_same: 'A decision that changes an earlier one needs a reason of its own.',
  case_not_shipped: 'Whether the value came true is said for a case with a yes, once its theme is marked shipped.',
  deputy_role_missing: 'The deputy has a lower role than approving needs there.',
  not_enough_approvers: 'Fewer people may approve than the approvals required.',
  word_template_refused: 'This file cannot be used as a Word template.',
  config_table_refused: 'This file cannot become a configuration table.',
  usage_list_refused: 'This file cannot be read as a list of calls.',
  word_file_refused: 'This Word file cannot be read.',
  step_not_open: "It is not the turn of this person's approval step: see details.waitingFor.",
  version_conflict: 'This item changed since you opened it: reload it and apply your change again.',
  dependency_cycle: 'This dependency would make items wait for each other in a loop.',
  blocked_reason_required: 'Say why the item is blocked.',
  needs_person: 'Only a person can make this change.',
  assigned_to_other: 'This item is assigned to someone else.',
  repository_not_connected: "This pull request's repository is not connected to the project.",
  work_item_linked: 'This item has pull requests, threads or web addresses linked: unlink them, or cancel the item instead.',
  set_in_tracker: 'The ticket of this work item sets this field. Change it there.',
  rescan_too_soon: 'This repository was re-scanned less than 10 minutes ago. Try again later.',
  run_active: 'This item has a cloud run that has not ended: open it, or stop it first.',
  run_takes_no_change: 'This run takes no more changes. Start a new run.',
  item_closed: 'This item is done or canceled: it cannot run in the cloud.',
  waits_for_open: 'Items this one waits for are not done yet. Start anyway to run it now.',
  budget_invalid: 'The budget must be above 0 and at most the largest budget a run may have.',
  run_as_no_access: 'The person this automation runs as cannot work in a workspace that holds one of the connected repositories.',
  different_documents: 'These two versions belong to different documents.',
  restore_mismatch: 'The restore did not give the text of the version, so it was undone.',
  export_running: 'An export of this project to this repository is running. Wait for it to finish.',
  repository_changed: 'Someone changed these files in the repository since the last sync: import first, or overwrite them.',
  secret_in_export: 'A file holds what looks like a credential: remove it, then export again.',
  path_not_allowed: 'An export cannot write this path.',
  export_path_taken: 'Another document of the project is already exported to this file.',
  export_path_locked: 'The document has been exported: its file in the repository cannot change.',
  unresolved_conflicts: 'Resolve every conflict before applying the import.',
  import_too_large: 'The import would read too many files at once.',
  type_not_allowed: 'This file is not of a type that can be attached, or not of the type it says it is. It was deleted.',
  document_unreadable: 'No text could be read from this file.',
  secret_in_attachment: 'The file looks like it holds a credential, so it was deleted. Remove the credential and attach it again.',
  image_too_large: 'This image is too large to show: at most 20,000 pixels a side and 100 million pixels. It was deleted.',
  internal: 'Something went wrong on our side.',
  unavailable: 'The service is unavailable. Try again later.',
  mcp_disabled: 'The MCP endpoint is turned off for now. Try again later.',
  capacity_full: 'Nexgile Cloud is at capacity. Try again in a minute.',
}

export interface ApiErrorOptions {
  details?: unknown
  /** Extra response headers, for example `Retry-After` or `Allow`. */
  headers?: Record<string, string>
  cause?: unknown
}

export class ApiError extends HTTPException {
  readonly code: ErrorCode
  readonly details: unknown
  readonly headers: Record<string, string>

  constructor(code: ErrorCode, message?: string, options: ApiErrorOptions = {}) {
    // A code outside the registry is a programming error: it is answered as `internal` (and fails errors.test.ts).
    const known: ErrorCode = isErrorCode(code) ? code : 'internal'
    super(ERROR_CODES[known].status as ContentfulStatusCode, { message: message ?? DEFAULT_MESSAGES[known], cause: options.cause })
    this.name = 'ApiError'
    this.code = known
    this.details = options.details
    this.headers = options.headers ?? {}
    if (known !== code) this.unknownCode = String(code)
  }

  /** Set when the code thrown was not in ERROR_CODES. */
  unknownCode?: string
}

export function isApiError(err: unknown): err is ApiError {
  return err instanceof ApiError
}

/** The JSON body of an error. Internal errors never expose the exception's message or stack. */
export function errorBody(err: ApiError, requestId: string): ApiErrorBody {
  const body: ApiErrorBody = {
    error: {
      code: err.code,
      message: err.code === 'internal' ? DEFAULT_MESSAGES.internal : err.message,
      requestId,
    },
  }
  if (err.details !== undefined && err.code !== 'internal') body.error.details = err.details
  return body
}

/** The response for an error: status from the registry, JSON body, and the error's own headers. */
export function toErrorResponse(err: unknown, requestId: string): Response {
  const apiError = isApiError(err) ? err : new ApiError('internal')
  const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8', ...apiError.headers })
  return new Response(JSON.stringify(errorBody(apiError, requestId)), { status: apiError.status, headers })
}

/**
 * The refusal of a value PostgreSQL cannot keep. A string with U+0000 passes most schemas, and the database answers
 * 22021 for a `text` and 22P05 for a `jsonb`. A day in the year 0 is one for a schema and for JavaScript, and the database
 * has none (22008, 22007 or 22009, by what is wrong with it). It is the request that is wrong, so it is a 400 and never a 500.
 */
export function unstorableValue(err: unknown): ApiError | null {
  const state = sqlState(err)
  if (state === '22021' || state === '22P05') return new ApiError('validation_failed', 'A text holds a character that cannot be kept (U+0000). Remove it and send it again.')
  if (state === '22008' || state === '22007' || state === '22009') return new ApiError('validation_failed', 'A day or a time is one that cannot be kept, such as a day in the year 0. Correct it and send it again.')
  return null
}

/**
 * The refusal of a change whose place was deleted in the same moment: a comment on a document, a run of an automation. The route looked and found it, and the
 * database no longer did (`isRowGone`). Nothing was written. Whoever asks again hears from the route itself what is missing.
 */
export function goneMeanwhile(err: unknown): ApiError | null {
  return isRowGone(err) ? new ApiError('conflict', 'Something that this belongs to was deleted a moment ago. Load it again.', { details: { reason: 'gone_meanwhile' } }) : null
}
