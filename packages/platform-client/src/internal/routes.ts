/**
 * The runner routes of the internal listener (PLT-15 step 2), with the schemas of runner-control.ts. They are part
 * of `ROUTES` (the binder binds them on the internal listener only, `auth: 'runner'`); a runner reaches them at
 * `NEXGILE_PLATFORM_URL`.
 *
 * POST /internal/v1/runner/register    runner.register    the bootstrap token (`nrb_…`), once
 * GET  /internal/v1/runner/workspace   runner.workspace   the session token (`nrs_…`)
 * POST /internal/v1/runner/refresh     runner.refresh     the session token
 * POST /internal/v1/runner/heartbeat   runner.heartbeat   the session token
 * POST /internal/v1/runner/git-credentials  runner.gitCredentials  the session token
 * GET  /internal/v1/runner/people           runner.people          the session token
 * POST /internal/v1/runner/people           runner.peopleOf        the session token
 * GET  /internal/v1/runner/protector-key    runner.protectorKey    the session token
 * GET  /internal/v1/runner/secrets          runner.secrets         the session token
 * POST /internal/v1/runner/events           runner.events          the session token
 * GET  /internal/v1/runner/file-transfers/:transferId/content           runner.fileTransfers.content   the session token (WEB-14)
 * POST /internal/v1/runner/file-transfers/:transferId/claimed           runner.fileTransfers.claimed   the session token (WEB-14)
 * POST /internal/v1/runner/file-transfers                               runner.fileTransfers.create    the session token (WEB-14)
 * PUT  /internal/v1/runner/file-transfers/:transferId/parts/:partNumber runner.fileTransfers.upload    the session token (WEB-14)
 * POST /internal/v1/runner/file-transfers/:transferId/complete          runner.fileTransfers.complete  the session token (WEB-14)
 * POST /internal/v1/runner/source-sign-ins  runner.sourceSignIns.create  the session token (WEB-16)
 * GET  /internal/v1/runner/ai-settings      runner.aiSettings            the session token (WEB-17)
 * POST /internal/v1/runner/code-index       runner.codeIndex.report      the session token (CIX-5)
 * GET  /internal/v1/runner/library-skills    runner.librarySkills.list    the session token (SAG-03)
 * GET  /internal/v1/runner/library-skills/:name/versions/:version/bundle  runner.librarySkills.bundle  the session token (SAG-03)
 * POST /internal/v1/runner/specs-access     runner.specsAccess           the session token (CWK-1)
 * POST /internal/v1/runner/person-git       runner.personGit             the session token (PRQ-6)
 * POST /internal/v1/runner/person-git/push  runner.personGitPush         the session token (PRQ-6)
 * POST /internal/v1/runner/person-git/pull  runner.personGitPull         the session token (PRQ-6)
 * POST /internal/v1/runner/person-git/read  runner.personGitRead         the session token (PRQ-6)
 * POST /internal/v1/runner/person-git/bot   runner.personGitBot          the session token (CTL-5)
 * POST /internal/v1/runner/spend            runner.spend                 the session token (CTL-1)
 * POST /internal/v1/runner/tasks            runner.tasks                 the session token (AUT-1)
 * GET  /internal/v1/runner/systems          runner.systems               the session token (MCH-12)
 * GET  /internal/v1/runner/thread-machines  runner.threadMachines        the session token (MCH-2)
 * POST /internal/v1/runner/thread-machines/start  runner.threadMachineStart  the session token (MCH-2)
 * POST /internal/v1/runner/thread-machines/rest   runner.threadMachineRest   the session token (MCH-2)
 * POST /internal/v1/runner/thread-machines/call   runner.threadMachineCall   the session token (MCH-2)
 * POST /internal/v1/runner/thread-home      runner.threadHome            the session token (MCH-2)
 * POST /internal/v1/runner/person-sources   runner.personSources         the session token (CTL-7)
 * POST /internal/v1/runner/person-sources/states  runner.personSourceStates  the session token (CTL-7)
 * POST /internal/v1/runner/browser-sign-ins/{offer,open,renewed,held,account}  runner.browserSignIns.*  the session token (SHW-9)
 * POST /internal/v1/runner/run-films                           runner.runFilms.begin     the session token (CWK-5)
 * PUT  /internal/v1/runner/run-films/:filmId/pictures/:place   runner.runFilms.picture   the session token (CWK-5)
 * PUT  /internal/v1/runner/run-films/:filmId/parts/:partNumber runner.runFilms.part      the session token (CWK-5)
 * POST /internal/v1/runner/run-films/:filmId/complete          runner.runFilms.complete  the session token (CWK-5)
 * POST /internal/v1/runner/previews         runner.previews.create       the session token (SHW-2)
 * POST /internal/v1/runner/editor-settings  runner.webEditor.settings    the session token (SHW-6)
 * POST /internal/v1/runner/work             runner.allWork               the session token (CLI-8)
 * …    /internal/v1/runner/shared-chats…    runner.sharedChats.…         the session token (SHW-4; `shared-chats.ts` lists the six)
 * POST /internal/v1/runner/computers        runner.computers             the session token (CLI-7)
 * POST /internal/v1/runner/computers/call   runner.computerCall          the session token (CLI-7)
 * POST /internal/v1/runner/tunnels          runner.tunnels               the session token (CLI-4)
 * GET  /internal/v1/runner/chat-moves/:moveId/content   runner.chatMoves.content   the session token (CLI-5)
 * POST /internal/v1/runner/chat-moves/:moveId/begin      runner.chatMoves.begin     the session token (CLI-6)
 * PUT  /internal/v1/runner/chat-moves/:moveId/parts/:part runner.chatMoves.part     the session token (CLI-6)
 * POST /internal/v1/runner/chat-moves/:moveId/finish     runner.chatMoves.finish    the session token (CLI-6)
 *
 * The credential names the runner instance, its workspace and organisation: no path, query or body field does. A
 * refused credential answers 401 `unauthenticated` with `details.reason`, one of `RUNNER_AUTH_REFUSALS`.
 * Bodies are at most 1 MiB (8 MiB between a workspace and its threads' machines, 4 MiB for the settings of an editor, 14 MiB for a file that a chat writes on a person's computer). Routes that other issues add under `/internal/v1/runner/` follow the same rules.
 *
 * Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import {
  GitCredentialsRequest,
  GitCredentialsResponse,
  ProtectorKeyResponse,
  RunnerHeartbeat,
  RunnerHeartbeatResponse,
  RunnerPeopleRequest,
  RunnerPeopleResponse,
  RunnerRefreshRequest,
  RunnerRefreshResponse,
  RunnerRegisterRequest,
  RunnerRegisterResponse,
  WorkspaceInfo,
  WorkspaceSecretsResponse,
} from './runner-control.ts'
import { RunnerEventsBody, RunnerEventsResponse } from './runner-events.ts'
import { COMMIT_SIGNING_ROUTE, RunnerCommitSigning, RunnerCommitSigningRequest, RunnerSignature, RunnerSignRequest } from './commit-signing.ts'
import { MESSAGE_CHECKS_ROUTE, RUNNER_MESSAGE_CHECK_LIMITS, RunnerMessageServiceAnswer, RunnerMessageServiceRequest, RunnerMessageSubjectsAnswer, RunnerMessageSubjectsRequest } from './message-checks.ts'
import { PUBLIC_CODE_ROUTE, RUNNER_PUBLIC_CODE_LIMITS, RunnerPublicCode, RunnerPublicCodeCheck, RunnerPublicCodeCheckRequest, RunnerPublicCodeLinesRequest, RunnerPublicCodeRequest } from './public-code.ts'
import { PERSON_GIT_ROUTE, RunnerBotPushRequest, RunnerPersonGit, RunnerPersonGitRequest, RunnerPersonPull, RunnerPersonPullRequest, RunnerPersonPush, RunnerPersonPushRequest, RunnerPersonReadRequest } from './person-git.ts'
import { RUN_FILM_LIMITS } from '../schemas/cloud-run-film.ts'
import { RUN_FILMS_ROUTE, RUN_PICTURE_TYPE, RunFilmBegin, RunFilmCompleted, RunFilmParams, RunFilmPartParams, RunFilmPictureParams, RunFilmReceived, RunFilmWanted } from './run-films.ts'
import { ALL_WORK_ROUTE, RunnerAllWork, RunnerAllWorkAnswer } from './all-work.ts'
import {
  RunnerSharedChatCopy, RunnerSharedChatFileTaken, RunnerSharedChats, RunnerSharedChatTell, RunnerSharedChatTold, SHARED_CHAT_FILE_BYTES, SHARED_CHAT_TELL_BYTES, SHARED_CHATS_ROUTE,
  SharedChatFileParams, SharedChatGone, SharedChatParams, SharedChatTaken, SharedChatWordsKnown, SharedChatWordsParams,
} from './shared-chats.ts'
import {
  RunnerChatMoveBeginRequest, RunnerChatMoveBeginResponse, RunnerChatMoveContentQuery, RunnerChatMoveFinishResponse, RunnerChatMoveParams, RunnerChatMovePartParams,
  RunnerChatMovePartQuery, RunnerChatMovePartResponse,
} from './chat-moves.ts'
import { RUNNER_WEB_EDITOR_ROUTE, RunnerWebEditorChange, RunnerWebEditorKept } from './web-editor-calls.ts'
import { RUNNER_PREVIEWS_ROUTE, RunnerPreviewRequest, RunnerPreviewResponse } from './runner-previews.ts'
import {
  RunnerTransferClaimedRequest,
  RunnerTransferClaimedResponse,
  RunnerTransferCompleteRequest,
  RunnerTransferCompleteResponse,
  RunnerTransferContentQuery,
  RunnerTransferCreateRequest,
  RunnerTransferCreateResponse,
  RunnerTransferParams,
  RunnerTransferPartParams,
  RunnerTransferPartResponse,
  TRANSFER_CONTENT_TYPE,
  TRANSFER_PART_BYTES,
  TRANSFER_PART_TIMEOUT_SECONDS,
} from './file-transfers.ts'
import { SOURCE_SIGN_INS_ROUTE, SourceSignInRecordRequest, SourceSignInRecordResponse } from './source-sign-ins.ts'
import { AI_SETTINGS_ROUTE, RunnerAiSettingsResponse } from './ai-settings.ts'
import { CODE_INDEX_REPORT_ROUTE, CodeIndexContentReport, CodeIndexContentReportResponse } from './code-index.ts'
import { LIBRARY_SKILLS_ROUTE, RUNNER_LIBRARY_BUNDLE_CONTENT_TYPE, RunnerLibraryBundleParams, RunnerLibrarySkillList } from './skills-library.ts'
import { RunnerSpendRequest, RunnerSpendResponse, SPEND_ROUTE } from './spend.ts'
import { RunnerSpecsAccess, RunnerSpecsAccessRequest, SPECS_ACCESS_ROUTE } from './specs-access.ts'
import { RUNNER_TASKS_ROUTE, RunnerTasksRequest, RunnerTasksResponse } from './task-starts.ts'
import {
  RunnerThreadHome,
  RunnerThreadLineAnswer,
  RunnerThreadMachineAnswer,
  RunnerThreadMachineCall,
  RunnerThreadMachineRest,
  RunnerThreadMachines,
  RunnerThreadMachineStart,
  THREAD_HOME_ROUTE,
  THREAD_LINE_MAX_BYTES,
  THREAD_MACHINES_ROUTE,
} from './thread-line.ts'
import {
  BROWSER_SIGN_INS_ROUTE, RUNNER_BROWSER_SIGN_INS_LIMITS, RunnerSharedAccount, RunnerSharedAccountRequest, RunnerSignInAnswer, RunnerSignInKept, RunnerSignInOffer, RunnerSignInOffered, RunnerSignInOpen, RunnerSignInRenewed,
  RunnerSignInsEnded, RunnerSignInsHeld,
} from './browser-sign-ins.ts'
import { PERSON_SOURCES_ROUTE, RunnerPersonSources, RunnerPersonSourcesRequest, RunnerPersonSourceStates, RunnerPersonSourceStatesRequest } from './person-sources.ts'
import { IDENTITY_TOKENS_ROUTE, RunnerIdentityTokens, RunnerIdentityTokensRequest } from './cloud-sign-ins.ts'
import { PERSONAL_SECRETS_ROUTE, RunnerPersonalSecrets, RunnerPersonalSecretsRequest } from './personal-secrets.ts'
import { ORG_PLUGIN_BUNDLE_TYPE, ORG_PLUGIN_TROUBLES_ROUTE, RULES_ROUTE, RunnerPluginTroubles, RunnerRules, RunnerRulesHeld } from './rules.ts'
import { RunnerSystems, SYSTEMS_ROUTE } from './systems.ts'
import { REPOSITORY_WIKI_ROUTE, RunnerWiki, RunnerWikiRequest } from './repository-wiki.ts'
import { COMPUTER_CALL_BYTES, COMPUTER_CALL_ROUTE, COMPUTER_LINES_TYPE, COMPUTERS_ROUTE, RunnerComputerCall, RunnerComputers, RunnerComputersRequest } from './computers.ts'
import { RUNNER_TUNNELS_ROUTE, RunnerTunnelsRequest, RunnerTunnelsResponse } from './tunnel-calls.ts'
import { DATA_ASK_ACROSS_ROUTE, DATA_MAP_ROUTE, DATA_MAP_WORDS_ROUTE, RunnerDataAskAcross, RunnerDataMap, RunnerDataMapRequest, RunnerDataMapWords, RunnerDataMapWordsRequest } from './data-across.ts'
import { DATA_MAP_NUMBERS_ROUTE, DATA_NUMBER_ROUTE, RunnerDataMapNumbers, RunnerDataMapNumbersRequest, RunnerDataNumber } from './data-numbers.ts'
import { DATA_ASK_ROUTE, DATA_LINES_TYPE, DATA_NOTE_ROUTE, DATA_ROUTE, RunnerData, RunnerDataAsk, RunnerDataPropose, RunnerDataProposed, RunnerDataRequest } from './data.ts'

/** Why a runner credential was refused (`details.reason` of the 401, and the audit and metrics reason). */
export const RUNNER_AUTH_REFUSALS = ['token_invalid', 'token_used', 'token_expired', 'token_revoked', 'instance_stopped'] as const
export type RunnerAuthRefusal = (typeof RUNNER_AUTH_REFUSALS)[number]

