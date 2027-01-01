import type { Round } from '../round.ts'
import { always } from './help.ts'

const HAS_WORDS = (one: unknown) => typeof one === 'string' && one !== ''

/** Nobody has an account there, and nothing is made. arXiv wants three seconds between two calls, so this round takes half a minute. */
export const arxiv: Round = {
  asks: {},
  there: { 'find-papers': { words: 'agents', most: 3 }, 'newest-papers': { subjects: ['cs.AI'], most: 3 }, 'read-paper-facts': ({ paper }) => ({ paper }), 'read-paper': ({ paper }) => ({ paper }) },
  back: {},
  async run({ read, refused, pick, part, choices, at }) {
    await read('list-subjects', { words: 'artificial' }, { has: (all: any[]) => all.some(({ subject }) => subject === 'cs.AI') })
    await choices('subject', {}, { has: (all: any[]) => all.some(({ value }) => value === 'cs.AI') })
    const paper = pick(await read('newest-papers', { subjects: ['cs.AI'], since: at(-30 * 24 * 60), most: 3 }), ({ isWithdrawn }: any) => isWithdrawn !== true, 'a paper of the last thirty days')
    await part(async () => {
      await read('read-paper-facts', { paper: paper.link }, { has: { paper: paper.paper, title: paper.title, summary: HAS_WORDS } })
      const found = await read('find-papers', { title: paper.title, authors: paper.authors.slice(0, 1), most: 20 })
      pick(found, ({ paper: number }: any) => number === paper.paper, 'the same paper, looked for by its title')
      await read('read-paper', { paper: paper.paper }, { has: { paper: paper.paper, content: HAS_WORDS } })
    })
    pick(await read('find-papers', { words: 'attention', order: 'newest', most: 2 }), always, 'a paper about attention')
    await refused('read-paper-facts', { paper: '0704.99999' }, 'bad_input')
  },
}
