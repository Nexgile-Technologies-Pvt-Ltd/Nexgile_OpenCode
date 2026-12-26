/**
 * Starter hook gallery (E7-6, KR-93): ready-made hooks the Hooks panel can add
 * as hook files, including the examples Kiro documents (security scan, i18n
 * sync, test coverage, Figma check).
 *
 * Each starter is a hook-file definition plus display fields. Shell commands
 * that read a NEXGILE_* variable have a Windows spelling (cmd.exe expands
 * `%VAR%`, not `$VAR`); `starterHookDefinition` picks the one for the platform.
 *
 * Pure data and helpers: safe to import in the renderer.
 */

import type { HookDefinitionInput } from './types.ts';

export type StarterHookCategory = 'security' | 'quality' | 'docs' | 'design';

export const STARTER_HOOK_CATEGORIES: readonly StarterHookCategory[] = ['security', 'quality', 'docs', 'design'];

export interface StarterHook {
  /** Hook file id (`<id>.json`) when added. */
  id: string;
  category: StarterHookCategory;
  /** What it needs besides the app, when anything (shown on the card). */
  requires?: string;
  /** The hook file. */
  hook: HookDefinitionInput;
  /** cmd.exe spelling of a shell action's command (Windows). */
  windowsCommand?: string;
}

const SOURCE_FILES = '**/*.{ts,tsx,js,jsx,mjs,cjs,vue,svelte,py,go,rs,c,h,cc,hh,cpp,hpp,cxx,hxx,m,mm,java,kt,kts,scala,groovy,cs,vb,fs,rb,php,swift,dart,erl,hrl,ex,exs,lua,pl,pm,sh,bash,ps1,sql}';

