import { describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import fixture from './fixtures/coding-agent-modes.json';
import {
  DEFAULT_MODES,
  SPECIALIST_MODES,
  TRANSLATE_INSTRUCTIONS,
  TRANSLATE_MODE,
  TRANSLATE_ROLE_DEFINITION,
  getAllModes,
  getModeBySlug,
  getModePromptSection,
  isHiddenModeSlug,
  isToolOfferedInMode,
  listedModes,
  modeConfigSchema,
  type ModeConfig,
} from '../index.ts';
import { evaluateModeToolUse } from '../policy.ts';

const mode = (slug: string): ModeConfig => getModeBySlug(slug)!;
const sha = (text: string | undefined) => (text === undefined ? null : createHash('sha256').update(text).digest('hex'));

/** The fixture's 21 specialist modes: everything after the 14 core modes. */
const EXPECTED = fixture.modes.slice(14);

/**
 * ART-04 (the Coding Agent's D9): UI Designer writes its previews in the session's own folder, not
 * `agent_generated/ui-preview/` in the person's folder, so its write rule and its role text differ
 * from the fixture on purpose. Its own tests below check them.
 */
const SESSION_FOLDER_MODES = new Set(['ui-designer']);

/** This app's only wording changes to the specialist modes' text: the host it names. */
function codingAgentText(text: string | undefined): string | undefined {
  return text
    ?.replace('In Nexgile\n  Code the app puts a Preview button', 'In the VS Code\n  extension the app puts a Preview button')
    .replace('which Nexgile Code shows\n  and the terminal app does not', 'which the VS Code extension shows\n  and the terminal app does not')
    .replace('These diagram types fail to render in Nexgile Code: its Mermaid renderer has no C4 support.', 'These diagram types fail to render in VS Code webviews due to lazy-loading issues in Mermaid\'s bundled build.');
}

describe('specialist modes (MSH-03)', () => {
  it('lists the 21 specialist modes with the Coding Agent\'s names, after the core modes', () => {
    expect(SPECIALIST_MODES.map(m => m.name)).toEqual([
      'Refactor', 'Test Gen', 'Doc Gen', 'Security', 'API Mod', 'Dep Upgrade', 'Issue Fixer', 'PR Fixer',
      'Merge Resolver', 'Docs Extractor', 'Issue Investigator', 'Issue Writer', 'DB Migrator', 'DB Architect',
      'Code Architect', 'DevOps', 'API Tester', 'Code Reviewer', 'Translate', 'UI Designer', 'Dev',
    ]);
    const listed = listedModes(getAllModes()).map(m => m.slug);
    expect(listed.slice(11, 32)).toEqual(EXPECTED.map(m => m.slug));
    for (const m of SPECIALIST_MODES) expect(isHiddenModeSlug(m.slug)).toBe(false);
  });

  it('fixture: slugs, names and order equal the Coding Agent\'s', () => {
    expect(EXPECTED).toHaveLength(21);
    expect(SPECIALIST_MODES.map(m => ({ slug: m.slug, name: m.name }))).toEqual(EXPECTED.map(m => ({ slug: m.slug, name: m.name })));
    // The whole built-in list is the Coding Agent's DEFAULT_MODES, then this app's own (➕)
    expect(DEFAULT_MODES.slice(0, 35).map(m => m.slug)).toEqual(fixture.modes.map(m => m.slug));
    expect(DEFAULT_MODES.slice(35).map(m => m.slug)).toEqual(['bugfix', 'quick-spec']);
  });

  it('snapshot: each specialist mode\'s groups, file restrictions and options equal the Coding Agent\'s', () => {
    for (const expected of EXPECTED) {
      const actual = mode(expected.slug);
      if (!SESSION_FOLDER_MODES.has(expected.slug)) {
        expect({ slug: actual.slug, groups: actual.groups }).toEqual({ slug: expected.slug, groups: expected.groups as ModeConfig['groups'] });
      }
      expect(actual.hidden ?? false).toBe(expected.hidden);
      expect(actual.allowedMcpServers ?? null).toEqual(expected.allowedMcpServers);
      expect(actual.tools ?? null).toEqual(expected.tools);
      expect(actual.disallowedTools ?? null).toEqual(expected.disallowedTools);
      expect(actual.maxTurns ?? null).toBe(expected.maxTurns);
      expect(actual.model ?? null).toBe(expected.model);
    }
  });

  it('preserves imported mode text and the maintained Merge Resolver snapshot', () => {
    for (const expected of EXPECTED) {
      const actual = mode(expected.slug);
      // UI Designer's instructions are maintained since ART-06 (#239): its fixed default look was replaced
      // by the shared look rules (artifacts/design-guide.ts), checked in ui-designer-look.test.ts.
      const maintainedRole = expected.slug === 'ui-designer';
      expect({
        slug: actual.slug,
        roleDefinition: maintainedRole || SESSION_FOLDER_MODES.has(expected.slug) ? expected.sha256.roleDefinition : sha(codingAgentText(actual.roleDefinition)),
        whenToUse: sha(codingAgentText(actual.whenToUse)),
        description: sha(codingAgentText(actual.description)),
      }).toEqual({
        slug: expected.slug,
        roleDefinition: expected.sha256.roleDefinition,
        whenToUse: expected.sha256.whenToUse,
        description: expected.sha256.description,
      });
      // Merge Resolver has maintained instructions with dedicated behavior tests.
      // Keep an explicit snapshot here rather than silently skipping its text.
      if (expected.slug === 'merge-resolver') {
        expect(sha(codingAgentText(actual.customInstructions))).toBe('185e25252fbd535c980b9db68af1d3cbbd07413db9b35a52ebac44a2c8ced38f');
      } else if (expected.slug !== 'pr-fixer') {
        // PR Fixer's maintained instructions have dedicated regression assertions.
        expect(sha(codingAgentText(actual.customInstructions))).toBe(expected.sha256.customInstructions);
      }
    }
  });

  it('changes only the host the text names: no "VS Code" left in UI Designer\'s or Code Architect\'s own instructions', () => {
    const ui = mode('ui-designer');
    expect(ui.roleDefinition).toContain('In Nexgile\n  Code the app puts a Preview button under the conversation');
    expect(ui.roleDefinition).not.toContain('VS Code');
    expect(mode('code-architect').customInstructions).toContain('fail to render in Nexgile Code');
  });

  it('validates every specialist mode against the schema', () => {
    for (const m of SPECIALIST_MODES) expect(modeConfigSchema.safeParse(m).success).toBe(true);
  });
});

describe('specialist mode file restrictions (MSH-03)', () => {
  const ws = '/work/app';
  const write = (slug: string, path: string) => evaluateModeToolUse(mode(slug), 'Write', { file_path: path }, { workingDirectory: ws });

  it('lets UI Designer write only ui-preview/<name>.html in the session\'s own folder (ART-04)', () => {
    const sessionFolder = '/data/workspaces/ws1/sessions/260119-quick-fox';
    const ctx = { workingDirectory: ws, sessionFolderPath: sessionFolder };
    const ui = (input: Record<string, unknown>, context: Parameters<typeof evaluateModeToolUse>[3] = ctx) =>
      evaluateModeToolUse(mode('ui-designer'), 'Write', input, context);
    expect(ui({ file_path: join(sessionFolder, 'ui-preview', 'login-screen.html') }).type).toBe('allow');
    expect(ui({ path: `${sessionFolder}/ui-preview/login-screen-a.html` }).type).toBe('allow');
    for (const path of [
      // The person's folder, the old place included
      join(ws, 'agent_generated', 'ui-preview', 'login-screen.html'),
      'agent_generated/ui-preview/login-screen.html',
      // A relative path is written in the person's folder, even one that looks like the new place
      'ui-preview/login-screen.html',
      join(ws, 'src', 'App.tsx'),
      join(ws, 'index.html'),
      // The session's folder, but not a preview
      join(sessionFolder, 'ui-preview', 'nested', 'x.html'),
      join(sessionFolder, 'ui-preview', 'notes.md'),
      join(sessionFolder, 'plans', 'x.html'),
      join(sessionFolder, 'session.jsonl'),
      // Another session's folder
      '/data/workspaces/ws1/sessions/other/ui-preview/x.html',
      join(sessionFolder, '..', 'other', 'ui-preview', 'x.html'),
    ]) {
      const refused = ui({ file_path: path });
      expect(refused.type).toBe('block');
      // The refusal names the new place
      expect(refused.type === 'block' && refused.reason).toContain(`only in this session's own folder, ${sessionFolder}/`);
      expect(refused.type === 'block' && refused.reason).toContain("UI preview HTML files in this session's folder, ui-preview/<name>.html");
    }
    // Without a session folder nothing can be written
    expect(ui({ file_path: join(sessionFolder, 'ui-preview', 'a.html') }, { workingDirectory: ws }).type).toBe('block');
  });

  it('compares UI Designer\'s paths with Windows separators (ART-04)', () => {
    const sessionFolder = 'C:\\Users\\Ana\\.nexgile\\workspaces\\ws1\\sessions\\260119-quick-fox';
    const ctx = { workingDirectory: 'C:\\work\\app', sessionFolderPath: sessionFolder };
    const ui = (file_path: string) => evaluateModeToolUse(mode('ui-designer'), 'Write', { file_path }, ctx);
    expect(ui(`${sessionFolder}\\ui-preview\\login-screen.html`).type).toBe('allow');
    // Forward slashes (as the <session_folder> block gives the path) and another drive-letter case
    expect(ui('C:/Users/Ana/.nexgile/workspaces/ws1/sessions/260119-quick-fox/ui-preview/login-screen.html').type).toBe('allow');
    expect(ui('c:\\users\\ana\\.nexgile\\workspaces\\ws1\\sessions\\260119-quick-fox\\ui-preview\\a.html').type).toBe('allow');
    for (const path of [
      'C:\\work\\app\\agent_generated\\ui-preview\\login-screen.html',
      'agent_generated\\ui-preview\\login-screen.html',
      'ui-preview\\login-screen.html',
      `${sessionFolder}\\ui-preview\\nested\\x.html`,
      `${sessionFolder}\\..\\other\\ui-preview\\x.html`,
      'D:\\Users\\Ana\\.nexgile\\workspaces\\ws1\\sessions\\260119-quick-fox\\ui-preview\\a.html',
    ]) {
      const refused = ui(path);
      expect(refused.type).toBe('block');
      expect(refused.type === 'block' && refused.reason).toContain("only in this session's own folder, C:/Users/Ana/.nexgile/workspaces/ws1/sessions/260119-quick-fox/");
    }
  });

  it('tells UI Designer where its previews go, and Save to folder (ART-04)', () => {
    const ui = mode('ui-designer');
    expect(ui.groups).toContainEqual(['edit', { fileRegex: '^ui-preview/[^/]+\\.html$', folder: 'session', description: "UI preview HTML files in this session's folder, ui-preview/<name>.html" }]);
    expect(ui.roleDefinition).toContain("ui-preview/<name>.html in this session's own folder");
    expect(ui.roleDefinition).toContain('<session folder>/ui-preview/<name>.html');
    expect(ui.roleDefinition).toContain('**Save to\n  folder**');
    expect(ui.roleDefinition).not.toContain('Current Workspace Directory');
    expect(ui.roleDefinition).not.toMatch(/Path exactly `agent_generated/);
    // The mode section says the edits are limited to the session's folder
    expect(getModePromptSection(ui)).toContain("File edits are limited to this session's own folder (given each turn in <session_folder>)");
    expect(modeConfigSchema.safeParse(ui).success).toBe(true);
    // A mode file cannot name another place
    expect(modeConfigSchema.safeParse({ ...ui, groups: ['read', ['edit', { fileRegex: 'x', folder: 'home' }]] }).success).toBe(false);
    // No commands, the browser through the playwright source and the built-in browser only
    expect(isToolOfferedInMode(mode('ui-designer'), 'Bash')).toBe(false);
    expect(isToolOfferedInMode(mode('ui-designer'), 'mcp__session__browser_tool')).toBe(true);
    expect(isToolOfferedInMode(mode('ui-designer'), 'mcp__github__create_issue')).toBe(false);
  });

  it('keeps Docs Extractor to its extraction folder and the issue modes to .nexgile-gh-*.md files', () => {
    expect(write('docs-extractor', join(ws, 'agent_generated', 'docs-extraction', 'auth.yaml')).type).toBe('allow');
    expect(write('docs-extractor', join(ws, 'docs', 'auth.md')).type).toBe('block');
    for (const slug of ['issue-writer', 'issue-investigator']) {
      expect(write(slug, join(ws, '.nexgile-gh-body.md')).type).toBe('allow');
      expect(write(slug, join(ws, 'src', 'a.ts')).type).toBe('block');
    }
    expect(write('db-architect', join(ws, 'agent_generated', 'erd.md')).type).toBe('allow');
    expect(write('code-architect', join(ws, 'src', 'a.ts')).type).toBe('block');
  });

  it('gives Code Reviewer no edits and Refactor full edits and commands', () => {
    expect(write('code-reviewer', join(ws, 'src', 'a.ts')).type).toBe('block');
    expect(isToolOfferedInMode(mode('code-reviewer'), 'Bash')).toBe(true);
    expect(write('refactor', join(ws, 'src', 'a.ts')).type).toBe('allow');
  });
});

describe('Translate mode (MSH-03)', () => {
  const expected = fixture.modes.find(m => m.slug === 'translate')!;

  it('has translate-mode.ts\'s instructions and role, verbatim', () => {
    const translate = mode('translate');
    expect(translate).toBe(TRANSLATE_MODE);
    expect(translate.roleDefinition).toBe(TRANSLATE_ROLE_DEFINITION);
    expect(translate.customInstructions).toBe(TRANSLATE_INSTRUCTIONS);
    expect(sha(TRANSLATE_ROLE_DEFINITION)).toBe(expected.sha256.roleDefinition);
    expect(sha(TRANSLATE_INSTRUCTIONS)).toBe(expected.sha256.customInstructions);
    expect(TRANSLATE_INSTRUCTIONS.startsWith('STRUCTURE\n1. Write one target file per source file')).toBe(true);
    expect(translate.groups).toEqual(['read', 'edit', 'command']);
  });

  it('puts the instructions in the session\'s mode section', () => {
    const section = getModePromptSection(mode('translate'));
    expect(section).toContain('<mode slug="translate" name="Translate">');
    expect(section).toContain(TRANSLATE_INSTRUCTIONS.split('\n')[1]!);
  });
});
