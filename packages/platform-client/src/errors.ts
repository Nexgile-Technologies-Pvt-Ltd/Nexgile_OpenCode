/**
 * The one error shape and the registry of error codes of apps/platform-api.
 *
 * Every error body is `{ "error": { "code", "message", "requestId", "details"? } }`. `message` is English text for
 * developers and logs; clients show the text of `i18nKey` (packages/shared/src/i18n/locales/en.json) instead.
 *
 * An issue that needs a new code adds it here with its status and i18n key, for example `reauth_required` 401 (PLT-03).
 * The server refuses to send a code that is not listed (apps/platform-api/src/http/errors.test.ts).
 */
import { z } from 'zod'

export interface ErrorCodeInfo {
  /** HTTP status the code is always answered with. */
  status: number
  /** Key of the words a client shows for this code. */
  i18nKey: string
}

export const ERROR_CODES = {
  bad_request: { status: 400, i18nKey: 'cloud.errors.badRequest' },
  validation_failed: { status: 400, i18nKey: 'cloud.errors.validationFailed' },
  /** A public email domain (gmail.com and the like) cannot be verified by an organisation (PLT-18). */
  domain_not_allowed: { status: 400, i18nKey: 'cloud.errors.domainNotAllowed' },
  /** A destructive action's confirmation (for example the organisation's slug typed again) does not match (PLT-04). */
  confirm_mismatch: { status: 400, i18nKey: 'cloud.errors.confirmMismatch' },
  /**
   * The code of a sign-in by email is not the one sent, expired, was tried too often, or this browser asked for none
   * (ADR 0013): `details.reason` (`EMAIL_SIGN_IN_CODE_REASONS`) and, for a wrong code, `details.attemptsLeft`.
   */
  sign_in_code_invalid: { status: 400, i18nKey: 'cloud.errors.signInCodeInvalid' },
  unauthenticated: { status: 401, i18nKey: 'cloud.errors.unauthenticated' },
  /** The action needs a recent sign-in: `details.signInUrl` signs the person in again (PLT-03 `requireRecentAuth`). */
  reauth_required: { status: 401, i18nKey: 'cloud.errors.reauthRequired' },
  quota_exceeded: { status: 402, i18nKey: 'cloud.errors.quotaExceeded' },
  csrf_invalid: { status: 403, i18nKey: 'cloud.errors.csrfInvalid' },
  forbidden: { status: 403, i18nKey: 'cloud.errors.forbidden' },
  /**
   * A sign-in by email that may not go on (ADR 0013): `details.error` is one of `EMAIL_SIGN_IN_REFUSALS`, the same
   * refusals the sign-in callback sends to `/sign-in?error=<code>`.
   */
  sign_in_refused: { status: 403, i18nKey: 'cloud.errors.signInRefused' },
  /** A feature flag or kill switch is off for the caller (OPS-16): `details.flag` names it. */
  feature_disabled: { status: 403, i18nKey: 'cloud.errors.featureDisabled' },
  /** While `cloud.beta_allowlist` is on, a first sign-in whose email, domain or invitation is not on the allow-list (OPS-16). */
  not_in_beta: { status: 403, i18nKey: 'cloud.errors.notInBeta' },
  /** The person's account is suspended by an operator (OPS-13): they cannot sign in, and their sessions were ended. */
  account_suspended: { status: 403, i18nKey: 'cloud.errors.accountSuspended' },
  /** The organisation is suspended by an operator (OPS-13): every route of it answers this, and nothing of it runs. */
  org_suspended: { status: 403, i18nKey: 'cloud.errors.orgSuspended' },
  /**
   * The organisation requires single sign-on through its identity provider and this session did not come from it
   * (PLT-18 enforcement): `details.signInUrl` starts a sign-in through the organisation's provider.
   */
  sso_required: { status: 403, i18nKey: 'cloud.errors.ssoRequired' },
  /** The organisation is reached only from its own addresses, and this is none of them (CTL-4): `AddressRefusedDetails`, nothing of the list. */
  address_refused: { status: 403, i18nKey: 'cloud.errors.addressRefused' },
  /**
   * The data of the organisation lies under its own key, and that key refuses or does not answer (CTL-9): `OwnKeyRefusedDetails`. Every route of it answers
   * this but the ones of the key, and nothing of it runs.
   */
  own_key_refused: { status: 403, i18nKey: 'cloud.errors.ownKeyRefused' },
  /**
   * The installation runs for one customer only (CTL-10, `PLATFORM_SINGLE_ORG`): a second organisation and a personal
   * space cannot be made. The one organisation is set up when the installation is built, and members join it by
   * invitation.
   */
  single_org: { status: 403, i18nKey: 'cloud.errors.singleOrg' },
  /**
   * The person has not accepted the current terms, acceptable use policy or privacy notice (OPS-14): every route but
   * `legal.required`, `legal.accept` and sign-out answers this, with `details.required` (`LegalNotAcceptedDetails`).
   */
  legal_not_accepted: { status: 403, i18nKey: 'cloud.errors.legalNotAccepted' },
  /** The workspace is suspended by an operator (OPS-13): it does not start or wake. */
  workspace_suspended: { status: 403, i18nKey: 'cloud.errors.workspaceSuspended' },
  not_found: { status: 404, i18nKey: 'cloud.errors.notFound' },
  method_not_allowed: { status: 405, i18nKey: 'cloud.errors.methodNotAllowed' },
  conflict: { status: 409, i18nKey: 'cloud.errors.conflict' },
  /** Another organisation verified this email domain (PLT-18); the answer never names it. */
  domain_taken: { status: 409, i18nKey: 'cloud.errors.domainTaken' },
  /**
   * `DELETE /api/v1/me` for the only owner of an organisation that has other members (OPS-07): `details.orgs` lists
   * them (`{ id, name }`); the person transfers ownership or deletes the organisation first.
   */
  sole_owner: { status: 409, i18nKey: 'web.privacy.delete.soleOwner' },
  /** `legal.accept` with a version that is not the document's current one (OPS-14): `details.current` names it. */
  legal_version_outdated: { status: 409, i18nKey: 'cloud.errors.legalVersionOutdated' },
  gone: { status: 410, i18nKey: 'cloud.errors.gone' },
  /** A conditional request's precondition failed: `PUT` with `If-None-Match: *` on a name that exists (PLT-09). */
  precondition_failed: { status: 412, i18nKey: 'cloud.errors.preconditionFailed' },
  payload_too_large: { status: 413, i18nKey: 'cloud.errors.payloadTooLarge' },
  unsupported_media_type: { status: 415, i18nKey: 'cloud.errors.unsupportedMediaType' },
  rate_limited: { status: 429, i18nKey: 'cloud.errors.rateLimited' },
  // SPC-01: spec projects, members and specs.
  /** Another project of the organisation has this key (`details.key`). */
  key_taken: { status: 409, i18nKey: 'specs.project.errors.keyTaken' },
  /** The project key cannot change once a work item exists (SPC-10). */
  key_locked: { status: 409, i18nKey: 'specs.project.errors.keyLocked' },
  /** A project needs at least one owner: removing or demoting the last one is refused. */
  last_owner: { status: 409, i18nKey: 'specs.project.errors.lastOwner' },
  /** A project key that is not 2 to 6 capital letters and digits, starting with a letter. */
  invalid_key: { status: 422, i18nKey: 'specs.project.errors.invalidKey' },
  /** A project key that the app has given to something in every project (`details.key`, `details.means`: `TC` is a `test_case`). */
  key_reserved: { status: 422, i18nKey: 'specs.project.errors.keyReserved' },
  /** A spec name that leaves no usable folder name (`slugifySpecName` gives nothing that matches `SPEC_NAME_REGEX`). */
  invalid_name: { status: 422, i18nKey: 'specs.project.errors.invalidName' },
  /** The person is not a member of the organisation, so they cannot join one of its projects. */
  not_org_member: { status: 422, i18nKey: 'specs.project.errors.notOrgMember' },
  // SGN-7: a role on a part of a project for somebody who has one on all of it, or in a project the whole organisation reads
  project_member: { status: 409, i18nKey: 'specs.areas.errors.projectMember' },
  project_open: { status: 409, i18nKey: 'specs.areas.errors.projectOpen' },
  /** One more would pass a limit of the plan (PLT-11: `details.limitKey` names it; `limit`, `used`, `resetsAt`). */
  limit_reached: { status: 422, i18nKey: 'specs.project.errors.limitReached' },
  /** SAG-05: a feedback field breaks its limit (`details.field`, `details.rule`, `details.max`): too long, not one line, not an email address. */
  invalid_feedback: { status: 422, i18nKey: 'specs.feedback.errors.invalid' },
  // TST-1: tests.
  /** A test case field breaks TST-1's limits (`details.field` such as `body.steps.2.action`, `details.rule`, `details.max`). */
  invalid_test_case: { status: 422, i18nKey: 'specs.tests.errors.invalid' },
  /** OLD-8: test data that cannot be: the plan, the decisions about columns, a day or a row (`details.field`, `details.rule`, `details.problems`). */
  invalid_test_data: { status: 422, i18nKey: 'specs.tests.data.errors.invalid' },
  /** TST-3: a test run's field breaks its limits (`details.field`: `body.name` or `body.environment`, `details.rule`, `details.max`). */
  invalid_test_run: { status: 422, i18nKey: 'specs.tests.runs.errors.invalid' },
  /** TST-3: cases a run cannot take: Draft, Deprecated or deleted (`details.cases`: `{ caseId, key, reason }`). */
  cases_not_active: { status: 422, i18nKey: 'specs.tests.runs.errors.casesNotActive' },
  /** TST-3: a result other than Pass (and Untested) needs a comment. */
  comment_required: { status: 422, i18nKey: 'specs.tests.runs.errors.commentRequired' },
  /** TST-3: the run was ended: its results, cases and details are locked. */
  run_completed: { status: 409, i18nKey: 'specs.tests.runs.errors.runCompleted' },
  /** TST-3: only a run in progress can be ended (a draft one is started first; `details.status`). */
  run_not_in_progress: { status: 409, i18nKey: 'specs.tests.runs.errors.runNotInProgress' },
  /** TST-4: a Run with agent field breaks its limits (`details.field`: `body.environmentUrl`, `body.notes`, `body.executionIds`…, `details.rule`, `details.max`). */
  invalid_agent_run: { status: 422, i18nKey: 'specs.tests.agent.errors.invalid' },
  /** TST-4: the project runs an agent run already (one at a time per project; `details.agentRunId`, `details.runId`). */
  agent_run_active: { status: 409, i18nKey: 'specs.tests.agent.errors.agentRunActive' },
  /** TST-4: the test environment's host is not on the organisation's network allow-list (`details.host`, `details.settingsPath`). */
  host_not_allowed: { status: 422, i18nKey: 'specs.tests.agent.errors.hostNotAllowed' },
  /** #793: a test account's key or value breaks the cloud's rules (`details.field`, `details.rule`: key, value_bytes, too_many; `details.max`). */
  invalid_test_account: { status: 422, i18nKey: 'specs.tests.accounts.errors.invalid' },
  /** #793: the agent workspace's `.nexgile/browser.json` changed since the admin reviewed it (`details.digest`: the file's digest now, when it has one). */
  test_accounts_file_changed: { status: 409, i18nKey: 'specs.tests.accounts.errors.fileChanged' },
  /** #793: there is no file to approve (`details.state`: `missing`, `allows_nothing`, `no_repositories` or `no_agent_workspace`). */
  test_accounts_nothing_to_approve: { status: 409, i18nKey: 'specs.tests.accounts.errors.nothingToApprove' },
  /** TST-5: a bug's field breaks its limits or rules (`details.field`, `details.rule`, `details.max`): no description, a work item of another project, a bug filed with Pass. */
  invalid_test_bug: { status: 422, i18nKey: 'specs.tests.bugs.errors.invalid' },
  /** SAG-04: an automation's action names an agent job kind that cannot be automated, or a target its project does not have (`details.field`). */
  invalid_action: { status: 422, i18nKey: 'specs.automations.errors.invalidAction' },
  /** SAG-04: a webhook run was refused before any connection (scheme, host not allowed, a private address); a run's `errorCode`. */
  webhook_refused: { status: 422, i18nKey: 'specs.automations.errors.webhookRefused' },
  /** SAG-03: a skill bundle breaks a rule (`details.rule`: symlink, path, skill_md, name_mismatch, too_many_files, too_large, secret…; `details.file`). */
  bundle_invalid: { status: 422, i18nKey: 'specs.skillsLibrary.errors.bundleInvalid' },
  /** SAG-03: the scan found high findings and the organisation's scan level is `block-high` (`details.findings`). */
  scan_blocked: { status: 422, i18nKey: 'specs.skillsLibrary.errors.scanBlocked' },
  /** SAG-03: a cloud workspace's skill folder makes a bundle past 10 MB (the runner refuses it before sending). */
  bundle_too_large: { status: 422, i18nKey: 'specs.skillsLibrary.errors.bundleTooLarge' },
  /** SAG-03: the person who published a version cannot approve it (unless they are the organisation's only Admin or Owner). */
  self_review_not_allowed: { status: 403, i18nKey: 'specs.skillsLibrary.errors.selfReviewNotAllowed' },
  // SPC-04: tracked suggestions.
  /** The suggestion's anchor is not in the document's current text. */
  anchor_not_found: { status: 409, i18nKey: 'specs.suggestions.errors.anchorNotFound' },
  /** The quote occurs more than once (`details.count`): add `prefix` or `suffix`. */
  anchor_ambiguous: { status: 409, i18nKey: 'specs.suggestions.errors.anchorAmbiguous' },
  /** Someone decided it first (`details`: `status`, `decidedBy`, `decidedAt`). */
  already_decided: { status: 409, i18nKey: 'specs.suggestions.errors.alreadyDecided' },
  /** The text it changed is gone from the document; it is now `outdated`. */
  suggestion_outdated: { status: 409, i18nKey: 'specs.suggestions.errors.outdated' },
  /** Another person registered a suggestion with this id. */
  suggestion_id_taken: { status: 409, i18nKey: 'specs.suggestions.errors.idTaken' },
  /** The document is approved and no rule lets this person decide on it (SPC-07). */
  document_locked: { status: 409, i18nKey: 'specs.suggestions.errors.documentLocked' },
  /** This source made too many suggestions in this document in the last hour; `Retry-After` says when it may again. */
  suggestions_paused: { status: 429, i18nKey: 'specs.suggestions.errors.paused' },
  // TRC-1: the sources of a requirement.
  /** A source that cannot be attached (`details.problem`, one of `REQUIREMENT_SOURCE_PROBLEMS`): no such place in the document, or words that are not in the file. */
  source_refused: { status: 422, i18nKey: 'specs.sources.errors.refused' },
  // SGN-6: requirements that several projects use.
  /** A requirement that cannot be published for other projects (`details.problem`, one of `SHARING_PROBLEMS`): no such one in the document, or a text with a picture or a link into its project. */
  requirement_not_shareable: { status: 422, i18nKey: 'specs.shared.errors.notShareable' },
  // SCP-1: the demands of a tender.
  /** A source or a demand that cannot be taken (`details.problem`, one of `DEMAND_SOURCE_PROBLEMS`): a file without text, one with too many demands, words that are not in it. */
  demands_refused: { status: 422, i18nKey: 'specs.demands.errors.refused' },
  // REG-1: open points.
  /** A point about the same passages is there already (`details.number` and `details.state`). */
  change_request_required: { status: 409, i18nKey: 'specs.changes.errors.required' },
  change_request_incomplete: { status: 422, i18nKey: 'specs.changes.errors.incomplete' },
  open_point_exists: { status: 409, i18nKey: 'specs.openPoints.errors.exists' },
  // SCP-4: releases (a project frozen as one version).
  /** Another release of the project has this name (`details.name`). */
  release_name_taken: { status: 409, i18nKey: 'specs.releases.errors.nameTaken' },
  /** The release is frozen: nothing of it changes, and it is not frozen twice. */
  release_frozen: { status: 409, i18nKey: 'specs.releases.errors.frozen' },
  release_not_frozen: { status: 409, i18nKey: 'specs.releases.errors.notFrozen' },
  // SGN-4.2: a programme's releases and its weekly state.
  /** Projects stop the freeze of a programme's release (`details.projects`: id, name and `reason`, one of `PROGRAMME_STOPS`). */
  programme_not_ready: { status: 409, i18nKey: 'specs.programmes.errors.notReady' },
  /** The weekly page was sent: nothing of it changes. */
  week_sent: { status: 409, i18nKey: 'specs.programmes.errors.weekSent' },
  /** Sentences of a weekly page have neither a number nor a link (`details.sentences`). */
  week_sentence_unproven: { status: 422, i18nKey: 'specs.programmes.errors.weekUnproven' },
  /** The project's policy stops this freeze (`details.blockedBy`, and `details.<warning>`: how many). */
  release_blocked: { status: 409, i18nKey: 'specs.releases.errors.blocked' },
  /** A signed approval names the release: it cannot be deleted. */
  release_signed: { status: 409, i18nKey: 'specs.releases.errors.signed' },
  /** The scope holds no document, or names a spec or feature the project does not have (`details.reason`: `empty` or `unknown`; `details.ids`). */
  release_scope_invalid: { status: 422, i18nKey: 'specs.releases.errors.scopeInvalid' },
  // SCP-11: what fits before a date.
  /** A requirement cannot need itself, or one that needs it (`details.reason`: `itself` or `loop`; `details.anchor`). */
  scope_need_invalid: { status: 422, i18nKey: 'specs.scope.errors.needInvalid' },
  /** Everything the work item is for is "not now" (`details.anchors`): nobody makes a work item of it. */
  requirement_not_now: { status: 409, i18nKey: 'specs.scope.errors.notNow' },
  // JSY-5: the history a document had before Nexgile.
  /** An entry, or a file it comes from, that cannot be taken over (`details.problem`: `day_missing`, `day_too_new`, `nothing_said`, `already`, `decided`, …; `details.madeOn`). */
  past_version_refused: { status: 422, i18nKey: 'specs.pastVersions.errors.refused' },
  /** The knowledge file proves entries of a document's history (`details.entries`): it is not deleted while they name it. */
  file_is_proof: { status: 409, i18nKey: 'specs.pastVersions.errors.fileIsProof' },
  // SPC-08: product and steering documents.
  /** Another product or steering document of the project, or a system design document's export file, has this name (`details.name`). */
  name_taken: { status: 409, i18nKey: 'specs.productDocs.errors.nameTaken' },
  /** The document has been exported to a repository, where its name is its file name: it can no longer change. */
  name_locked: { status: 409, i18nKey: 'specs.productDocs.errors.nameLocked' },
  // SSK-1: project skills.
  /** An uploaded skill's front matter is not YAML, or too large or complex to edit (`details.problem`): the file is not taken as written. */
  skill_front_matter_invalid: { status: 422, i18nKey: 'specs.skills.errors.frontMatterInvalid' },
  // SSK-2: the writing-rules skills every project has.
  /** A project's writing-rules skill can be edited and renamed but not deleted (`details.source`). */
  skill_protected: { status: 409, i18nKey: 'specs.skills.errors.protected' },
  // DOC-2.1: the feature tree.
  /** A feature (or KB-2's knowledge folder) cannot go there: `details.reason` `cycle`, `too_deep` (`details.max`) or `not_sibling`. */
  tree_invalid: { status: 409, i18nKey: 'specs.features.errors.treeInvalid' },
  // KB-2: knowledge folders.
  /** A knowledge folder still holds files, notes or folders (`details.files`, `details.folders`): empty it first. */
  folder_not_empty: { status: 409, i18nKey: 'specs.knowledge.folders.errors.notEmpty' },
  /** SSK-3.1: the project has a live copy of this built-in skill already (`details.source`). */
  skill_present: { status: 409, i18nKey: 'specs.skills.errors.present' },
  /** SSK-3.1: the copy holds the version offered, or its team kept it (`details.version`: the shipped one). */
  skill_up_to_date: { status: 409, i18nKey: 'specs.skills.errors.upToDate' },
  // SAG-01: agent jobs (the job's own error codes are AGENT_JOB_ERRORS of schemas/specs-agent-jobs.ts).
  /** The agent job's target is not a document it can draft: no such spec or steering document, or the wrong kind. */
  invalid_target: { status: 422, i18nKey: 'specs.agent.errors.invalidTarget' },
  /** A refine without a selection on a document longer than the agent can return (`details.max` characters). */
  document_too_large: { status: 422, i18nKey: 'specs.agent.errors.documentTooLarge' },
  /** The spec's flow does not let this document be written yet (`message` is `gateBlockReason`'s text, `details.waitingFor` the phase). */
  phase_gate: { status: 409, i18nKey: 'specs.agent.errors.phaseGate' },
  /** The document's phase is approved: reopen it first (SPC-07). */
  phase_approved: { status: 409, i18nKey: 'specs.agent.errors.phaseApproved' },
  /** An agent job of this document is not final yet (`details`: `jobId`, `requestedBy`, `requestedByName`). */
  job_running: { status: 409, i18nKey: 'specs.agent.errors.jobRunning' },
  /**
   * ACC-2: the project's agent has no AI connection to work with, so nothing was queued (`details.reason`, one of
   * `AGENT_NOT_READY_REASONS`; `GET …/agent-readiness` says the same before anyone presses a button).
   */
  agent_not_ready: { status: 409, i18nKey: 'specs.agent.errors.agentNotReady' },
  // SAG-09: Ask the agent.
  /** An answer of this chat is still streaming: wait for it or cancel it. */
  turn_in_progress: { status: 409, i18nKey: 'specs.agent.chat.errors.turnInProgress' },
  /** The chat holds `AGENT_CHAT_LIMITS.messagesPerChat` (200) messages: start a new chat (`details.max`). */
  chat_full: { status: 409, i18nKey: 'specs.agent.chat.errors.chatFull' },
  /** The proposal's button was pressed already (`details.applied`: what it made). */
  proposal_applied: { status: 409, i18nKey: 'specs.agent.chat.errors.proposalApplied' },
  /** AGT-2: a `move` or `delete` proposal is applied only with `confirm: true`, once the person confirmed in a dialog. */
  confirmation_required: { status: 409, i18nKey: 'specs.agent.chat.errors.confirmationRequired' },
  /**
   * GRN-2: the Questions card was answered or skipped already, or is no longer the chat's last message (a later
   * message closed it): it takes no answers.
   */
  questions_closed: { status: 409, i18nKey: 'specs.agent.chat.errors.questionsClosed' },
  /** AGT-9: the message no longer waits for the answer that streams (its turn started, or it was removed): it cannot be removed. */
  not_queued: { status: 409, i18nKey: 'specs.agent.chat.errors.notQueued' },
  /** LIV-6: the chat holds no answer yet, so there is nothing to go on from in a new one. */
  chat_empty: { status: 409, i18nKey: 'specs.agent.chat.errors.chatEmpty' },
  /** LIV-6: the first question after the summary was asked: the agent has read it, and it is not changed any more. */
  summary_closed: { status: 409, i18nKey: 'specs.agent.chat.errors.summaryClosed' },
  // AUT-1: messages to a task's address.
  /** The task is switched off: it takes no message, and is started from none. */
  task_off: { status: 409, i18nKey: 'cloud.errors.taskOff' },
  /** A message that can be read and is not taken: too many levels in its JSON (`details.reason`: `too_deep`). */
  message_refused: { status: 422, i18nKey: 'cloud.errors.messageRefused' },
  // SAG-08: agent checks and status proposals.
  /** A check against code of more than 100 work items (`details.max`, `details.count`): choose fewer. */
  too_many_items: { status: 422, i18nKey: 'specs.agent.check.errors.tooManyItems' },
  /** The project has no connected repository, so there is no code to check. */
  no_repository: { status: 409, i18nKey: 'specs.agent.check.errors.noRepository' },
  /** The status proposal can no longer be accepted: its work item changed since the check, or it was rejected. */
  stale: { status: 409, i18nKey: 'specs.agent.check.errors.stale' },
  // SPC-05: threaded comments.
  /** A mentioned person cannot read the document (`details.userIds`). */
  mention_not_member: { status: 422, i18nKey: 'specs.comments.errors.mentionNotMember' },
  /** More than `COMMENT_LIMITS.mentionsPerComment` (10) people mentioned in one comment. */
  too_many_mentions: { status: 422, i18nKey: 'specs.comments.errors.tooManyMentions' },
  /** The comment is older than `COMMENT_LIMITS.editDays` (7 days) and can no longer be edited. */
  edit_window_closed: { status: 403, i18nKey: 'specs.comments.errors.editWindowClosed' },
  /** The comment holds what looks like a credential (`details.rule`, never the value): nothing was stored. */
  secret_in_comment: { status: 422, i18nKey: 'specs.comments.errors.secretInComment' },
  /** DRD-8: the description of a picture holds what looks like a credential (`details.rule`, never the value): nothing was stored. */
  secret_in_description: { status: 422, i18nKey: 'specs.knowledge.pictures.errors.secret' },
  /** DRD-5: the corrected text of a scanned page holds what looks like a credential (`details.rule`, never the value): nothing was stored. */
  secret_in_page: { status: 422, i18nKey: 'specs.knowledge.pictures.errors.secret' },
  /** DRD-14: a recording was uploaded without the word that everyone in it agreed (`recordingAgreed`): nothing was stored. */
  recording_not_agreed: { status: 422, i18nKey: 'specs.knowledge.recordings.errors.notAgreed' },
  // DSI-6: personal data in what is stored.
  /** The text holds personal data the policy asks about (`details.found`: kinds and counts, never a value). */
  personal_data_found: { status: 422, i18nKey: 'specs.personalData.errors.found' },
  /** The text or file holds a kind the organisation's policy refuses (`details.found`): no choice passes it. */
  personal_data_refused: { status: 422, i18nKey: 'specs.personalData.errors.refused' },
  /** A kind that was found stays, and no reason was given (`details.kinds`). */
  personal_data_reason: { status: 422, i18nKey: 'specs.personalData.errors.reason' },
  // SPC-07: approvals of a spec's phases.
  /** The phase is not the spec's current one (`message` is `SpecGateError`'s text; a Quick spec has none). */
  not_current_phase: { status: 409, i18nKey: 'specs.approvals.errors.notCurrentPhase' },
  /** The document changed since the person looked: `details.revision` is the current revision (SPC-06's restore lists `details.documents`). */
  stale_revision: { status: 409, i18nKey: 'specs.approvals.errors.staleRevision' },
  /** The policy blocks approval while the document has pending suggestions (`details.count`). */
  pending_suggestions: { status: 409, i18nKey: 'specs.approvals.errors.pendingSuggestions' },
  /** The policy blocks approval while the document has open comment threads (`details.count`). */
  open_comments: { status: 409, i18nKey: 'specs.approvals.errors.openComments' },
  /** REG-1.3: the policy blocks approval while open points concern the spec (`details.count`). */
  open_points: { status: 409, i18nKey: 'specs.approvals.errors.openPoints' },
  /** The policy blocks approval while sources of the document changed and nobody looked at them (`details.count`). */
  changed_sources: { status: 409, i18nKey: 'specs.approvals.errors.changedSources' },
  /** IMP-1: the policy has the spec's impact looked at before its design is approved: `details.count` entries are open, or `details.reason` `no_report`. */
  impact_not_looked_at: { status: 409, i18nKey: 'specs.approvals.errors.impactNone' },
  /** The person already has an open approval of this phase: nothing changed. */
  already_approved: { status: 409, i18nKey: 'specs.approvals.errors.alreadyApproved' },
  /** SGN-11: the policy asks for a signature, which only a person who signs in again gives. */
  signature_required: { status: 409, i18nKey: 'specs.approvals.errors.signatureRequired' },
  /** The phase is neither approved nor has open approvals, so there is nothing to reopen. */
  phase_not_approved: { status: 409, i18nKey: 'specs.approvals.errors.phaseNotApproved' },
  /** Finish approval while the open approvals are fewer than `required` (`details.count`, `details.required`). */
  approvals_missing: { status: 409, i18nKey: 'specs.approvals.errors.approvalsMissing' },
  /** SGN-2: the organisation has no guests now, or none from this mail domain: `details.reason` `off`, `sso`, `personal_space` or `domain`. */
  guest_not_allowed: { status: 403, i18nKey: 'specs.guests.errors.notAllowed' },
  /**
   * RPL-2: the policy asks for a rehearsal in which every check held before the spec's last approval. `details.reason`:
   * `none` (no rehearsal), `failed` (a check of the latest one did not hold) or `no_checks` (the requirements name none).
   */
  rehearsal_missing: { status: 409, i18nKey: 'specs.migration.errors.rehearsalMissing' },
  /** RPL-2: a rehearsal, or a policy that asks for one, on a spec whose requirements name no check that must hold. */
  rehearsal_no_checks: { status: 409, i18nKey: 'specs.migration.errors.noChecks' },
  /** SCP-8: the theme's case is decided, so it is changed only by a further decision (`reopened` opens it again). */
  case_decided: { status: 409, i18nKey: 'specs.cases.errors.decided' },
  /** SCP-8: a decision that changes an earlier one needs a reason of its own. */
  case_reason_same: { status: 422, i18nKey: 'specs.cases.errors.reasonSame' },
  /** SCP-8: whether the value came true is said for a case with `yes` whose theme shipped. */
  case_not_shipped: { status: 409, i18nKey: 'specs.cases.errors.notShipped' },
  /** `required` is more than the people who may approve with the policy (`details.approvers`). */
  deputy_role_missing: { status: 422, i18nKey: 'specs.deputies.errors.roleMissing' },
  not_enough_approvers: { status: 422, i18nKey: 'specs.approvals.errors.notEnoughApprovers' },
  word_template_refused: { status: 422, i18nKey: 'specs.docFiles.template.errors.refused' },
  /** SGN-3.3: `details.reason` is one of `RETURNED_FILE_REFUSALS`. */
  config_table_refused: { status: 422, i18nKey: 'specs.configTables.errors.refused' },
  /** DBR-8: `details.reason` is one of `USAGE_LIST_REFUSALS`. */
  usage_list_refused: { status: 422, i18nKey: 'specs.unusedCode.errors.refused' },
  word_file_refused: { status: 422, i18nKey: 'specs.docFiles.returned.errors.refused' },
  /** SGN-1: an earlier approval step misses approvals, or the person's own has them all (`details.waitingFor`: the names of the open steps; `details.step`: theirs). */
  step_not_open: { status: 409, i18nKey: 'specs.approvals.errors.stepNotOpenAny' },
  // SPC-10: work items.
  /** The item changed since it was read: `details.current` is the item as it is now (reload and apply the change again). */
  version_conflict: { status: 409, i18nKey: 'specs.workItems.errors.versionConflict' },
  /** The new dependency would close a loop of items waiting for each other (`details.path`: the keys of the loop). */
  dependency_cycle: { status: 409, i18nKey: 'specs.workItems.errors.dependencyCycle' },
  /** Blocked needs a reason (1 to 2,000 characters), shown on the item. */
  blocked_reason_required: { status: 422, i18nKey: 'specs.workItems.errors.blockedReasonRequired' },
  /** An agent, automation, MCP client or API token asked for what only a person may do (`details.status`). */
  needs_person: { status: 403, i18nKey: 'specs.workItems.errors.needsPerson' },
  /** An agent set In progress on an item assigned to someone else (`details.assigneeId`, `details.assigneeName`); `takeOver: true` takes it. */
  assigned_to_other: { status: 409, i18nKey: 'specs.workItems.errors.assignedToOther' },
  /** The pull request's repository is not connected to the item's project (`details.repo`). */
  repository_not_connected: { status: 422, i18nKey: 'specs.workItems.errors.repositoryNotConnected' },
  /** An item with pull requests or threads linked cannot be deleted (`details.links`): unlink them or cancel it. */
  work_item_linked: { status: 409, i18nKey: 'specs.workItems.errors.workItemLinked' },
  /** JSY-2: the item's ticket sets the field (`details.fields`), which is changed there (`details.key`, `details.url`). */
  set_in_tracker: { status: 409, i18nKey: 'specs.workItems.errors.setInJira' },
  // SPC-12: pull requests that follow work items.
  /** The repository was re-scanned less than 10 minutes ago (`Retry-After`, `details.retryAfterSeconds`). */
  rescan_too_soon: { status: 429, i18nKey: 'specs.prs.errors.rescanTooSoon' },
  // HND-02: Run in cloud.
  /** The item has an active cloud run (`details`: `runId`, `requestedBy`, `requestedByName`, `status`); its panel shows it. */
  run_active: { status: 409, i18nKey: 'specs.workItems.errors.runActive' },
  /** The item is Done or Canceled (`details.status`). */
  item_closed: { status: 409, i18nKey: 'specs.cloudRun.errors.itemClosed' },
  /** Items it waits for are not done (`details.keys`); `force: true` starts anyway and the thread's task says so. */
  waits_for_open: { status: 409, i18nKey: 'specs.cloudRun.errors.waitsForOpen' },
  /** CWK-2: a change was asked for of a run that takes none (`details.reason`: `no_steps`, `no_thread`, `merged` or `rounds`): a new run is the way on. */
  run_takes_no_change: { status: 409, i18nKey: 'specs.cloudRun.errors.takesNoChange' },
  /** The budget is not above 0 and at most `HND_CLOUD_RUN_MAX_BUDGET_USD` (`details.max`). */
  budget_invalid: { status: 422, i18nKey: 'specs.cloudRun.errors.budgetInvalid' },
  /** `startCloudTask`: the person an automation runs as cannot work in the workspace (owner or editor), or has none that holds the project's repository. */
  run_as_no_access: { status: 403, i18nKey: 'specs.cloudRun.errors.runAsNoAccess' },
  // SPC-06: versions.
  /** The two versions of a compare belong to different documents. */
  different_documents: { status: 422, i18nKey: 'specs.versions.errors.differentDocuments' },
  /** The restore did not give the version's text byte for byte: it was undone (SPC-15's codec has a defect). */
  restore_mismatch: { status: 500, i18nKey: 'specs.versions.errors.restoreMismatch' },
  // SPC-13: export to and import from the repository.
  /** An export of the project to that repository is running (`details.exportId`, `details.startedBy`: who started it). */
  export_running: { status: 409, i18nKey: 'specs.repo.errors.exportRunning' },
  /** Files changed in the repository since the last sync (`details.paths`); import first, or export with `overwriteRepositoryChanges`. */
  repository_changed: { status: 409, i18nKey: 'specs.repo.errors.repositoryChanged' },
  /** A file holds what looks like a credential (`details.path`, `details.line`, `details.kind`; never the value). */
  secret_in_export: { status: 422, i18nKey: 'specs.repo.errors.secretInExport' },
  /** A path an export may not write: outside the spec and steering folders, under `.github/`, or not a safe relative path (`details.path`). */
  path_not_allowed: { status: 422, i18nKey: 'specs.repo.errors.pathNotAllowed' },
  /** An import's apply left a conflicting file without a usable resolution (`details.paths`, `details.reason`: missing, markers, regions, changed). */
  unresolved_conflicts: { status: 422, i18nKey: 'specs.repo.errors.unresolvedConflicts' },
  /** An import would read more than 5,000 files, 200 specs or 50 MB of text (`details.limit`, `details.max`). */
  import_too_large: { status: 422, i18nKey: 'specs.repo.errors.importTooLarge' },
  // SPC-17: attachments of spec documents, comments and work items (their files are deleted).
  /** The bytes are not of the declared type, or of no type attachments take (HTML declared as PNG, a ZIP declared as PDF, an empty file). */
  type_not_allowed: { status: 422, i18nKey: 'specs.editor.attachments.typeNotAllowed' },
  /** A text file holds what looks like a credential (`details.rule`, never the value). */
  secret_in_attachment: { status: 422, i18nKey: 'specs.editor.attachments.secretFound' },
  /** A file from which no text could be read. `details.reason`: `STUDIO_DOCUMENT_PROBLEMS`. */
  document_unreadable: { status: 422, i18nKey: 'cloud.errors.documentUnreadable' },
  /** An image wider or taller than 20,000 pixels, or with more than 100 million (`details.width`, `details.height`). */
  image_too_large: { status: 422, i18nKey: 'specs.editor.attachments.imageTooLarge' },
  // SPC-09: system design documents.
  /** Another document of the project already writes this file in the repository (`details.path`). */
  export_path_taken: { status: 409, i18nKey: 'specs.designDocs.errors.exportPathTaken' },
  /** The document has been exported: its file in the repository (path and repository) can no longer change. */
  export_path_locked: { status: 409, i18nKey: 'specs.designDocs.errors.exportPathLocked' },
  /** A file's SHA-256 is not the one declared for it (WEB-14: the runner's copy of an upload). */
  checksum_mismatch: { status: 422, i18nKey: 'cloud.errors.checksumMismatch' },
  /** The consent page allowed a scope the OAuth client did not ask for (HND-06: `scopes` must be a subset of the request's). */
  scope_not_requested: { status: 422, i18nKey: 'web.oauth.errors.scopeNotRequested' },
  internal: { status: 500, i18nKey: 'cloud.errors.internal' },
  unavailable: { status: 503, i18nKey: 'cloud.errors.unavailable' },
  /** HND-01's MCP endpoint while `specs.mcp` is off, with `Retry-After: 60` (OPS-16; HND-03's client shows it as off for now). */
  mcp_disabled: { status: 503, i18nKey: 'cloud.errors.mcpDisabled' },
  /**
   * Every runner the environment may run is running (`PLATFORM_MAX_RUNNING_RUNNERS`, OPS-13): a start or wake is
   * refused with `Retry-After: 60` and `details.max` (the cap).
   */
  capacity_full: { status: 503, i18nKey: 'cloud.capacity.full' },
} as const satisfies Record<string, ErrorCodeInfo>

