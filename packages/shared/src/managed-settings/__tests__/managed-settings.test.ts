import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  filterAllowedModels,
  isMcpServerAllowed,
  isModelAllowed,
  modelNotAllowedMessage,
  macosPolicyPaths,
  parseManagedSettings,
  parseRegExport,
  readPolicySources,
  registryExportToValues,
  resolveManagedSettings,
  type PolicyReaderDeps,
} from '../index.ts';

function utf16Hex(text: string, multi = false): string {
  const buf = Buffer.from(multi ? `${text}\u0000\u0000` : `${text}\u0000`, 'utf16le');
  return Array.from(buf).map(b => b.toString(16).padStart(2, '0')).join(',');
}

/** A `.reg` export as `reg export` writes it (UTF-16 LE with BOM), with a wrapped hex(7) line. */
function regExportBuffer(text: string): Buffer {
  return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
}

function fakeDeps(over: Partial<PolicyReaderDeps> & { files?: Record<string, string | Buffer> }): PolicyReaderDeps {
  const files = over.files ?? {};
  return {
    platform: 'linux',
    env: {},
    username: () => 'alex',
    exists: path => path in files,
    readText: path => {
      const f = files[path];
      if (f === undefined) throw new Error('ENOENT');
      return typeof f === 'string' ? f : f.toString('utf-8');
    },
    readBuffer: path => {
      const f = files[path];
      if (f === undefined) throw new Error('ENOENT');
      return typeof f === 'string' ? Buffer.from(f) : f;
    },
    run: () => { throw new Error('not expected'); },
    makeTempDir: () => '/tmp/policy-test',
    removeDir: () => {},
    ...over,
  };
}

