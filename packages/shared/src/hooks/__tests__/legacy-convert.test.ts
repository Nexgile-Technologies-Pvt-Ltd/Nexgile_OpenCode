/**
 * MSH-20: OpenCode's older hook shape ↔ hooks.json entries, and editing
 * hooks.json as text so the user's comments stay.
 */
import { describe, expect, it } from 'bun:test';
import { parseHooksJsonHook, parseHooksJsonText } from '../hooks-file.ts';
import {
  appendHooksJsonEntries,
  newHooksJsonText,
  readHooksJsonEntries,
  removeHooksJsonEntry,
  replaceHooksJsonEntry,
  scanHooksJson,
} from '../jsonc-edit.ts';
import {
  argvToShellCommand,
  HOOK_CATEGORY_TOOL_LISTS,
  hookDefinitionToEntry,
  hooksJsonToHookDefinition,
  regexToToolEntries,
  shellCommandToArgv,
  toolMatcherToTools,
  toolsToMatcher,
} from '../legacy-convert.ts';
import { matchesHookToolEntry } from '../engine.ts';
import { HookSession } from '../session.ts';
import type { LoadedHooksJsonHook } from '../hooks-file.ts';

describe('commands', () => {
  it('splits plain words, and runs shell syntax as written through sh -c', () => {
    expect(shellCommandToArgv('bun test --bail "a b"', 'linux')).toEqual({ command: 'bun', args: ['test', '--bail', 'a b'], viaShell: false, unsetEnv: [] });
    expect(shellCommandToArgv('pnpm lint || exit 2', 'linux')).toEqual({ command: 'sh', args: ['-c', 'pnpm lint || exit 2'], viaShell: true, unsetEnv: [] });
    expect(shellCommandToArgv('pnpm lint || exit 2', 'win32')).toEqual({ command: 'cmd.exe', args: ['/d', '/s', '/c', 'pnpm lint || exit 2'], viaShell: true, unsetEnv: [] });
  });

  it('hands the event\'s file to the shell as $1, renames variables hooks.json sets under another name, and names the rest', () => {
    expect(shellCommandToArgv('prettier --write "$NEXGILE_FILE_PATH"', 'linux').args).toEqual(['-c', 'prettier --write "$1"', 'sh', '{{filePath}}']);
    expect(shellCommandToArgv('cd $NEXGILE_PROJECT_ROOT && make', 'linux').args).toEqual(['-c', 'cd $NEXGILE_WORKSPACE_ROOT && make']);
    expect(shellCommandToArgv('echo $NEXGILE_TOOL_NAME', 'linux').unsetEnv).toEqual(['NEXGILE_TOOL_NAME']);
  });

  it('turns command and args back into the line the form edits', () => {
    for (const line of ['bun test --bail', 'pnpm lint || exit 2', 'prettier --write "$NEXGILE_FILE_PATH"', 'echo "two words"']) {
      const argv = shellCommandToArgv(line, 'linux');
      expect(shellCommandToArgv(argvToShellCommand(argv.command, argv.args), 'linux')).toEqual(argv);
    }
    expect(argvToShellCommand('cmd.exe', ['/d', '/s', '/c', 'dir & echo x'])).toBe('dir & echo x');
  });
});

