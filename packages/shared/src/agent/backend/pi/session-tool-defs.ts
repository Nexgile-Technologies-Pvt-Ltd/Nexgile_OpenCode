/**
 * Pi Session Tool Proxy Definitions
 *
 * Thin wrapper around the canonical tool definitions in @nexgile/session-tools-core.
 * Adds the `mcp__session__` prefix that the Pi SDK expects.
 */

import {
  getToolDefsAsJsonSchema,
  SESSION_TOOL_NAMES,
  type JsonSchemaToolDef,
} from '@nexgile/session-tools-core';
import { FEATURE_FLAGS } from '../../../feature-flags.ts';
import { isDecisionFeatureActive } from '../../../decisions/resolve.ts';
import { getArtifactsPolicyState, getOfficeAddinsEnabled, isBrowserToolAvailable } from '../../../config/storage.ts';
import { isCodeGraphOffered } from '../../../code-graph/index.ts';
import { isCodeHistoryOffered } from '../../../code-history/index.ts';
import { areStacksOffered } from '../../../threads/stacks-offered.ts';
import { isRepositoryWikiOffered } from '../../../repository-wiki/offered.ts';
import { areComputersOffered } from '../../../computers/offered.ts';
import { areDatabasesOffered, areMapQuestionsOffered, isCompanyMapOffered } from '../../../databases/offered.ts';
import { isLargeFileFetchOffered } from '../../../large-files/index.ts';
import { computerUseOffer } from '../../../computer-use/settings.ts';
import { isPhoneToolOffered } from '../../phone-tool.ts';
import type { SessionToolProfileOptions } from '../../session-scoped-tools.ts';

export type SessionToolProxyDef = JsonSchemaToolDef;

export { SESSION_TOOL_NAMES };

/** `sessionId`: the chat the tools are for (`/computer-use` turns computer use on for one chat). */
export function getSessionToolProxyDefs(profileOptions?: SessionToolProfileOptions, sessionId?: string): SessionToolProxyDef[] {
  return getToolDefsAsJsonSchema({
    prefix: 'mcp__session__',
    includeDeveloperFeedback: FEATURE_FLAGS.developerFeedback,
    // Same gates as the Claude path (session-scoped-tools.ts): advertise `decide`
    // only while the decision layer is on, `browser_tool` only while the built-in
    // browser is enabled.
    includeDecide: isDecisionFeatureActive('decideTool'),
    // Settings > Browser: "Let the agent use a browser", and for Coding mode "Check UI changes in the browser" (BRW-01).
    includeBrowser: isBrowserToolAvailable(profileOptions?.profile),
    includeOffice: getOfficeAddinsEnabled(),
    includeComputerUse: computerUseOffer(sessionId),
    includePhones: isPhoneToolOffered(),
    includeCodeGraph: isCodeGraphOffered(),
    includeCodeHistory: isCodeHistoryOffered(),
    includeStacks: areStacksOffered(),
    includeRepositoryWiki: isRepositoryWikiOffered(),
    includeDatabases: areDatabasesOffered(),
    includeCompanyMap: isCompanyMapOffered(),
    includeMapQuestions: areMapQuestionsOffered(),
    includeComputers: areComputersOffered(sessionId),
    includeLargeFiles: isLargeFileFetchOffered(),
    // ART-37: no artifact or page tool while artifacts are turned off (by the person or the organisation)
    includeArtifacts: getArtifactsPolicyState().enabled,
    // Tools that cannot run on this platform (script_sandbox on Windows) are not offered
    platform: process.platform,
    ...profileOptions,
  });
}
