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
 * ART-26 (#259): UI Designer makes html artifacts, not preview files, so it has no edit group and its
 * role text, when-to-use, description and design-system rules differ from the fixture on purpose. Its
 * own tests below and ui-designer-look.test.ts check them.
 */
const ARTIFACT_DESIGN_MODES = new Set(['ui-designer']);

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
    expect(DEFAULT_MODES.slice(35).map(m => m.slug)).toEqual(['bugfix', 'quick-spec', 'data-questions', 'try-out']);
  });

  it('snapshot: each specialist mode\'s groups, file restrictions and options equal the Coding Agent\'s', () => {
    for (const expected of EXPECTED) {
      const actual = mode(expected.slug);
      if (!ARTIFACT_DESIGN_MODES.has(expected.slug)) {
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
      const maintained = ARTIFACT_DESIGN_MODES.has(expected.slug);
      expect({
        slug: actual.slug,
        roleDefinition: maintained ? expected.sha256.roleDefinition : sha(codingAgentText(actual.roleDefinition)),
        whenToUse: maintained ? expected.sha256.whenToUse : sha(codingAgentText(actual.whenToUse)),
        description: maintained ? expected.sha256.description : sha(codingAgentText(actual.description)),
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
      } else if (expected.slug !== 'pr-fixer' && !maintained) {
        // PR Fixer's maintained instructions have dedicated regression assertions.
        expect(sha(codingAgentText(actual.customInstructions))).toBe(expected.sha256.customInstructions);
      }
    }
  });

  it('changes only the host the text names: no "VS Code" left in UI Designer\'s or Code Architect\'s own instructions', () => {
    const ui = mode('ui-designer');
    expect(ui.roleDefinition).toContain('In Nexgile\n  Code the app puts a card under your message for each artifact you make or update');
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

  it('lets UI Designer write no file at all: its design is an html artifact (ART-26)', () => {
    const sessionFolder = '/data/workspaces/ws1/sessions/260119-quick-fox';
    const ctx = { workingDirectory: ws, sessionFolderPath: sessionFolder };
    for (const path of [
      // The session's folder, where ART-04 put previews
      join(sessionFolder, 'ui-preview', 'login-screen.html'),
      `${sessionFolder}/ui-preview/login-screen-a.html`,
      // The person's folder, the old place included
      join(ws, 'agent_generated', 'ui-preview', 'login-screen.html'),
      'ui-preview/login-screen.html',
      join(ws, 'src', 'App.tsx'),
      join(ws, 'index.html'),
    ]) {
      for (const tool of ['Write', 'Edit', 'MultiEdit']) {
        expect(evaluateModeToolUse(mode('ui-designer'), tool, { file_path: path, content: '<p></p>', old_string: 'a', new_string: 'b' }, ctx).type).toBe('block');
      }
    }
    // The artifact tools stay: they write in the app's own store, never a file
    for (const tool of ['create_artifact', 'update_artifact', 'read_artifact', 'export_artifact']) {
      expect(isToolOfferedInMode(mode('ui-designer'), `mcp__session__${tool}`)).toBe(true);
    }
  });

  it('tells UI Designer to make and update an html artifact, and where Save to folder is (ART-26)', () => {
    const ui = mode('ui-designer');
    expect(ui.groups).toEqual(['read', 'mcp']);
    expect(ui.roleDefinition).toContain('ONE self-contained HTML page artifact with `create_artifact` (PAGE ARTIFACT)');
    expect(ui.roleDefinition).toContain('type "html", a name of 2 to 4 words');
    expect(ui.roleDefinition).toContain('update the same page artifact with `update_artifact`');
    expect(ui.roleDefinition).toContain('read its latest version back with `read_artifact`');
    expect(ui.roleDefinition).toContain('RENDER CHECK');
    expect(ui.roleDefinition).toContain('"Page contract check of version N: …"');
    expect(ui.roleDefinition).toContain('in ONE update of the same artifact');
    expect(ui.roleDefinition).toContain('**Save to folder…**, then **HTML page, works offline**');
    expect(ui.roleDefinition).toContain('give\n  no path, no file:/// address and no steps to open it');
    expect(ui.whenToUse).toContain('HTML page artifact');
    // The preview-file instructions are gone
    for (const gone of ['ui-preview/', '<session folder>', '<session_folder>', 'Preview button', 'file:///<full path>', 'write_to_file', 'Content-Security-Policy" content=']) {
      expect(ui.roleDefinition, gone).not.toContain(gone);
    }
    expect(ui.customInstructions).not.toContain('preview file');
    expect(ui.roleDefinition).not.toContain('Current Workspace Directory');
    // NAM-05: the person's folder, never "project" for it
    expect(ui.roleDefinition).not.toMatch(/\bproject folder\b/i);
    const section = getModePromptSection(ui);
    expect(section).toContain('Tools in this mode: read files, no file edits, no commands');
    expect(section).not.toContain('<session_folder>');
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