describe('parseManagedSettings', () => {
  it('reads every supported key, in any case', () => {
    const { settings, problems } = parseManagedSettings({
      DefaultPermissionMode: 'ask',
      allowed_models: ['claude-sonnet-*', 'deepseek-chat', 'deepseek-chat'],
      AllowedMcpServers: { 1: 'github', 2: 'url:https://mcp.acme.com/*' },
      TeamSteering: '---\ninclusion: always\n---\nUse tabs.',
      teamSteeringPaths: '/opt/acme/steering',
      UpdateChannel: 'Beta',
      SomethingElse: 1,
    }, 'test');
    // Only the key nobody knows is named
    expect(problems.map(p => p.key)).toEqual(['SomethingElse']);
    expect(settings).toEqual({
      defaultPermissionMode: 'ask',
      allowedModels: ['claude-sonnet-*', 'deepseek-chat'],
      allowedMcpServers: ['github', 'url:https://mcp.acme.com/*'],
      teamSteering: [{ name: 'team-1', content: '---\ninclusion: always\n---\nUse tabs.' }],
      teamSteeringPaths: ['/opt/acme/steering'],
      updateChannel: 'beta',
    });
  });

  it('maps canonical and legacy permission mode names', () => {
    expect(parseManagedSettings({ defaultPermissionMode: 'execute' }, 't').settings.defaultPermissionMode).toBe('allow-all');
    expect(parseManagedSettings({ defaultPermissionMode: 'explore' }, 't').settings.defaultPermissionMode).toBe('safe');
    expect(parseManagedSettings({ defaultPermissionMode: 'guarded' }, 't').settings.defaultPermissionMode).toBe('guarded');
  });

  it('reads who installs new versions as words or as a switch (JSON, plist boolean, REG_DWORD)', () => {
    const read = (value: unknown) => parseManagedSettings({ AppUpdates: value }, 't').settings.appUpdates;
    for (const off of ['off', 'Off ', false, 0, '0', 'false']) expect(read(off)).toBe('off');
    for (const on of ['automatic', 'Automatic', 'on', true, 1, '1', 'true']) expect(read(on)).toBe('automatic');
    // What says neither is named and leaves the app as it was
    for (const neither of ['never', 2, null, [], {}]) {
      const { settings, problems } = parseManagedSettings({ appUpdates: neither }, 't');
      expect(settings).toEqual({});
      expect(problems).toMatchObject([{ key: 'appUpdates', message: expect.stringContaining('use automatic or off') }]);
    }
  });

  it('reads whether the cloud may use folders of the computer, as words or as a switch (CLI-7)', () => {
    const read = (value: unknown) => parseManagedSettings({ AllowCloudFolders: value }, 't');
    for (const value of [false, 'false', 0]) expect(read(value)).toMatchObject({ settings: { allowCloudFolders: false }, problems: [] });
    for (const value of [true, 'TRUE', 1]) expect(read(value).settings.allowCloudFolders).toBe(true);
    // A value nobody understands is named, and allows nothing by itself: the person at the computer still decides
    expect(read('sometimes')).toMatchObject({ settings: {}, problems: [{ location: 't', key: 'AllowCloudFolders', message: '"sometimes" is neither true nor false.' }] });
  });

  it('every switch of the settings can be set with Group Policy, and its texts are there', () => {
    const folder = join(import.meta.dir, '../../../../agent-resources/resources/policy/windows');
    const [admx, adml] = [readFileSync(join(folder, 'NexgileCode.admx'), 'utf8'), readFileSync(join(folder, 'en-US/NexgileCode.adml'), 'utf8')];
    for (const name of ['AllowBypassPermissions', 'AllowCloudFolders']) {
      expect(admx).toContain(`valueName="${name}"`);
      for (const text of [name, `${name}_Explain`]) expect(adml).toContain(`<string id="${text}">`);
    }
  });

  it('reports bad values and keeps the good ones', () => {
    const { settings, problems } = parseManagedSettings({
      defaultPermissionMode: 'yolo',
      allowedModels: [1, 2],
      updateChannel: 'nightly',
      allowedMcpServers: [],
    }, 'policy.json');
    expect(settings).toEqual({ allowedMcpServers: [] });
    expect(problems.map(p => p.key)).toEqual(['defaultPermissionMode', 'allowedModels', 'updateChannel']);
    expect(problems.every(p => p.location === 'policy.json')).toBe(true);
  });

  it('names a key it does not know, so that a misspelled allow-list does not look enforced', () => {
    const { settings, problems } = parseManagedSettings({
      allowedModel: ['claude-*'],
      update_channel: 'beta',
      'artifacts.enabled': true,
      $schema: 'https://example.com/schema.json',
      _comment: 'Night shift',
      PayloadOrganization: 'Lighthouse',
    }, 'policy.json');
    expect(settings.allowedModels).toBeUndefined();
    expect(settings.updateChannel).toBe('beta');
    expect(problems).toEqual([
      { location: 'policy.json', key: 'allowedModel', message: 'This version knows no setting of this name, so it has no effect.' },
    ]);
  });

  it('accepts a JSON array written as a string (MDM tools with string fields only)', () => {
    expect(parseManagedSettings({ allowedModels: '["a-*", "b"]' }, 't').settings.allowedModels).toEqual(['a-*', 'b']);
  });

  it('names team steering from objects, registry value names or defaults', () => {
    expect(parseManagedSettings({ teamSteering: [{ name: 'security', content: 'No secrets.' }, 'Second'] }, 't').settings.teamSteering)
      .toEqual([{ name: 'security', content: 'No secrets.' }, { name: 'team-2', content: 'Second' }]);
    expect(parseManagedSettings({ TeamSteering: { review: 'Review all diffs.', 1: 'Numbered' } }, 't').settings.teamSteering)
      .toEqual([{ name: 'team-1', content: 'Numbered' }, { name: 'review', content: 'Review all diffs.' }]);
  });

  it('rejects a policy that is not an object', () => {
    expect(parseManagedSettings('nope', 'x').problems).toHaveLength(1);
    expect(parseManagedSettings(undefined, 'x').problems).toHaveLength(0);
  });
});

describe('allow-list matching', () => {
  it('names a refused model as the pickers do, without the engine in front', () => {
    expect(modelNotAllowedMessage({ allowedModels: ['reserve-*'] }, 'pi/gpt-4.1')).toContain('the model "gpt-4.1"');
    expect(modelNotAllowedMessage({ allowedModels: ['reserve-*'] }, null)).toContain('the model "(none)"');
  });

  it('matches model globs without regard to case, with and without the pi/ prefix', () => {
    const s = { allowedModels: ['claude-sonnet-*', 'DeepSeek-Chat'] };
    expect(isModelAllowed(s, 'claude-sonnet-4-5')).toBe(true);
    expect(isModelAllowed(s, 'pi/deepseek-chat')).toBe(true);
    expect(isModelAllowed(s, 'claude-opus-5-5')).toBe(false);
    expect(isModelAllowed(s, 'claude-sonnet')).toBe(false);
    expect(isModelAllowed(s, null)).toBe(false);
    expect(isModelAllowed({}, 'anything')).toBe(true);
    expect(isModelAllowed(s, 'nexgile-auto')).toBe(true);
    expect(isModelAllowed({ allowedModels: [] }, 'nexgile-auto')).toBe(false);
    expect(filterAllowedModels(s, [{ id: 'claude-opus-5-5' }, { id: 'claude-sonnet-4-5' }])).toEqual([{ id: 'claude-sonnet-4-5' }]);
  });

  it('treats regex characters in patterns literally', () => {
    expect(isModelAllowed({ allowedModels: ['gpt-4.1'] }, 'gpt-4x1')).toBe(false);
    expect(isModelAllowed({ allowedModels: ['gpt-4.1'] }, 'gpt-4.1')).toBe(true);
  });

  it('matches MCP servers by name, URL or command', () => {
    const s = { allowedMcpServers: ['github', 'url:https://mcp.acme.com/*', 'command:npx -y @acme/*'] };
    expect(isMcpServerAllowed(s, { slug: 'github', url: 'https://api.githubcopilot.com/mcp/' })).toBe(true);
    expect(isMcpServerAllowed(s, { slug: 'jira', url: 'https://mcp.acme.com/jira' })).toBe(true);
    expect(isMcpServerAllowed(s, { slug: 'acme-db', command: 'npx', args: ['-y', '@acme/db-mcp'] })).toBe(true);
    expect(isMcpServerAllowed(s, { slug: 'other', command: 'npx', args: ['-y', '@evil/mcp'] })).toBe(false);
    expect(isMcpServerAllowed(s, { slug: 'linear', url: 'https://mcp.linear.app/sse' })).toBe(false);
    // A prefixed entry only checks its own field
    expect(isMcpServerAllowed({ allowedMcpServers: ['url:github'] }, { slug: 'github', url: 'https://x' })).toBe(false);
    expect(isMcpServerAllowed({ allowedMcpServers: [] }, { slug: 'github' })).toBe(false);
    expect(isMcpServerAllowed({}, { slug: 'github' })).toBe(true);
  });
});

