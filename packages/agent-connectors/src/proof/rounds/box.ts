import type { Round } from '../round.ts'
import { COLLEAGUE, filesRound } from './files.ts'

export const box: Round = {
  asks: { colleague: COLLEAGUE },
  back: {
    'make-folder': ({ file }) => ['trash-file', { file, kind: 'folder' }],
    'put-file': ({ file }) => ['trash-file', { file, kind: 'file' }],
  },
  async run(here) {
    // "Because it can take up to 10 minutes for an item to be indexed": https://developer.box.com/guides/search/
    await filesRound(here, { more: { kind: 'file' }, found: '10m', restore: (file) => ({ file, kind: 'file' }) })
  },
}
