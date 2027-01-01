import type { Round } from '../round.ts'
import { always } from './help.ts'

/** Nobody has an account there, and nothing is made. */
export const hackerNews: Round = {
  asks: {},
  there: { 'read-story': ({ story }) => ({ story, most: 20 }), 'read-person': ({ by }) => ({ person: by }), 'find-stories': { words: 'agents', most: 3 } },
  back: {},
  async run({ read, refused, pick, part, at }) {
    const story = pick(await read('top-stories', { most: 20 }), ({ comments, kind }: any) => comments > 0 && kind !== 'job', 'a story with a comment on the front page')
    await part(async () => {
      const { discussion } = await read('read-story', { story: story.link, most: 30 }, { has: { story: story.story, title: story.title } })
      pick(discussion, ({ by }: any) => by !== undefined, 'a comment that is still there')
      await read('read-person', { person: story.by }, { has: { person: story.by } })
      pick(await read('find-stories', { words: story.title, by: story.by, most: 20 }), ({ story: number }: any) => number === story.story, 'the same story, looked for by its title')
    })
    for (const list of ['best', 'ask', 'show', 'jobs']) await read('top-stories', { list, most: 2 })
    pick(await read('new-stories', { since: at(-7 * 24 * 60), points: 10, most: 3 }), always, 'a story of the last seven days')
    await refused('read-story', { story: '999999999999' }, 'bad_input')
  },
}