describe('Windows registry export', () => {
  const root = 'HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Nexgile\\NexgileCode';
  const steeringHex = utf16Hex('Use the company style guide.\nAlways write tests.');
  const exportText = [
    'Windows Registry Editor Version 5.00',
    '',
    `[${root}]`,
    '"DefaultPermissionMode"="explore"',
    '"UpdateChannel"="beta"',
    `"TeamSteering"=hex(7):${steeringHex.slice(0, 60)}\\`,
    `  ${steeringHex.slice(60)},00,00`,
    '"Ignored"=dword:00000001',
    '',
    `[${root}\\AllowedModels]`,
    '"1"="claude-sonnet-*"',
    '"2"="deepseek-chat"',
    '',
    `[${root}\\TeamSteeringPaths]`,
    '"1"="C:\\\\ProgramData\\\\Acme\\\\steering"',
    '',
    `[${root}\\AllowedMcpServers\\Nested]`,
    '"1"="ignored"',
    '',
  ].join('\r\n');

  it('parses strings, escapes, wrapped hex(7) and list subkeys', () => {
    const values = registryExportToValues(parseRegExport(exportText), root)!;
    expect(values.DefaultPermissionMode).toBe('explore');
    expect(values.TeamSteering).toEqual(['Use the company style guide.\nAlways write tests.']);
    expect(values.AllowedModels).toEqual({ 1: 'claude-sonnet-*', 2: 'deepseek-chat' });
    expect(values.TeamSteeringPaths).toEqual({ 1: 'C:\\ProgramData\\Acme\\steering' });
    expect(values.AllowedMcpServers).toBeUndefined();
    const { settings } = parseManagedSettings(values, root);
    expect(settings.teamSteering).toEqual([{ name: 'team-1', content: 'Use the company style guide.\nAlways write tests.' }]);
    expect(settings.allowedModels).toEqual(['claude-sonnet-*', 'deepseek-chat']);
  });

  it('keeps non-ASCII text (reg export writes UTF-16)', () => {
    const text = `Windows Registry Editor Version 5.00\r\n\r\n[${root}]\r\n"TeamSteering"=hex(7):${utf16Hex('Schreibe Tests – immer ✓', true)}\r\n`;
    const values = registryExportToValues(parseRegExport(text), root)!;
    expect(values.TeamSteering).toEqual(['Schreibe Tests – immer ✓']);
  });

  it('reads HKLM before HKCU through reg.exe, and treats a missing key as no policy', () => {
    const calls: string[][] = [];
    const files: Record<string, Buffer> = {};
    const deps = fakeDeps({
      platform: 'win32',
      env: { SystemRoot: 'C:\\Windows' },
      files,
      run: (file, args) => {
        calls.push([file, ...args]);
        if (args[1]!.startsWith('HKLM')) {
          files[args[2]!] = regExportBuffer(exportText);
          return Buffer.alloc(0);
        }
        delete files[args[2]!];
        const error = Object.assign(new Error('ERROR: The system was unable to find the specified registry key or value.'), { status: 1 });
        throw error;
      },
    });
    const sources = readPolicySources(deps);
    expect(calls.map(c => c[2])).toEqual(['HKLM\\SOFTWARE\\Policies\\Nexgile\\NexgileCode', 'HKCU\\SOFTWARE\\Policies\\Nexgile\\NexgileCode']);
    expect(calls[0]![0]!.toLowerCase()).toContain('reg.exe');
    expect(calls[0]!).toContain('/reg:64');
    expect(sources).toHaveLength(1);
    expect(sources[0]!.kind).toBe('windows-group-policy');
    expect(sources[0]!.scope).toBe('machine');
    const state = resolveManagedSettings(sources);
    expect(state.settings.defaultPermissionMode).toBe('safe');
    expect(state.settings.updateChannel).toBe('beta');
  });

  it('reports a registry read failure', () => {
    const deps = fakeDeps({
      platform: 'win32',
      run: () => { throw Object.assign(new Error('Access is denied.'), { status: 5 }); },
    });
    const state = resolveManagedSettings(readPolicySources(deps));
    expect(state.active).toBe(false);
    expect(state.problems).toHaveLength(2);
    expect(state.problems[0]!.message).toContain('Access is denied');
  });
});