export type ErrorCode = keyof typeof ERROR_CODES

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ERROR_CODES, value)
}

/** One entry of `details` for `validation_failed`. */
export interface ValidationIssue {
  /** Where the problem is: `body.name`, `query.limit`, `params.orgId`, `body.items.0.title`. */
  path: string
  message: string
}

export interface ApiErrorBody {
  error: {
    code: string
    message: string
    requestId: string
    details?: unknown
  }
}

/** Schema of the error body, for clients and contract tests. */
export const ApiErrorBodySchema = z.strictObject({
  error: z.strictObject({
    code: z.string().max(64),
    message: z.string().max(2000),
    requestId: z.string().max(64),
    details: z.unknown().optional(),
  }),
})

/** Codes the client adds for failures that never got an error body from the server. */
export type ClientOnlyErrorCode = 'network' | 'timeout' | 'invalid_response'

export type PlatformErrorCode = ErrorCode | ClientOnlyErrorCode

/**
 * The code for a status when the response is not the error body (for example `/readyz`'s 503 `not_ready` body or a
 * proxy's HTML page): the code of `ERROR_CODES` with that status, `unavailable` for 503, `internal` for other 5xx and
 * `bad_request` for other 4xx. platform-api itself never answers 502 or 504: whatever stands before it does while no server is
 * there, as in a restart, so these are `unavailable` too.
 */
