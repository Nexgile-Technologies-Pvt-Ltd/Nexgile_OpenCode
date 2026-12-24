import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ProjectMcpState } from '@nexgile/shared/mcp-config'
import { toProjectMcpReview } from '../mcp-config'

describe('toProjectMcpReview', () => {
  test('names the variables each server asks for, once each and without their values', () => {
    const workspace = mkdtempSync(join(tmpdir(), 'project-mcp-review-'))
    const file = { file: '.nexgile/mcp.json', tool: 'Nexgile Code', readOnly: false, disabled: false }
    const state: ProjectMcpState = {
      projectRoot: '/repo', files: [], shadowed: [], hash: 'h', status: 'pending',
      servers: [
        { ...file, name: 'desk', entry: { command: 'node', args: ['server.mjs', '--key=${DESK_TOKEN}'], env: { TOKEN: '${DESK_TOKEN}', REGION: '${DESK_REGION:-eu}', MODE: 'dry' } } },
        { ...file, name: 'remote', entry: { url: 'https://mcp.example.test/mcp', headers: { Authorization: 'Bearer ${REMOTE_KEY}' } } },
        { ...file, name: 'plain', entry: { command: 'plain-mcp' } },
      ],
    }
    try {
      const [desk, remote, plain] = toProjectMcpReview(state, workspace).servers
      expect(desk).toMatchObject({ kind: 'local', envNames: ['TOKEN', 'REGION', 'MODE'], variables: ['DESK_TOKEN', 'DESK_REGION'] })
      expect(remote).toMatchObject({ kind: 'remote', headerNames: ['Authorization'], variables: ['REMOTE_KEY'] })
      expect(plain).not.toHaveProperty('variables')
      expect(JSON.stringify([desk, remote])).not.toContain('dry')
    } finally {
      rmSync(workspace, { recursive: true, force: true })
    }
  })
})
