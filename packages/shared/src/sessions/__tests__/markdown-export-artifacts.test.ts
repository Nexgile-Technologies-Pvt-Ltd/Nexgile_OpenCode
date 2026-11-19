import { describe, expect, it } from 'bun:test'
import { artifactExportKey, sessionToMarkdown, type MarkdownExportMessage } from '../markdown-export.ts'

const tool = (artifact: MarkdownExportMessage['artifact'], extra: Partial<MarkdownExportMessage> = {}): MarkdownExportMessage => ({
  role: 'tool',
  content: '',
  toolName: 'mcp__session__create_artifact',
  toolResult: '{}',
  artifact,
  ...extra,
})

describe('artifact cards in the chat export (ART-21)', () => {
  const messages: MarkdownExportMessage[] = [
    { role: 'user', content: 'write a one-page launch plan' },
    tool({ id: 'launch-plan', version: 1, action: 'created', type: 'doc', name: 'Launch plan' }),
    { role: 'assistant', content: 'Here is the plan.' },
    { role: 'user', content: 'add a risks section' },
    tool({ id: 'launch-plan', version: 2, action: 'updated', type: 'doc', name: 'Launch plan' }),
    tool({ id: 'helper', version: 1, action: 'created', type: 'code', name: 'Helper' }),
    tool({ id: 'board', version: 1, action: 'created', type: 'html', name: 'Board' }),
    tool({ id: 'gone', version: 3, action: 'updated', type: 'doc', name: 'Old notes' }),
    tool({ id: 'launch-plan', version: 0, action: 'deleted' }, { toolName: 'delete_artifact' }),
  ]
  const artifacts = {
    [artifactExportKey('launch-plan', 1)]: { name: 'Launch plan', type: 'doc', content: '# Launch plan\n\nShip on Friday.\n' },
    [artifactExportKey('launch-plan', 2)]: { name: 'Launch plan', type: 'doc', content: '# Launch plan\n\nShip on Friday.\n\n## Risks\n\nWeather.\n' },
    [artifactExportKey('helper', 1)]: { name: 'Helper', type: 'code', language: 'typescript', content: 'export const a = 1\n' },
    [artifactExportKey('board', 1)]: { name: 'Board', type: 'html', content: '<!doctype html>' },
    [artifactExportKey('gone', 3)]: { deleted: true as const },
  }

  it('writes each card as a titled link plus its content, without tool calls too', () => {
    const { markdown } = sessionToMarkdown({ id: 's', name: 'Launch', messages }, { includeToolCalls: false, artifacts, exportedAt: new Date(0) })
    expect(markdown).toContain('**Artifact: [Launch plan](nexgilecode://artifacts/launch-plan/v/1)** · Document, created\n\n# Launch plan\n\nShip on Friday.')
    expect(markdown).toContain('**Artifact: [Launch plan](nexgilecode://artifacts/launch-plan/v/2)** · Document, version 2')
    expect(markdown).toContain('## Risks\n\nWeather.')
    expect(markdown).toContain('```typescript\nexport const a = 1\n```')
    expect(markdown).toContain('**Artifact: [Board](nexgilecode://artifacts/board/v/1)** · Web page, created\n\n_A web page made in Nexgile Code: open it in the app to see it._')
    expect(markdown).not.toContain('<!doctype html>')
    expect(markdown).toContain('**Artifact: Old notes** (deleted)')
    // A delete call writes no card
    expect(markdown.match(/\*\*Artifact: /g)).toHaveLength(5)
  })

  it('a card whose version was not loaded is its title only', () => {
    const { markdown } = sessionToMarkdown({ id: 's', messages: [tool({ id: 'x', version: 2, action: 'updated', type: 'slides', name: 'Deck_1' })] }, { exportedAt: new Date(0) })
    expect(markdown).toContain('**Artifact: [Deck\\_1](nexgilecode://artifacts/x/v/2)** · Slides, version 2')
  })
})
