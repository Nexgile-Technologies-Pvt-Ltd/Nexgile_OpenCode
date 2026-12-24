/**
 * SourceServerBuilder applies the approved-variable ${VAR} expansion (issue #17, KR-113).
 *
 * The test run's config dir has no mcpApprovedEnvVars, so the default list applies: HOME expands,
 * a secret such as KR113_SECRET_TOKEN does not.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { SourceServerBuilder } from '../server-builder.ts';
import type { FolderSourceConfig, LoadedSource } from '../types.ts';
import type { McpEnvIssue } from '../../config/mcp-env-expansion.ts';

function mcpSource(slug: string, mcp: FolderSourceConfig['mcp']): LoadedSource {
  return {
    config: { id: slug, slug, name: slug, type: 'mcp', enabled: true, provider: 'test', mcp } as FolderSourceConfig,
    guide: null,
    folderPath: `/tmp/test/sources/${slug}`,
    workspaceRootPath: '/tmp/test',
    workspaceId: 'test-workspace',
  };
}

describe('SourceServerBuilder ${VAR} expansion', () => {
  const builder = new SourceServerBuilder();
  const saved = { home: process.env.HOME, secret: process.env.KR113_SECRET_TOKEN };

  beforeEach(() => {
    process.env.HOME = '/home/kr113';
    process.env.KR113_SECRET_TOKEN = 'do-not-leak';
  });
  afterEach(() => {
    process.env.HOME = saved.home;
    if (saved.secret === undefined) delete process.env.KR113_SECRET_TOKEN;
    else process.env.KR113_SECRET_TOKEN = saved.secret;
  });

  test('stdio: approved variables expand, others stay as written and are reported', () => {
    const issues: McpEnvIssue[] = [];
    const source = mcpSource('local', {
      transport: 'stdio',
      command: '${HOME}/bin/server',
      args: ['--token=${KR113_SECRET_TOKEN}'],
      env: { TOKEN: '${KR113_SECRET_TOKEN}', DATA: '${HOME}/data' },
    });
    const config = builder.buildMcpServer(source, null, null, issues);
    expect(config).toEqual({
      type: 'stdio',
      command: '/home/kr113/bin/server',
      args: ['--token=${KR113_SECRET_TOKEN}'],
      env: { TOKEN: '${KR113_SECRET_TOKEN}', DATA: '/home/kr113/data' },
    });
    expect(issues.map((i) => `${i.variable} ${i.field} ${i.reason}`)).toEqual([
      'KR113_SECRET_TOKEN args[0] not-approved',
      'KR113_SECRET_TOKEN env.TOKEN not-approved',
    ]);
    // The source's own config is never rewritten with values
    expect(source.config.mcp?.command).toBe('${HOME}/bin/server');
  });

  test('stdio: a server that a folder declares runs in that folder, any other says no folder', () => {
    const source = mcpSource('local', { transport: 'stdio', command: 'node', args: ['tools/server.mjs'] });
    expect(builder.buildMcpServer(source, null, null, [])).not.toHaveProperty('cwd');
    source.config.projectMcp = { projectRoot: '/repo', file: '.nexgile/mcp.json', tool: 'Nexgile Code', name: 'local' } as FolderSourceConfig['projectMcp'];
    expect(builder.buildMcpServer(source, null, null, [])).toMatchObject({ args: ['tools/server.mjs'], cwd: '/repo' });
  });

  test('http: url and static headers expand; the bearer token still wins', () => {
    const source = mcpSource('remote', {
      transport: 'http',
      url: 'https://mcp.example.test${HOME}/',
      authType: 'bearer',
      headers: { 'X-Home': '${HOME}', 'X-Key': '${KR113_SECRET_TOKEN}', Authorization: '${HOME}' },
    });
    const config = builder.buildMcpServer(source, 'tok', null);
    expect(config).toEqual({
      type: 'http',
      url: 'https://mcp.example.test/home/kr113',
      headers: { 'X-Home': '/home/kr113', 'X-Key': '${KR113_SECRET_TOKEN}', Authorization: 'Bearer tok' },
    });
  });

  test('buildAll builds the source and returns a warning naming the variable to approve', async () => {
    const { mcpServers, errors, warnings } = await builder.buildAll([
      { source: mcpSource('github', { transport: 'stdio', command: 'gh-mcp', env: { GITHUB_TOKEN: '${KR113_SECRET_TOKEN}' } }) },
      { source: mcpSource('plain', { transport: 'stdio', command: '${HOME}/plain' }) },
    ]);
    expect(Object.keys(mcpServers).sort()).toEqual(['github', 'plain']);
    expect(errors).toEqual([]);
    expect(warnings).toHaveLength(1);
    expect(warnings![0]!.sourceSlug).toBe('github');
    expect(warnings![0]!.message).toContain('approve KR113_SECRET_TOKEN in Settings > Permissions > MCP config variables');
    expect(warnings![0]!.message).not.toContain('do-not-leak');
  });
});
