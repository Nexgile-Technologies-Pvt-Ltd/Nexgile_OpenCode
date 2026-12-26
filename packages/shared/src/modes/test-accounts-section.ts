/**
 * Tester mode's per-turn "# Test Accounts" section (Coding Agent `src/services/e2e/accounts.ts`
 * `testAccountsSection` and `SecretRun.describeAccounts`): each environment's accounts of the
 * project's .nexgile/browser.json and the NAMES to type for them (never a value), then the
 * variables a saved journey reads instead. In this app the values come from the same file the
 * built-in browser fills names from (`config/browser-test-accounts.ts`), approved in Settings → Browser.
 */

import { readBrowserProjectFile, browserProjectApprovalState } from '../config/browser-project-approval.ts';
import { ACCOUNT_FIELDS, fillName, parseSecretRef } from '../config/browser-project-file.ts';


/** The mode whose turns carry the test accounts: it types them while it drives, and saves journeys that read them. */
export const TESTER_MODE_SLUG = 'tester';

/** The prefix of the variables a saved journey reads an account from (`journeys/run.ts` `journeyVariableName`). */
const E2E_VARIABLE_PREFIX = 'E2E_';

/** Names only, as the agent reads them: which accounts exist and what to type for each value. */
export function describeTestAccounts(folder: string): string {
  const read = readBrowserProjectFile(folder);
  const parsed = read.parsed;
  const lines: string[] = [];
  let declared = 0;
  for (const environment of parsed.environments) {
    for (const [account, config] of Object.entries(environment.accounts)) {
      declared++;
      const parts: string[] = [];
      for (const field of ACCOUNT_FIELDS) {
        if (config[field] === undefined) continue;
        const ref = parseSecretRef(config[field], field);
        const label = field === 'authenticator' ? 'authenticator code' : field;
        parts.push(ref.ok && ref.ref.kind === 'literal' ? `${label} ${ref.ref.value}` : `${label} ${fillName(environment.name, account, field)}`);
      }
      if (parts.length > 0) lines.push(`- ${environment.name} (${environment.kind}): ${account}: ${parts.join(', ')}`);
    }
  }
  const approved = read.exists && browserProjectApprovalState(read) === 'trusted';
  if (lines.length > 0 && !approved) {
    return (
      `.nexgile/browser.json declares ${declared === 1 ? 'a test account' : `${declared} test accounts`}, ` +
      'but the user has not approved the file as it is now, so none can be typed yet. ' +
      'Ask the user to approve it (Settings → Browser), then try again. ' +
      'Do not guess a password or ask for one in the chat.'
    );
  }
  if (lines.length === 0) {
    return 'No test accounts are set up. They are defined per environment in .nexgile/browser.json (accounts), once the user has approved that file.';
  }
  return [
    'Test accounts (you never see the values; type the NAME and the browser fills the value as it types; a name is no secret, so you may write it in the chat):',
    ...lines,
    'Type a name with browser_tool\'s type or fill on a field from the page snapshot. A value only goes into its own environment\'s sites. An authenticator code name gives the code of that moment.',
    'If a sign-in is refused twice, stop, since many systems lock an account after a few wrong passwords, and ask the user to check the password where it is kept (Settings → Browser → Test accounts, or the variable it comes from); do not guess, and never ask for a value in the chat.',
  ].join('\n');
}

/** The section, for a Tester turn in `folder` (the chat's project folder). */
export function testAccountsSection(folder: string): string {
  const accounts = describeTestAccounts(folder).trim();
  if (!accounts) return '';
  return [
    '# Test Accounts',
    accounts,
    `A saved journey reads an account from ${E2E_VARIABLE_PREFIX}<ACCOUNT>_<FIELD> instead (STAGING_ADMIN_PASSWORD → ${E2E_VARIABLE_PREFIX}ADMIN_PASSWORD, and ${E2E_VARIABLE_PREFIX}ADMIN_OTP_KEY for an authenticator's key), so it runs in every environment. Never write a value or an environment's own name into a journey.`,
  ].join('\n');
}
