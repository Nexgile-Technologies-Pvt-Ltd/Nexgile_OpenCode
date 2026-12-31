import type { Round } from '../round.ts'
import { COLLEAGUE, filesRound } from './files.ts'

export const dropbox: Round = {
  asks: { colleague: COLLEAGUE },
  there: { 'find-files': [{ kind: 'file' }, {}] },
  back: {
    'make-folder': ({ file }) => ['trash-file', { file }],
    'put-file': ({ file }) => ['trash-file', { file }],
  },
  async run(here) {
    await filesRound(here, { found: '10m', restore: (file, { path }) => ({ file, path }) })
  },
}