/** Bodies of the runner routes are at most this many bytes (PLT-15 step 10). */
export const RUNNER_MAX_BODY_BYTES = 1024 * 1024

/** The details of a refused runner credential. */
export const RunnerAuthRefusalDetails = z.object({ reason: z.enum(RUNNER_AUTH_REFUSALS) })

export const RUNNER_ROUTES = {
  'runner.register': defineRoute({
    id: 'runner.register',
    method: 'POST',
    path: '/internal/v1/runner/register',
    body: RunnerRegisterRequest,
    response: RunnerRegisterResponse,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.workspace': defineRoute({
    id: 'runner.workspace',
    method: 'GET',
    path: '/internal/v1/runner/workspace',
    response: WorkspaceInfo,
    auth: 'runner',
    scope: 'none',
  }),
  'runner.refresh': defineRoute({
    id: 'runner.refresh',
    method: 'POST',
    path: '/internal/v1/runner/refresh',
    body: RunnerRefreshRequest,
    response: RunnerRefreshResponse,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.heartbeat': defineRoute({
    id: 'runner.heartbeat',
    method: 'POST',
    path: '/internal/v1/runner/heartbeat',
    body: RunnerHeartbeat,
    response: RunnerHeartbeatResponse,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.gitCredentials': defineRoute({
    id: 'runner.gitCredentials',
    method: 'POST',
    path: '/internal/v1/runner/git-credentials',
    body: GitCredentialsRequest,
    response: GitCredentialsResponse,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.people': defineRoute({
    id: 'runner.people',
    method: 'GET',
    path: '/internal/v1/runner/people',
    response: RunnerPeopleResponse,
    auth: 'runner',
    scope: 'none',
  }),
  'runner.peopleOf': defineRoute({
    id: 'runner.peopleOf',
    method: 'POST',
    path: '/internal/v1/runner/people',
    body: RunnerPeopleRequest,
    response: RunnerPeopleResponse,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.protectorKey': defineRoute({
    id: 'runner.protectorKey',
    method: 'GET',
    path: '/internal/v1/runner/protector-key',
    response: ProtectorKeyResponse,
    auth: 'runner',
    scope: 'none',
  }),
  'runner.secrets': defineRoute({
    id: 'runner.secrets',
    method: 'GET',
    path: '/internal/v1/runner/secrets',
    response: WorkspaceSecretsResponse,
    auth: 'runner',
    scope: 'none',
  }),
  'runner.events': defineRoute({
    id: 'runner.events',
    method: 'POST',
    path: '/internal/v1/runner/events',
    body: RunnerEventsBody,
    response: RunnerEventsResponse,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  // CTL-1: what a runner may use up of the budgets of its organisation (internal/spend.ts)
  'runner.spend': defineRoute({
    id: 'runner.spend',
    method: 'POST',
    path: SPEND_ROUTE,
    body: RunnerSpendRequest,
    response: RunnerSpendResponse,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  // WEB-14: large files between the browser and the workspace, through object storage (internal/file-transfers.ts).
  'runner.fileTransfers.content': defineRoute({
    id: 'runner.fileTransfers.content',
    method: 'GET',
    path: '/internal/v1/runner/file-transfers/:transferId/content',
    params: RunnerTransferParams,
    query: RunnerTransferContentQuery,
    response: { kind: 'stream', contentTypes: [TRANSFER_CONTENT_TYPE] },
    auth: 'runner',
    scope: 'none',
  }),
  'runner.fileTransfers.claimed': defineRoute({
    id: 'runner.fileTransfers.claimed',
    method: 'POST',
    path: '/internal/v1/runner/file-transfers/:transferId/claimed',
    params: RunnerTransferParams,
    body: RunnerTransferClaimedRequest,
    response: RunnerTransferClaimedResponse,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.fileTransfers.create': defineRoute({
    id: 'runner.fileTransfers.create',
    method: 'POST',
    path: '/internal/v1/runner/file-transfers',
    body: RunnerTransferCreateRequest,
    response: RunnerTransferCreateResponse,
    status: 201,
    auth: 'runner',
    scope: 'none',
    idempotency: 'supported',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.fileTransfers.upload': defineRoute({
    id: 'runner.fileTransfers.upload',
    method: 'PUT',
    path: '/internal/v1/runner/file-transfers/:transferId/parts/:partNumber',
    params: RunnerTransferPartParams,
    response: RunnerTransferPartResponse,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: TRANSFER_PART_BYTES,
    rawBody: { contentTypes: [TRANSFER_CONTENT_TYPE], timeoutSeconds: TRANSFER_PART_TIMEOUT_SECONDS },
  }),
  'runner.fileTransfers.complete': defineRoute({
    id: 'runner.fileTransfers.complete',
    method: 'POST',
    path: '/internal/v1/runner/file-transfers/:transferId/complete',
    params: RunnerTransferParams,
    body: RunnerTransferCompleteRequest,
    response: RunnerTransferCompleteResponse,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.sourceSignIns.create': defineRoute({
    id: 'runner.sourceSignIns.create',
    method: 'POST',
    path: `/internal/v1/runner/${SOURCE_SIGN_INS_ROUTE}`,
    body: SourceSignInRecordRequest,
    response: SourceSignInRecordResponse,
    status: 201,
    auth: 'runner',
    scope: 'none',
    idempotency: 'supported',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  // CLI-8: what the chats and threads of the workspace are now (internal/all-work.ts).
  'runner.allWork': defineRoute({
    id: 'runner.allWork',
    method: 'POST',
    path: `/internal/v1/runner/${ALL_WORK_ROUTE}`,
    body: RunnerAllWork,
    response: RunnerAllWorkAnswer,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  // SHW-4: the copy of a chat that is shared alone (internal/shared-chats.ts).
  'runner.sharedChats.list': defineRoute({
    id: 'runner.sharedChats.list',
    method: 'GET',
    path: `/internal/v1/runner/${SHARED_CHATS_ROUTE}`,
    response: RunnerSharedChats,
    auth: 'runner',
    scope: 'none',
  }),
  'runner.sharedChats.copy': defineRoute({
    id: 'runner.sharedChats.copy',
    method: 'GET',
    path: `/internal/v1/runner/${SHARED_CHATS_ROUTE}/:sharedChatId`,
    params: SharedChatParams,
    response: RunnerSharedChatCopy,
    auth: 'runner',
    scope: 'none',
  }),
  'runner.sharedChats.tell': defineRoute({
    id: 'runner.sharedChats.tell',
    method: 'POST',
    path: `/internal/v1/runner/${SHARED_CHATS_ROUTE}/:sharedChatId`,
    params: SharedChatParams,
    body: RunnerSharedChatTell,
    response: RunnerSharedChatTold,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: SHARED_CHAT_TELL_BYTES,
  }),
  'runner.sharedChats.file': defineRoute({
    id: 'runner.sharedChats.file',
    method: 'PUT',
    path: `/internal/v1/runner/${SHARED_CHATS_ROUTE}/:sharedChatId/files/:key`,
    params: SharedChatFileParams,
    response: RunnerSharedChatFileTaken,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: SHARED_CHAT_FILE_BYTES,
    rawBody: { contentTypes: [TRANSFER_CONTENT_TYPE], timeoutSeconds: TRANSFER_PART_TIMEOUT_SECONDS },
  }),
  'runner.sharedChats.gone': defineRoute({
    id: 'runner.sharedChats.gone',
    method: 'POST',
    path: `/internal/v1/runner/${SHARED_CHATS_ROUTE}/:sharedChatId/gone`,
    params: SharedChatParams,
    response: SharedChatGone,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.sharedChats.taken': defineRoute({
    id: 'runner.sharedChats.taken',
    method: 'POST',
    path: `/internal/v1/runner/${SHARED_CHATS_ROUTE}/words/:wordsId/taken`,
    params: SharedChatWordsParams,
    body: SharedChatTaken,
    response: SharedChatWordsKnown,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  // CLI-5: the file of a chat that a person moves into the workspace, piece by piece (internal/chat-moves.ts).
  'runner.chatMoves.content': defineRoute({
    id: 'runner.chatMoves.content',
    method: 'GET',
    path: '/internal/v1/runner/chat-moves/:moveId/content',
    params: RunnerChatMoveParams,
    query: RunnerChatMoveContentQuery,
    response: { kind: 'stream', contentTypes: [TRANSFER_CONTENT_TYPE] },
    auth: 'runner',
    scope: 'none',
  }),
  // CLI-6: the file of a chat that a person brings to their computer, stored in parts.
  'runner.chatMoves.begin': defineRoute({
    id: 'runner.chatMoves.begin',
    method: 'POST',
    path: '/internal/v1/runner/chat-moves/:moveId/begin',
    params: RunnerChatMoveParams,
    body: RunnerChatMoveBeginRequest,
    response: RunnerChatMoveBeginResponse,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.chatMoves.part': defineRoute({
    id: 'runner.chatMoves.part',
    method: 'PUT',
    path: '/internal/v1/runner/chat-moves/:moveId/parts/:part',
    params: RunnerChatMovePartParams,
    query: RunnerChatMovePartQuery,
    response: RunnerChatMovePartResponse,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: TRANSFER_PART_BYTES,
    rawBody: { contentTypes: [TRANSFER_CONTENT_TYPE], timeoutSeconds: TRANSFER_PART_TIMEOUT_SECONDS },
  }),
  'runner.chatMoves.finish': defineRoute({
    id: 'runner.chatMoves.finish',
    method: 'POST',
    path: '/internal/v1/runner/chat-moves/:moveId/finish',
    params: RunnerChatMoveParams,
    response: RunnerChatMoveFinishResponse,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  // SHW-2: an address for the app of a thread whose pull request is open (internal/runner-previews.ts).
  'runner.previews.create': defineRoute({
    id: 'runner.previews.create',
    method: 'POST',
    path: `/internal/v1/runner/${RUNNER_PREVIEWS_ROUTE}`,
    body: RunnerPreviewRequest,
    response: RunnerPreviewResponse,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  // SHW-6: what a person changed in the settings and extensions of their editor in the browser (internal/web-editor-calls.ts).
  'runner.webEditor.settings': defineRoute({
    id: 'runner.webEditor.settings',
    method: 'POST',
    path: `/internal/v1/runner/${RUNNER_WEB_EDITOR_ROUTE}`,
    body: RunnerWebEditorChange,
    response: RunnerWebEditorKept,
    auth: 'runner',
    scope: 'none',
    // All that is kept for a person at once, each character written as \u0001
    maxBodyBytes: 4 * 1024 * 1024,
  }),
  // WEB-17: the organisation's AI connections and policies for this workspace (internal/ai-settings.ts).
  'runner.aiSettings': defineRoute({
    id: 'runner.aiSettings',
    method: 'GET',
    path: `/internal/v1/runner/${AI_SETTINGS_ROUTE}`,
    response: RunnerAiSettingsResponse,
    auth: 'runner',
    scope: 'none',
  }),
  // CIX-5: the files whose content the code index left them out for (internal/code-index.ts).
  'runner.codeIndex.report': defineRoute({
    id: 'runner.codeIndex.report',
    method: 'POST',
    path: `/internal/v1/runner/${CODE_INDEX_REPORT_ROUTE}`,
    body: CodeIndexContentReport,
    response: CodeIndexContentReportResponse,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  // SAG-03: what the workspace loads of the organisation's Skills Library, and each version's tar (internal/skills-library.ts).
  'runner.librarySkills.list': defineRoute({
    id: 'runner.librarySkills.list',
    method: 'GET',
    path: `/internal/v1/runner/${LIBRARY_SKILLS_ROUTE}`,
    response: RunnerLibrarySkillList,
    auth: 'runner',
    scope: 'none',
  }),
  'runner.librarySkills.bundle': defineRoute({
    id: 'runner.librarySkills.bundle',
    method: 'GET',
    path: `/internal/v1/runner/${LIBRARY_SKILLS_ROUTE}/:name/versions/:version/bundle`,
    params: RunnerLibraryBundleParams,
    response: { kind: 'stream', contentTypes: [RUNNER_LIBRARY_BUNDLE_CONTENT_TYPE] },
    auth: 'runner',
    scope: 'none',
  }),
  // CWK-1: the projects a workspace's repositories belong to, for one person there, with an access for the calls of their sessions.
  'runner.specsAccess': defineRoute({
    id: 'runner.specsAccess',
    method: 'POST',
    path: `/internal/v1/runner/${SPECS_ACCESS_ROUTE}`,
    body: RunnerSpecsAccessRequest,
    response: RunnerSpecsAccess,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  // WIS-3: the wikis of a workspace's repositories, for the sessions in it (internal/repository-wiki.ts).
  'runner.repositoryWiki': defineRoute({
    id: 'runner.repositoryWiki',
    method: 'POST',
    path: `/internal/v1/runner/${REPOSITORY_WIKI_ROUTE}`,
    body: RunnerWikiRequest,
    response: RunnerWiki,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  // CLI-7: a folder of a person's own computer, for that person's chats (internal/computers.ts).
  'runner.computers': defineRoute({
    id: 'runner.computers',
    method: 'POST',
    path: `/internal/v1/runner/${COMPUTERS_ROUTE}`,
    body: RunnerComputersRequest,
    response: RunnerComputers,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.computerCall': defineRoute({
    id: 'runner.computerCall',
    method: 'POST',
    path: `/internal/v1/runner/${COMPUTER_CALL_ROUTE}`,
    body: RunnerComputerCall,
    response: { kind: 'stream', contentTypes: [COMPUTER_LINES_TYPE] },
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: COMPUTER_CALL_BYTES,
  }),
  // WIS-4: the organisation's databases, for the agents of a workspace (internal/data.ts).
  'runner.data': defineRoute({
    id: 'runner.data',
    method: 'POST',
    path: `/internal/v1/runner/${DATA_ROUTE}`,
    body: RunnerDataRequest,
    response: RunnerData,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.dataAsk': defineRoute({
    id: 'runner.dataAsk',
    method: 'POST',
    path: `/internal/v1/runner/${DATA_ASK_ROUTE}`,
    body: RunnerDataAsk,
    response: { kind: 'stream', contentTypes: [DATA_LINES_TYPE] },
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.dataNote': defineRoute({
    id: 'runner.dataNote',
    method: 'POST',
    path: `/internal/v1/runner/${DATA_NOTE_ROUTE}`,
    body: RunnerDataPropose,
    response: RunnerDataProposed,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  // ACR-3: the company map, and one question over several sources (internal/data-across.ts).
  'runner.dataMap': defineRoute({
    id: 'runner.dataMap',
    method: 'POST',
    path: `/internal/v1/runner/${DATA_MAP_ROUTE}`,
    body: RunnerDataMapRequest,
    response: RunnerDataMap,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  // USE-1: a word with several meanings is asked back once, and what the person means is kept for them.
  'runner.dataMapWords': defineRoute({
    id: 'runner.dataMapWords',
    method: 'POST',
    path: `/internal/v1/runner/${DATA_MAP_WORDS_ROUTE}`,
    body: RunnerDataMapWordsRequest,
    response: RunnerDataMapWords,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  // #2470: numbers of the map that measure the goal of a workstream (internal/data-numbers.ts).
  'runner.dataMapNumbers': defineRoute({
    id: 'runner.dataMapNumbers',
    method: 'POST',
    path: `/internal/v1/runner/${DATA_MAP_NUMBERS_ROUTE}`,
    body: RunnerDataMapNumbersRequest,
    response: RunnerDataMapNumbers,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.dataNumber': defineRoute({
    id: 'runner.dataNumber',
    method: 'POST',
    path: `/internal/v1/runner/${DATA_NUMBER_ROUTE}`,
    body: RunnerDataNumber,
    response: { kind: 'stream', contentTypes: [DATA_LINES_TYPE] },
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.dataAskAcross': defineRoute({
    id: 'runner.dataAskAcross',
    method: 'POST',
    path: `/internal/v1/runner/${DATA_ASK_ACROSS_ROUTE}`,
    body: RunnerDataAskAcross,
    response: { kind: 'stream', contentTypes: [DATA_LINES_TYPE] },
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  // CLI-4: what people left running in the shells of their own computer (internal/tunnel-calls.ts).
  'runner.tunnels': defineRoute({
    id: 'runner.tunnels',
    method: 'POST',
    path: `/internal/v1/runner/${RUNNER_TUNNELS_ROUTE}`,
    body: RunnerTunnelsRequest,
    response: RunnerTunnelsResponse,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  // PRQ-7: the signatures of commits (internal/commit-signing.ts).
  'runner.commitSigning': defineRoute({
    id: 'runner.commitSigning',
    method: 'POST',
    path: `/internal/v1/runner/${COMMIT_SIGNING_ROUTE}`,
    body: RunnerCommitSigningRequest,
    response: RunnerCommitSigning,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.commitSigningSign': defineRoute({
    id: 'runner.commitSigningSign',
    method: 'POST',
    path: `/internal/v1/runner/${COMMIT_SIGNING_ROUTE}/sign`,
    body: RunnerSignRequest,
    response: RunnerSignature,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  // PRQ-6: commits and pull requests in the name of the person who works in a session (internal/person-git.ts).
  'runner.personGit': defineRoute({
    id: 'runner.personGit',
    method: 'POST',
    path: `/internal/v1/runner/${PERSON_GIT_ROUTE}`,
    body: RunnerPersonGitRequest,
    response: RunnerPersonGit,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.personGitPush': defineRoute({
    id: 'runner.personGitPush',
    method: 'POST',
    path: `/internal/v1/runner/${PERSON_GIT_ROUTE}/push`,
    body: RunnerPersonPushRequest,
    response: RunnerPersonPush,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.personGitPull': defineRoute({
    id: 'runner.personGitPull',
    method: 'POST',
    path: `/internal/v1/runner/${PERSON_GIT_ROUTE}/pull`,
    body: RunnerPersonPullRequest,
    response: RunnerPersonPull,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.personGitRead': defineRoute({
    id: 'runner.personGitRead',
    method: 'POST',
    path: `/internal/v1/runner/${PERSON_GIT_ROUTE}/read`,
    body: RunnerPersonReadRequest,
    response: RunnerPersonPush,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.personGitBot': defineRoute({
    id: 'runner.personGitBot',
    method: 'POST',
    path: `/internal/v1/runner/${PERSON_GIT_ROUTE}/bot`,
    body: RunnerBotPushRequest,
    response: RunnerPersonPush,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  // SCN-7: new code is compared with public code before a pull request (internal/public-code.ts).
  'runner.publicCode': defineRoute({
    id: 'runner.publicCode',
    method: 'POST',
    path: `/internal/v1/runner/${PUBLIC_CODE_ROUTE}`,
    body: RunnerPublicCodeRequest,
    response: RunnerPublicCode,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.publicCodeCheck': defineRoute({
    id: 'runner.publicCodeCheck',
    method: 'POST',
    path: `/internal/v1/runner/${PUBLIC_CODE_ROUTE}/check`,
    body: RunnerPublicCodeCheckRequest,
    response: RunnerPublicCodeCheck,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_PUBLIC_CODE_LIMITS.bodyBytes,
  }),
  'runner.publicCodeLines': defineRoute({
    id: 'runner.publicCodeLines',
    method: 'POST',
    path: `/internal/v1/runner/${PUBLIC_CODE_ROUTE}/lines`,
    body: RunnerPublicCodeLinesRequest,
    response: RunnerPublicCode,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  // AUT-1: the tasks of a workspace, so that something from outside can start one while the workspace sleeps.
  'runner.tasks': defineRoute({
    id: 'runner.tasks',
    method: 'POST',
    path: `/internal/v1/runner/${RUNNER_TASKS_ROUTE}`,
    body: RunnerTasksRequest,
    response: RunnerTasksResponse,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  // MCH-2: the line between a workspace and the machines of its threads (modules/runners/threads/line-routes.ts).
  'runner.threadMachines': defineRoute({
    id: 'runner.threadMachines',
    method: 'GET',
    path: `/internal/v1/runner/${THREAD_MACHINES_ROUTE}`,
    response: RunnerThreadMachines,
    auth: 'runner',
    scope: 'none',
  }),
  'runner.threadMachineStart': defineRoute({
    id: 'runner.threadMachineStart',
    method: 'POST',
    path: `/internal/v1/runner/${THREAD_MACHINES_ROUTE}/start`,
    body: RunnerThreadMachineStart,
    response: RunnerThreadMachineAnswer,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.threadMachineRest': defineRoute({
    id: 'runner.threadMachineRest',
    method: 'POST',
    path: `/internal/v1/runner/${THREAD_MACHINES_ROUTE}/rest`,
    body: RunnerThreadMachineRest,
    response: RunnerThreadMachineAnswer,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.threadMachineCall': defineRoute({
    id: 'runner.threadMachineCall',
    method: 'POST',
    path: `/internal/v1/runner/${THREAD_MACHINES_ROUTE}/call`,
    body: RunnerThreadMachineCall,
    response: RunnerThreadLineAnswer,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: THREAD_LINE_MAX_BYTES,
  }),
  'runner.threadHome': defineRoute({
    id: 'runner.threadHome',
    method: 'POST',
    path: `/internal/v1/runner/${THREAD_HOME_ROUTE}`,
    body: RunnerThreadHome,
    response: RunnerThreadLineAnswer,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: THREAD_LINE_MAX_BYTES,
  }),
  // MCH-12: the systems of the company's network that programs in the workspace reach (their connections: SYSTEMS_TUNNEL_PATH).
  'runner.systems': defineRoute({
    id: 'runner.systems',
    method: 'GET',
    path: `/internal/v1/runner/${SYSTEMS_ROUTE}`,
    response: RunnerSystems,
    auth: 'runner',
    scope: 'none',
  }),
  // MCH-13: tokens with which one piece of work signs in to the organisation's cloud account (internal/cloud-sign-ins.ts).
  'runner.identityTokens': defineRoute({
    id: 'runner.identityTokens',
    method: 'POST',
    path: `/internal/v1/runner/${IDENTITY_TOKENS_ROUTE}`,
    body: RunnerIdentityTokensRequest,
    response: RunnerIdentityTokens,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  // CTL-8: the own secrets of one person who works in the workspace, for their commands alone (internal/personal-secrets.ts).
  'runner.personalSecrets': defineRoute({
    id: 'runner.personalSecrets',
    method: 'POST',
    path: `/internal/v1/runner/${PERSONAL_SECRETS_ROUTE}`,
    body: RunnerPersonalSecretsRequest,
    response: RunnerPersonalSecrets,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  // CTL-6: the sets of rules that hold in the workspace, signed (internal/rules.ts), and that the runner took them over.
  'runner.rules': defineRoute({
    id: 'runner.rules',
    method: 'GET',
    path: `/internal/v1/runner/${RULES_ROUTE}`,
    response: RunnerRules,
    auth: 'runner',
    scope: 'none',
  }),
  'runner.rulesHeld': defineRoute({
    id: 'runner.rulesHeld',
    method: 'POST',
    path: `/internal/v1/runner/${RULES_ROUTE}/held`,
    body: RunnerRulesHeld,
    response: z.undefined(),
    status: 204,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  // CTL-14: the copy of a plugin that the organisation gives out, and what is wrong with the ones that are here (internal/rules.ts).
  'runner.orgPlugins.bundle': defineRoute({
    id: 'runner.orgPlugins.bundle',
    method: 'GET',
    path: '/internal/v1/runner/plugins/:pluginId/versions/:number/bundle',
    params: z.strictObject({ pluginId: z.uuid(), number: z.coerce.number().int().min(1).max(2_147_483_647) }),
    response: { kind: 'stream', contentTypes: [ORG_PLUGIN_BUNDLE_TYPE] },
    auth: 'runner',
    scope: 'none',
  }),
  'runner.orgPlugins.troubles': defineRoute({
    id: 'runner.orgPlugins.troubles',
    method: 'POST',
    path: `/internal/v1/runner/${ORG_PLUGIN_TROUBLES_ROUTE}`,
    body: RunnerPluginTroubles,
    response: z.undefined(),
    status: 204,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  // CTL-13: a text that only a service or a model of the organisation can judge (internal/message-checks.ts).
  'runner.messageService': defineRoute({
    id: 'runner.messageService',
    method: 'POST',
    path: `/internal/v1/runner/${MESSAGE_CHECKS_ROUTE}/service`,
    body: RunnerMessageServiceRequest,
    response: RunnerMessageServiceAnswer,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MESSAGE_CHECK_LIMITS.bodyBytes,
    answerSeconds: RUNNER_MESSAGE_CHECK_LIMITS.serviceSeconds,
  }),
  'runner.messageSubjects': defineRoute({
    id: 'runner.messageSubjects',
    method: 'POST',
    path: `/internal/v1/runner/${MESSAGE_CHECKS_ROUTE}/subjects`,
    body: RunnerMessageSubjectsRequest,
    response: RunnerMessageSubjectsAnswer,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MESSAGE_CHECK_LIMITS.bodyBytes,
    answerSeconds: RUNNER_MESSAGE_CHECK_LIMITS.subjectSeconds,
  }),
  // CTL-7: the sources that each person signs in to themselves (internal/person-sources.ts, with the calls to them, which are no part of this table).
  'runner.personSources': defineRoute({
    id: 'runner.personSources',
    method: 'POST',
    path: `/internal/v1/runner/${PERSON_SOURCES_ROUTE}`,
    body: RunnerPersonSourcesRequest,
    response: RunnerPersonSources,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.personSourceStates': defineRoute({
    id: 'runner.personSourceStates',
    method: 'POST',
    path: `/internal/v1/runner/${PERSON_SOURCES_ROUTE}/states`,
    body: RunnerPersonSourceStatesRequest,
    response: RunnerPersonSourceStates,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  // SHW-9: sign-ins of the browser that hold for the whole organisation (internal/browser-sign-ins.ts).
  'runner.browserSignIns.offer': defineRoute({
    id: 'runner.browserSignIns.offer',
    method: 'POST',
    path: `/internal/v1/runner/${BROWSER_SIGN_INS_ROUTE}/offer`,
    body: RunnerSignInOffer,
    response: RunnerSignInOffered,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_BROWSER_SIGN_INS_LIMITS.bodyBytes,
  }),
  'runner.browserSignIns.open': defineRoute({
    id: 'runner.browserSignIns.open',
    method: 'POST',
    path: `/internal/v1/runner/${BROWSER_SIGN_INS_ROUTE}/open`,
    body: RunnerSignInOpen,
    response: RunnerSignInAnswer,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.browserSignIns.renewed': defineRoute({
    id: 'runner.browserSignIns.renewed',
    method: 'POST',
    path: `/internal/v1/runner/${BROWSER_SIGN_INS_ROUTE}/renewed`,
    body: RunnerSignInRenewed,
    response: RunnerSignInKept,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_BROWSER_SIGN_INS_LIMITS.bodyBytes,
  }),
  'runner.browserSignIns.held': defineRoute({
    id: 'runner.browserSignIns.held',
    method: 'POST',
    path: `/internal/v1/runner/${BROWSER_SIGN_INS_ROUTE}/held`,
    body: RunnerSignInsHeld,
    response: RunnerSignInsEnded,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.browserSignIns.account': defineRoute({
    id: 'runner.browserSignIns.account',
    method: 'POST',
    path: `/internal/v1/runner/${BROWSER_SIGN_INS_ROUTE}/account`,
    body: RunnerSharedAccountRequest,
    response: RunnerSharedAccount,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  // CWK-5: the film of how a cloud run's change was tried out (internal/run-films.ts).
  'runner.runFilms.begin': defineRoute({
    id: 'runner.runFilms.begin',
    method: 'POST',
    path: `/internal/v1/runner/${RUN_FILMS_ROUTE}`,
    body: RunFilmBegin,
    response: RunFilmWanted,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.runFilms.picture': defineRoute({
    id: 'runner.runFilms.picture',
    method: 'PUT',
    path: `/internal/v1/runner/${RUN_FILMS_ROUTE}/:filmId/pictures/:place`,
    params: RunFilmPictureParams,
    response: RunFilmReceived,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUN_FILM_LIMITS.pictureBytes,
    rawBody: { contentTypes: [RUN_PICTURE_TYPE], timeoutSeconds: TRANSFER_PART_TIMEOUT_SECONDS },
  }),
  'runner.runFilms.part': defineRoute({
    id: 'runner.runFilms.part',
    method: 'PUT',
    path: `/internal/v1/runner/${RUN_FILMS_ROUTE}/:filmId/parts/:partNumber`,
    params: RunFilmPartParams,
    response: RunFilmReceived,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: TRANSFER_PART_BYTES,
    rawBody: { contentTypes: [TRANSFER_CONTENT_TYPE], timeoutSeconds: TRANSFER_PART_TIMEOUT_SECONDS },
  }),
  'runner.runFilms.complete': defineRoute({
    id: 'runner.runFilms.complete',
    method: 'POST',
    path: `/internal/v1/runner/${RUN_FILMS_ROUTE}/:filmId/complete`,
    params: RunFilmParams,
    response: RunFilmCompleted,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
} as const