export function codeForStatus(status: number): ErrorCode {
  switch (status) {
    case 401:
      return 'unauthenticated'
    case 402:
      return 'quota_exceeded'
    case 403:
      return 'forbidden'
    case 404:
      return 'not_found'
    case 405:
      return 'method_not_allowed'
    case 409:
      return 'conflict'
    case 410:
      return 'gone'
    case 412:
      return 'precondition_failed'
    case 413:
      return 'payload_too_large'
    case 415:
      return 'unsupported_media_type'
    case 429:
      return 'rate_limited'
    case 502:
    case 503:
    case 504:
      return 'unavailable'
    default:
      return status >= 500 ? 'internal' : 'bad_request'
  }
}

export interface PlatformApiErrorInit {
  /** HTTP status; 0 when no response was received or the request was refused before it was sent. */
  status: number
  code: PlatformErrorCode
  message: string
  requestId?: string
  details?: unknown
  retryAfterSeconds?: number
  /** The route id of the call. */
  routeId?: string
  /** The method of a `call()` that was refused, got no answer, or got one that the client cannot read: a `GET` changed nothing and may be asked again. A download has none. */
  method?: string
}

/** `details.reason` of `network`, when a page came in the place of an answer: it did not reach the service, and something on the way says why in its own words. */
export const ANSWERED_ON_THE_WAY = 'answered_on_the_way'

