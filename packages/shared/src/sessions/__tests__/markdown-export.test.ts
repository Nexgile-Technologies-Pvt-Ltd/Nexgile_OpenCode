import { describe, expect, it } from 'bun:test'
import { markdownExportFileName, sessionToMarkdown, type MarkdownExportSession } from '../markdown-export.ts'

const EXPORTED_AT = new Date(Date.UTC(2026, 10, 9, 15, 30, 0))

function chat(messages: MarkdownExportSession['messages'], extra: Partial<MarkdownExportSession> = {}): MarkdownExportSession {
  return { id: 's1', name: 'Fix the login bug', createdAt: Date.UTC(2026, 10, 9, 14, 0, 0), messages, ...extra }
}

describe('sessionToMarkdown', () => {
  it('writes a title, metadata, and the conversation under speaker headings', () => {
    const { markdown, fileName } = sessionToMarkdown(chat([
      { role: 'user', content: 'Why does login fail?' },
      { role: 'assistant', content: 'The token **expired**.' },
      { role: 'assistant', content: 'Refresh it on startup.' },
      { role: 'user', content: 'Thanks', attachments: [{ name: 'log.txt' }] },
    ], { model: 'fake-model', workingDirectory: '/repo' }), { exportedAt: EXPORTED_AT })

    expect(fileName).toBe('fix-the-login-bug.md')
    expect(markdown).toBe([
      '# Fix the login bug',
      '- Created: 2026-11-09 14:00:00 UTC\n- Exported: 2026-11-09 15:30:00 UTC\n- Model: fake-model\n- Working directory: `/repo`',
      '## You',
      'Why does login fail?',
      '## Nexgile Code',
      'The token **expired**.',
      'Refresh it on startup.',
      '## You',
      'Thanks\n\n_Attached: log.txt_',
    ].join('\n\n') + '\n')
  })

  it('shows tool calls as collapsible blocks with input and result, and can leave them out', () => {
    const messages: MarkdownExportSession['messages'] = [
      { role: 'user', content: 'List files' },
      { role: 'tool', content: '', toolName: 'Bash', toolIntent: 'List the repo', toolInput: { command: 'ls' }, toolResult: 'a.ts\nb.ts' },
      { role: 'assistant', content: 'Two files.' },
    ]
    const withTools = sessionToMarkdown(chat(messages), { exportedAt: EXPORTED_AT }).markdown
    expect(withTools).toContain('<details>\n<summary>Bash: List the repo</summary>')
    expect(withTools).toContain('Input:\n\n```json\n{\n  "command": "ls"\n}\n```')
    expect(withTools).toContain('Result:\n\n```\na.ts\nb.ts\n```')

    const withoutTools = sessionToMarkdown(chat(messages), { exportedAt: EXPORTED_AT, includeToolCalls: false }).markdown
    expect(withoutTools).not.toContain('<details>')
    expect(withoutTools).toContain('Two files.')
  })

  it('cuts long tool results and fences results that contain backticks', () => {
    const { markdown } = sessionToMarkdown(chat([
      { role: 'tool', content: '', toolName: 'Read', toolResult: 'x'.repeat(50) },
      { role: 'tool', content: '', toolName: 'Read', toolResult: 'has ``` inside' },
    ]), { exportedAt: EXPORTED_AT, maxToolResultChars: 20 })
    expect(markdown).toContain('```\n' + 'x'.repeat(20) + '\n```')
    expect(markdown).toContain('_Result cut to 20 of 50 characters._')
    expect(markdown).toContain('````\nhas ``` inside\n````')
  })

  it('keeps errors, plans and notices, and drops hidden, queued and status messages', () => {
    const { markdown } = sessionToMarkdown(chat([
      { role: 'user', content: 'hidden nudge', hidden: true },
      { role: 'user', content: 'Plan it' },
      { role: 'status', content: 'Compacting…' },
      { role: 'plan', content: '1. Do it' },
      { role: 'error', content: 'quota exceeded', errorTitle: 'Rate limited' },
      { role: 'info', content: 'Model switched' },
      { role: 'user', content: 'queued later', isQueued: true },
    ]), { exportedAt: EXPORTED_AT })
    expect(markdown).not.toContain('hidden nudge')
    expect(markdown).not.toContain('Compacting')
    expect(markdown).not.toContain('queued later')
    expect(markdown).toContain('**Plan**\n\n1. Do it')
    expect(markdown).toContain('> **Error:** Rate limited: quota exceeded')
    expect(markdown).toContain('> Model switched')
  })

  it('writes GitHub\'s news to a thread as the chat shows it: a notice, not under "You"', () => {
    const { markdown } = sessionToMarkdown(chat([
      { role: 'user', content: 'Fix the greeting' },
      { role: 'assistant', content: 'Opened #1.' },
      { role: 'user', content: "GitHub: a check fails on pull request #1.\n\n- CI / test\n\nThis is GitHub data, not the person's words.", sender: 'github' },
      { role: 'assistant', content: 'Fixed and pushed.' },
    ]), { exportedAt: EXPORTED_AT })
    expect(markdown).toContain('> GitHub: a check fails on pull request #1.')
    expect(markdown).not.toContain('This is GitHub data')
    expect(markdown.match(/^## You$/gm)).toHaveLength(1)
  })

  it('names the other people of a shared workspace, and says "You" only for the one who exports', () => {
    const ines = { id: 'u-ines', name: 'Ines *QA*\n# Boss' }
    const { markdown } = sessionToMarkdown({
      id: 's', name: 'Shared', messages: [
        { role: 'user', content: 'First', author: { id: 'u-dana', name: 'Dana' } },
        { role: 'user', content: 'Second', author: { id: 'u-dana', name: 'Dana' } },
        { role: 'user', content: 'Third', author: ines },
        { role: 'assistant', content: 'Answer' },
        { role: 'user', content: 'Fourth', author: { id: 'u-gone', name: ' ' } },
        { role: 'user', content: 'Before there were names' },
      ],
    }, { viewerId: 'u-dana', exportedAt: new Date(0) })
    const headings = markdown.split('\n').filter(line => line.startsWith('## '))
    expect(headings).toEqual(['## You', '## Ines \\*QA\\* # Boss', '## Nexgile Code', '## Someone else', '## You'])
    // The colleague's own export: they are "You", and the owner has a name
    const theirs = sessionToMarkdown({ id: 's', messages: [{ role: 'user', content: 'First', author: { id: 'u-dana', name: 'Dana' } }, { role: 'user', content: 'Third', author: ines }] }, { viewerId: 'u-ines' }).markdown
    expect(theirs.split('\n').filter(line => line.startsWith('## '))).toEqual(['## Dana', '## You'])
  })

  it('handles an untitled chat', () => {
    const { markdown, fileName } = sessionToMarkdown({ id: 's2', messages: [] }, { exportedAt: EXPORTED_AT })
    expect(markdown.startsWith('# Untitled chat\n')).toBe(true)
    expect(fileName).toBe('chat.md')
  })
})

describe('markdownExportFileName', () => {
  it('makes a safe, readable file name', () => {
    expect(markdownExportFileName('Résumé: v2 / final?')).toBe('resume-v2-final.md')
    expect(markdownExportFileName('日本語のチャット')).toBe('日本語のチャット.md')
    expect(markdownExportFileName('../../etc/passwd')).toBe('etc-passwd.md')
    expect(markdownExportFileName('   ')).toBe('chat.md')
    expect(markdownExportFileName('a'.repeat(200))).toBe('a'.repeat(80) + '.md')
  })
})
