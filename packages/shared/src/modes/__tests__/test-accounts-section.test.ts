/**
 * Tester mode's per-turn "# Test Accounts" (Coding Agent `testAccountsSection`): names, never values.
 */
import { afterAll, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { CONFIG_FILE } from '../../config/storage/config-file.ts';
import { addTrustedFolder } from '../../config/trusted-folders.ts';
import { approveBrowserProjectFile } from '../../config/browser-project-approval.ts';
import { testAccountsSection } from '../test-accounts-section.ts';
import { PromptBuilder } from '../../agent/core/prompt-builder.ts';

const saved = existsSync(CONFIG_FILE) ? readFileSync(CONFIG_FILE, 'utf-8') : null;
mkdirSync(dirname(CONFIG_FILE), { recursive: true });
if (saved === null) writeFileSync(CONFIG_FILE, JSON.stringify({ workspaces: [], activeWorkspaceId: null }));
const folders: string[] = [];
afterAll(() => {
  if (saved === null) rmSync(CONFIG_FILE, { force: true });
  else writeFileSync(CONFIG_FILE, saved);
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

function project(browserJson?: unknown): string {
  const folder = mkdtempSync(join(tmpdir(), 'test-accounts-'));
  folders.push(folder);
  if (browserJson) {
    mkdirSync(join(folder, '.nexgile'), { recursive: true });
    writeFileSync(join(folder, '.nexgile', 'browser.json'), JSON.stringify(browserJson));
  }
  return folder;
}

const FILE = { environments: { staging: { kind: 'staging', url: 'https://staging.shop.example', accounts: { admin: { email: 'admin@shop.example', password: 'env:STAGING_PW', authenticator: 'env:STAGING_OTP' } } } } };
const JOURNEYS = "A saved journey reads an account from E2E_<ACCOUNT>_<FIELD> instead (STAGING_ADMIN_PASSWORD → E2E_ADMIN_PASSWORD, and E2E_ADMIN_OTP_KEY for an authenticator's key), so it runs in every environment. Never write a value or an environment's own name into a journey.";

describe('Test Accounts (Coding Agent testAccountsSection)', () => {
  it('none set up', () => {
    expect(testAccountsSection(project())).toBe(`# Test Accounts\nNo test accounts are set up. They are defined per environment in .nexgile/browser.json (accounts), once the user has approved that file.\n${JOURNEYS}`);
  });

  it('declared but not approved: none can be typed, and the agent is told to ask for the approval', () => {
    expect(testAccountsSection(project(FILE))).toContain('.nexgile/browser.json declares a test account, but the user has not approved the file as it is now, so none can be typed yet. Ask the user to approve it (Settings → Browser), then try again. Do not guess a password or ask for one in the chat.');
  });

  it('approved: each account by the names to type, a plain email as it is, never a value', () => {
    const folder = project(FILE);
    addTrustedFolder(folder);
    approveBrowserProjectFile(folder);
    const section = testAccountsSection(folder);
    expect(section).toContain('# Test Accounts\nTest accounts (you never see the values; type the NAME and the browser fills the value as it types; a name is no secret, so you may write it in the chat):\n- staging (staging): admin: email admin@shop.example, password STAGING_ADMIN_PASSWORD, authenticator code STAGING_ADMIN_OTP');
    expect(section).toContain(JOURNEYS);
    expect(section).not.toContain('STAGING_PW');
  });

  it('is in each Tester turn, and in no other mode', () => {
    const folder = project();
    const builder = new PromptBuilder({ workspace: { id: 'w', name: 'w', rootPath: folder }, session: { id: 'tester-turn', workingDirectory: folder } } as never);
    builder.setCurrentModeProvider(() => ({ slug: 'tester', name: 'Tester' }));
    expect(builder.buildVolatileContextParts({}).join('\n')).toContain('<test_accounts>\n# Test Accounts\nNo test accounts are set up.');
    builder.setCurrentModeProvider(() => ({ slug: 'code', name: 'Code' }));
    expect(builder.buildVolatileContextParts({}).join('\n')).not.toContain('# Test Accounts');
  });
});