describe('tool matchers', () => {
  it('writes categories and @mcp as explicit tool lists, and reads them back as categories', () => {
    expect(toolMatcherToTools(['shell', '@mcp.github'], 'migrate').tools).toEqual([...HOOK_CATEGORY_TOOL_LISTS.shell, 'mcp:github/*']);
    expect(toolsToMatcher([...HOOK_CATEGORY_TOOL_LISTS.shell, 'mcp:github/*'])).toEqual(['shell', '@mcp.github']);
    expect(toolsToMatcher(['mcp:*/*', 'Read'])).toEqual(['@mcp', 'Read']);
  });

  it('keeps a regular expression that is only names and .*, matching what it matched', () => {
    expect(regexToToolEntries('^Bash$')).toEqual(['Bash']);
    expect(regexToToolEntries('mcp__github__.*')).toEqual(['*mcp__github__*']);
    expect(regexToToolEntries('^(Read|Grep)+$')).toBeNull();
    const entries = regexToToolEntries('Write|Edit')!;
    for (const tool of ['Write', 'Edit', 'MultiEdit', 'write', 'edit']) expect(entries.some(e => matchesHookToolEntry(e, tool))).toBe(true);
    expect(entries.some(e => matchesHookToolEntry(e, 'Read'))).toBe(false);
    // The form reads a name as a name, migration as a regex
    expect(toolMatcherToTools('Bash', 'form').tools).toEqual(['Bash']);
    expect(toolMatcherToTools('Bash', 'migrate').tools).toContain('*Bash*');
  });
});

describe('hook ↔ entry', () => {
  it('converts both ways for every shape the form edits', () => {
    const hooks = [
      { version: 1, name: 'Lint', enabled: true, trigger: 'fileSave', matcher: 'src/**/*.ts', action: { type: 'shell', command: 'eslint "$NEXGILE_FILE_PATH"' }, timeout: 30 },
      { version: 1, name: 'Guard', enabled: false, trigger: 'preToolUse', matcher: ['shell', '@mcp'], action: { type: 'shell', command: 'bash guard.sh', cwd: 'tools' }, timeout: 5 },
      { version: 1, name: 'Ask', enabled: true, trigger: 'agentStop', action: { type: 'agent', prompt: 'Deploy to {{confirm.value}}' }, timeout: 60, confirm: { message: 'Where?', options: [{ label: 'Staging', value: 'staging' }] } },
      { version: 1, name: 'Spec', enabled: true, trigger: 'preTaskExecution', matcher: 'checkout*', action: { type: 'agent', prompt: 'Read the design.' }, timeout: 60 },
    ] as const;
    for (const hook of hooks) {
      const { entry } = hookDefinitionToEntry('h', hook as never, { scope: 'project', mode: 'form', platform: 'linux' });
      const parsed = parseHooksJsonHook(entry, 'project');
      expect(parsed.ok).toBe(true);
      if (parsed.ok) expect(hooksJsonToHookDefinition(parsed.hook)).toEqual(hook as never);
    }
  });

  it('clamps a timeout over the scope\'s limit and says so', () => {
    const hook = { version: 1, name: 'Slow', enabled: true, trigger: 'manual', action: { type: 'shell', command: 'make' }, timeout: 300 } as const;
    expect(hookDefinitionToEntry('slow', hook as never, { scope: 'project', mode: 'migrate' })).toMatchObject({ entry: { timeoutMs: 120000 }, changes: expect.arrayContaining([expect.objectContaining({ code: 'timeoutClamped' })]) });
    expect(hookDefinitionToEntry('slow', hook as never, { scope: 'global', mode: 'migrate' }).entry.timeoutMs).toBe(300000);
  });

  it('does not show a hook the form has no shape for', () => {
    const parsed = parseHooksJsonHook({ id: 'p', event: 'Stop', type: 'prompt', prompt: 'Done?' }, 'project');
    expect(parsed.ok && hooksJsonToHookDefinition(parsed.hook)).toBeNull();
    const ended = parseHooksJsonHook({ id: 'e', event: 'SessionEnd', command: 'true' }, 'project');
    expect(ended.ok && hooksJsonToHookDefinition(ended.hook)).toBeNull();
  });
});

