/** One package for each code of the reader: what is wrong with one file alone. */
import { swap, write, type Example } from './example.ts'

export const FILE_EXAMPLES: readonly Example[] = [
  {
    code: 'missing', name: 'an-agent-without-a-model', base: 'complaints', at: { file: 'agents/clerk.yaml', path: 'model' },
    changes: [swap('agents/clerk.yaml', 'model: main\n', '')],
  },
  {
    code: 'unknown_field', name: 'a-field-with-another-name', base: 'complaints', at: { file: 'workflows/send-answer.yaml', path: 'dead_line' },
    changes: [swap('workflows/send-answer.yaml', 'deadline: 3d\n', 'dead_line: 3d\n')],
  },
  {
    code: 'wrong_type', name: 'one-text-in-place-of-a-list', base: 'complaints', at: { file: 'agents/reader.yaml', path: 'tools' },
    changes: [swap('agents/reader.yaml', 'tools: [read:find-invoices]', 'tools: read:find-invoices')],
  },
  {
    code: 'wrong_value', name: 'a-word-that-is-not-possible', base: 'complaints', at: { file: 'agents/clerk.yaml', path: 'mode' },
    changes: [swap('agents/clerk.yaml', 'mode: act', 'mode: write')],
  },
  {
    code: 'too_large', name: 'a-file-over-the-limit', base: 'complaints', at: { file: 'policies/long.cedar' },
    changes: [write('policies/long.cedar', `// ${'nothing '.repeat(150_000)}\n`)],
  },
]