/**
 * Every failure of a client call. Branch on `code`, never on `message` (English text for developers; people see the
 * words of `ERROR_CODES[code].i18nKey`).
 */
export class PlatformApiError extends Error {
  readonly status: number
  readonly code: PlatformErrorCode
  readonly requestId?: string
  readonly details?: unknown
  readonly retryAfterSeconds?: number
  readonly routeId?: string
  readonly method?: string
  /** With `samePress`, of a 403, a 404, and a 409 of a route that takes no key: the same press before this one got no answer, so what is in the way may be what it did itself. */
  isMaybeOwn = false

  constructor(init: PlatformApiErrorInit) {
    super(init.message)
    this.name = 'PlatformApiError'
    this.status = init.status
    this.code = init.code
    if (init.requestId !== undefined) this.requestId = init.requestId
    if (init.details !== undefined) this.details = init.details
    if (init.retryAfterSeconds !== undefined) this.retryAfterSeconds = init.retryAfterSeconds
    if (init.routeId !== undefined) this.routeId = init.routeId
    if (init.method !== undefined) this.method = init.method
  }

  /** `details.reason` of a `conflict` (for example `idempotency_key_reused`), or undefined. */
  get reason(): string | undefined {
    const d = this.details as { reason?: unknown } | undefined
    return typeof d?.reason === 'string' ? d.reason : undefined
  }

  /** The message for a person: without the name of the route, which stands in front of it for a log. */
  get sentence(): string {
    const name = `${this.routeId}: `
    return this.message.startsWith(name) ? this.message.slice(name.length) : this.message
  }
}

export function isPlatformApiError(value: unknown): value is PlatformApiError {
  return value instanceof PlatformApiError
}