describe('saving a hook whose file waits for more than the form shows', () => {
  const existing = { id: 'no-proto', event: 'PreToolUse', matcher: { paths: ['**/*.proto'], excludeTools: ['Read'], modes: ['auto'] }, type: 'command', command: 'false' };
  const save = (trigger: string, matcher?: string) => hookDefinitionToEntry('no-proto', { name: 'Protos are frozen', trigger, ...(matcher ? { matcher } : {}), action: { type: 'shell', command: 'false' } } as never, { scope: 'project', mode: 'form', platform: 'linux', existing }).entry.matcher;

  it('keeps the paths of a tool hook, which would otherwise block every tool', () => {
    expect(save('preToolUse')).toEqual(existing.matcher);
    expect(save('preToolUse', 'Edit')).toEqual({ ...existing.matcher, tools: ['Edit'] });
  });

  it('writes its own field anew, and starts again for another event', () => {
    expect(save('fileSave', 'src/**')).toEqual({ paths: ['src/**'], excludeTools: ['Read'], modes: ['auto'] });
    expect(save('fileSave')).toEqual({ excludeTools: ['Read'], modes: ['auto'] });
    expect(save('agentStop')).toEqual({ excludeTools: ['Read'], modes: ['auto'] });
  });
});

describe('editing hooks.json as text', () => {
  const text = '{\n  // Team hooks\n  "version": 1,\n  "hooks": [\n    { "id": "a", "event": "Stop", "command": "true" }, // first\n    /* second */ { "id": "b", "event": "Stop", "command": "true" },\n  ],\n}\n';

  it('finds each element, and reads them without the comments', () => {
    expect(scanHooksJson(text).hooks!.elements).toHaveLength(2);
    expect(readHooksJsonEntries(text).map(e => e.id)).toEqual(['a', 'b']);
  });

  it('appends, replaces and removes one hook, keeping comments and the others', () => {
    const appended = appendHooksJsonEntries(text, [{ id: 'c', event: 'Stop', command: 'true' }]);
    expect(appended).toContain('// Team hooks');
    expect(appended).toContain('// first');
    expect(readHooksJsonEntries(appended).map(e => e.id)).toEqual(['a', 'b', 'c']);
    parseHooksJsonText(appended);

    const replaced = replaceHooksJsonEntry(appended, 'b', { id: 'b', event: 'Stop', command: 'false' })!;
    expect(readHooksJsonEntries(replaced).find(e => e.id === 'b')!.command).toBe('false');
    expect(replaced).toContain('/* second */');
    expect(replaceHooksJsonEntry(appended, 'zz', { id: 'zz' })).toBeNull();

    let removed = removeHooksJsonEntry(replaced, 'a')!;
    removed = removeHooksJsonEntry(removed, 'c')!;
    expect(readHooksJsonEntries(removed).map(e => e.id)).toEqual(['b']);
    parseHooksJsonText(removed);
    removed = removeHooksJsonEntry(removed, 'b')!;
    expect(readHooksJsonEntries(removed)).toEqual([]);
    expect(removed).toContain('// Team hooks');
    parseHooksJsonText(removed);
  });

  it('adds a hooks list to a file without one, and writes a new file', () => {
    expect(readHooksJsonEntries(appendHooksJsonEntries('{ "version": 1 }', [{ id: 'x' }])).map(e => e.id)).toEqual(['x']);
    expect(readHooksJsonEntries(appendHooksJsonEntries('{}', [{ id: 'x' }])).map(e => e.id)).toEqual(['x']);
    expect(readHooksJsonEntries(appendHooksJsonEntries('{ "hooks": [] }', [{ id: 'x' }, { id: 'y' }])).map(e => e.id)).toEqual(['x', 'y']);
    expect(JSON.parse(newHooksJsonText([]))).toEqual({ version: 1, hooks: [] });
    expect(() => scanHooksJson('[1]')).toThrow();
    expect(() => scanHooksJson('{ "a": "x')).toThrow();
  });
});