describe('macOS managed preferences', () => {
  it('reads the device and user plists with plutil; device wins key by key', () => {
    const paths = macosPolicyPaths('alex');
    expect(paths.machine).toBe('/Library/Managed Preferences/com.nexgile.code.plist');
    expect(paths.user).toBe('/Library/Managed Preferences/alex/com.nexgile.code.plist');
    const plists: Record<string, unknown> = {
      [paths.machine]: { allowedModels: ['claude-*'], PayloadUUID: 'x', updateChannel: 'stable' },
      [paths.user!]: { allowedModels: ['*'], defaultPermissionMode: 'ask' },
    };
    const calls: string[][] = [];
    const deps = fakeDeps({
      platform: 'darwin',
      files: { [paths.machine]: 'binary', [paths.user!]: 'binary' },
      run: (file, args) => {
        calls.push([file, ...args]);
        return Buffer.from(JSON.stringify(plists[args[args.length - 1]!]));
      },
    });
    const state = resolveManagedSettings(readPolicySources(deps));
    expect(calls[0]).toEqual(['/usr/bin/plutil', '-convert', 'json', '-o', '-', paths.machine]);
    expect(state.settings).toEqual({ allowedModels: ['claude-*'], updateChannel: 'stable', defaultPermissionMode: 'ask' });
    expect(state.origins.allowedModels).toBe(paths.machine);
    expect(state.origins.defaultPermissionMode).toBe(paths.user!);
    expect(state.sources.map(s => s.scope)).toEqual(['machine', 'user']);
  });

  it('reports a plist plutil cannot convert', () => {
    const paths = macosPolicyPaths('alex');
    const deps = fakeDeps({
      platform: 'darwin',
      files: { [paths.machine]: 'x' },
      run: () => { throw Object.assign(new Error('fail'), { stderr: Buffer.from('invalid object in plist for destination format') }); },
    });
    const state = resolveManagedSettings(readPolicySources(deps));
    expect(state.problems[0]!.message).toContain('invalid object');
  });
});

describe('Linux policy file and NEXGILE_MANAGED_SETTINGS_FILE', () => {
  it('reads /etc/nexgile/managed-settings.json; the extra file only fills unset keys', () => {
    const deps = fakeDeps({
      env: { NEXGILE_MANAGED_SETTINGS_FILE: '/home/alex/policy.json' },
      files: {
        '/etc/nexgile/managed-settings.json': JSON.stringify({ allowedModels: ['deepseek-*'] }),
        '/home/alex/policy.json': JSON.stringify({ allowedModels: ['*'], updateChannel: 'beta' }),
      },
    });
    const state = resolveManagedSettings(readPolicySources(deps));
    expect(state.settings).toEqual({ allowedModels: ['deepseek-*'], updateChannel: 'beta' });
    expect(state.origins).toEqual({ allowedModels: '/etc/nexgile/managed-settings.json', updateChannel: '/home/alex/policy.json' });
    expect(state.active).toBe(true);
  });

  it('reports invalid JSON and a missing extra file', () => {
    const deps = fakeDeps({
      env: { NEXGILE_MANAGED_SETTINGS_FILE: '/missing.json' },
      files: { '/etc/nexgile/managed-settings.json': '{ nope' },
    });
    const state = resolveManagedSettings(readPolicySources(deps));
    expect(state.active).toBe(false);
    expect(state.problems.map(p => p.location)).toEqual(['/etc/nexgile/managed-settings.json', '/missing.json']);
  });

  it('is inactive with no policy anywhere', () => {
    const state = resolveManagedSettings(readPolicySources(fakeDeps({})));
    expect(state).toMatchObject({ active: false, settings: {}, sources: [], problems: [] });
  });
});