export const STARTER_HOOKS: readonly StarterHook[] = [
  {
    id: 'security-scan',
    category: 'security',
    hook: {
      name: 'Security scan',
      description: 'Checks each file the agent saves for leaked secrets and insecure code before it is committed.',
      trigger: 'fileSave',
      matcher: [SOURCE_FILES, '**/*.{json,yaml,yml,toml,ini,env,properties,tf,conf,cfg,xml,pem,key}', '**/.env*'],
      action: {
        type: 'agent',
        prompt: [
          'Review the saved file for security problems before it is committed:',
          '1. API keys, access tokens, passwords, private keys or certificates written into the file.',
          '2. Database connection strings or URLs with credentials, and hard-coded internal hostnames or IP addresses.',
          '3. Code that builds SQL, shell commands or HTML from unchecked input, or turns off TLS verification.',
          'For each problem, name the line, explain the risk and change it to a safe alternative (an environment variable, a secret store, a parameterised query). If the file is clean, say so in one line and change nothing.',
        ].join('\n'),
      },
    },
  },
  {
    id: 'i18n-sync',
    category: 'docs',
    hook: {
      name: 'Translation sync',
      description: 'When the agent changes the primary language strings, updates every other locale file to match.',
      trigger: 'fileSave',
      matcher: ['**/locales/en/**', '**/locales/en.json', '**/i18n/en/**', '**/i18n/en.json', '**/lang/en.json', '**/messages/en.json'],
      action: {
        type: 'agent',
        prompt: [
          'The primary language (English) strings were saved. Keep the other locales in step:',
          '1. Find the keys that were added, changed or removed in the saved file.',
          '2. In every other locale file next to it, add translations for new keys, remove deleted keys, and update translations whose English text changed.',
          '3. Keep the same key structure and order, and keep placeholders ({{name}}, %s, {0}) and markup exactly as they are.',
          'Do not change the English file.',
        ].join('\n'),
      },
    },
  },
  {
    id: 'test-coverage',
    category: 'quality',
    hook: {
      name: 'Test coverage',
      description: 'When the agent saves a source file, adds or updates tests for the code that changed.',
      trigger: 'fileSave',
      matcher: [SOURCE_FILES],
      action: {
        type: 'agent',
        prompt: [
          'A source file was saved. Keep its tests up to date:',
          '1. If the saved file is itself a test, or only formatting changed, do nothing.',
          '2. Find the tests for this file and the functions or branches that changed and are not covered.',
          '3. Add or update tests in the style and framework the project already uses.',
          '4. Run those tests and fix failures in the tests (not the code under test, unless it is clearly wrong).',
        ].join('\n'),
      },
    },
  },
  {
    id: 'figma-check',
    category: 'design',
    requires: 'A Figma MCP server turned on in the session.',
    hook: {
      name: 'Figma design check',
      description: 'When the agent saves a UI file, compares it with the matching Figma design.',
      trigger: 'fileSave',
      matcher: ['**/*.{css,scss,less,html,tsx,jsx,vue,svelte}'],
      action: {
        type: 'agent',
        prompt: [
          'A UI file was saved. Use the Figma source to find the design for this component or page, then compare:',
          'layout and spacing, colours, typography, component states (hover, focus, disabled) and responsive behaviour.',
          'List each mismatch with the design value and the code value, then fix the code. If no Figma source is available or no matching design exists, say so and change nothing.',
        ].join('\n'),
      },
    },
  },
  {
    id: 'lint-on-save',
    category: 'quality',
    requires: 'ESLint installed in the project.',
    hook: {
      name: 'Lint on save',
      description: 'Runs ESLint with --fix on each JavaScript or TypeScript file the agent saves.',
      trigger: 'fileSave',
      matcher: ['**/*.{ts,tsx,js,jsx,mjs,cjs}'],
      action: { type: 'shell', command: 'npx --no-install eslint --fix "$NEXGILE_FILE_PATH"' },
      timeout: 120,
    },
    windowsCommand: 'npx --no-install eslint --fix "%NEXGILE_FILE_PATH%"',
  },
  {
    id: 'tests-on-stop',
    category: 'quality',
    requires: 'A "test" script in package.json (edit the command for other tools).',
    hook: {
      name: 'Run tests when the agent stops',
      description: 'Asks whether to run the test suite after the agent finishes; failures go back to the agent to fix.',
      trigger: 'agentStop',
      action: { type: 'shell', command: 'npm test' },
      timeout: 600,
      confirm: { message: 'Run the test suite?', options: [{ label: 'Run tests', value: 'run' }] },
    },
  },
  {
    id: 'docs-update',
    category: 'docs',
    hook: {
      name: 'Docs update',
      description: 'When the agent saves a source file, updates the README and docs if a documented behaviour changed.',
      trigger: 'fileSave',
      matcher: [SOURCE_FILES],
      action: {
        type: 'agent',
        prompt: [
          'A source file was saved. Check whether the change affects anything the documentation describes:',
          'a public API, a command or flag, a configuration option, an environment variable or user-visible behaviour.',
          'If it does, update README.md and the files under docs/ to match, keeping their style. If it does not, change nothing.',
        ].join('\n'),
      },
    },
  },
  {
    id: 'review-before-done',
    category: 'quality',
    hook: {
      name: 'Review before finishing',
      description: 'Asks whether the agent should review its own changes when it finishes a turn.',
      trigger: 'agentStop',
      action: {
        type: 'agent',
        prompt: 'Review the changes you made in this session for {{confirm.value}}: bugs, missing error handling, leftover debug code and unclear names. Fix what you find and summarise it.',
      },
      confirm: {
        message: 'Review the changes before finishing?',
        options: [{ label: 'Quick review', value: 'obvious problems' }, { label: 'Thorough review', value: 'correctness, edge cases and security' }],
      },
    },
  },
];

/** The hook file a starter adds on `platform` (`process.platform` / `electronAPI.platform`). */
export function starterHookDefinition(starter: StarterHook, platform: string): HookDefinitionInput {
  const hook: HookDefinitionInput = { ...starter.hook, enabled: starter.hook.enabled ?? true };
  if (platform === 'win32' && starter.windowsCommand && hook.action.type === 'shell') {
    hook.action = { ...hook.action, command: starter.windowsCommand };
  }
  return hook;
}

export function getStarterHook(id: string): StarterHook | undefined {
  return STARTER_HOOKS.find(starter => starter.id === id);
}