describe('the OpenCode extensions in the engine', () => {
  const loaded = (raw: Record<string, unknown>): LoadedHooksJsonHook => {
    const parsed = parseHooksJsonHook(raw, 'project');
    if (!parsed.ok) throw new Error(parsed.errors.join('; '));
    return { scope: 'project', filePath: '/repo/.nexgile/hooks.json', hook: parsed.hook, origin: { format: 'nexgile' } };
  };
  const save = { tool: { name: 'Edit' }, filePath: '/repo/src/a.ts', fields: { file: { path: 'src/a.ts', change: 'save' } } };

  it('starts a new chat for a newChat agent hook, and leaves in-conversation agent and Stop questions to OpenCode\'s runtime', async () => {
    const chats: Array<{ prompt: string; filePath?: string }> = [];
    const ran: string[] = [];
    const session = new HookSession({
      sessionId: 's', projectRoot: '/repo', onRun: () => {},
      loadSnapshot: () => ({
        hooks: [
          loaded({ id: 'review', event: 'PostFileSave', type: 'agent', prompt: 'Review {{filePath}}', newChat: true }),
          loaded({ id: 'note', event: 'PreToolUse', type: 'agent', prompt: 'Mind the branch.' }),
          loaded({ id: 'ask', event: 'Stop', command: 'true', confirm: true }),
        ],
        issues: [], takenAt: 0,
      }),
      isProjectTrusted: () => true,
      isHookApproved: () => true,
      runCommand: async spec => { ran.push(spec.env.NEXGILE_HOOK_ID!); return { exitCode: 0, stdout: '', stderr: '', timedOut: false, aborted: false, durationMs: 1 }; },
      startChat: async request => { chats.push({ prompt: request.prompt, ...(request.filePath ? { filePath: request.filePath } : {}) }); return { sessionId: 'chat-1' }; },
    });
    const outcome = await session.emit('PostFileSave', save);
    expect(chats).toHaveLength(1);
    expect(chats[0]!.filePath).toBe('src/a.ts');
    expect(chats[0]!.prompt).toContain('Review src/a.ts');
    expect(chats[0]!.prompt).toContain('<file_hook event="PostFileSave" path="src/a.ts">');
    // The new chat's prompt is not added to this conversation
    expect(outcome.agentContext).toEqual([]);
    expect(outcome.runs.map(r => [r.hookId, r.status, r.sessionId])).toEqual([['review', 'ok', 'chat-1']]);

    expect((await session.emit('PreToolUse', { tool: { name: 'Bash', input: {} }, fields: { tool: { name: 'Bash' } } })).runs).toEqual([]);
    expect((await session.emit('Stop', { fields: { completion: { result: 'done', stopHookActive: false } } })).runs).toEqual([]);
    expect(ran).toEqual([]);
    session.dispose();
  });

  it('skips a newChat hook where no chat can be started', async () => {
    const session = new HookSession({
      sessionId: 's', projectRoot: '/repo', onRun: () => {},
      loadSnapshot: () => ({ hooks: [loaded({ id: 'review', event: 'PostFileSave', type: 'agent', prompt: 'Review', newChat: true })], issues: [], takenAt: 0 }),
      isProjectTrusted: () => true,
      isHookApproved: () => true,
    });
    const outcome = await session.emit('PostFileSave', save);
    expect(outcome.agentContext).toEqual([]);
    expect(outcome.runs.every(r => r.status !== 'ok')).toBe(true);
    session.dispose();
  });
});

describe('hook vocabulary (NAM-03)', () => {
  it('maps every form trigger to a hooks.json event name, the same map the migration uses', async () => {
    const { HOOK_EVENT_NAMES, OPENCODE_HOOK_EVENT_EXTENSIONS } = await import('../events.ts');
    const { HOOK_TRIGGERS, HOOK_TRIGGER_EVENT_NAMES } = await import('../types.ts');
    const { HOOK_TRIGGER_EVENTS } = await import('../legacy-convert.ts');
    expect(HOOK_TRIGGER_EVENTS).toEqual(HOOK_TRIGGER_EVENT_NAMES as typeof HOOK_TRIGGER_EVENTS);
    for (const trigger of HOOK_TRIGGERS) {
      const event = HOOK_TRIGGER_EVENT_NAMES[trigger];
      // A reference event, or one of OpenCode's documented extensions under its own name
      expect([...HOOK_EVENT_NAMES, ...OPENCODE_HOOK_EVENT_EXTENSIONS] as string[]).toContain(event);
    }
  });
});
