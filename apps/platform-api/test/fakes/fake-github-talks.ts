/**
 * Discussions of the made-up GitHub (`fake-github-issues.ts`), which GitHub gives by GraphQL only.
 *
 * - **A number** is one of the issues' too: an issue, a pull request and a discussion never have the same one.
 * - **Two steps:** a comment has answers, and an answer has none. Whoever answers an answer is refused.
 * - **A comment that somebody deletes** stays as an empty place while answers stand under it.
 *
 * Read on 30 December 2026: https://docs.github.com/en/graphql/guides/using-the-graphql-api-for-discussions and
 * https://docs.github.com/en/discussions/managing-discussions-for-your-community. It was not compared with a real one.
 */
import type { GithubInside, GithubPerson, GithubRepo, GithubToken } from './fake-github-issues.ts'
import { pageOf, refusal, type Resolvers } from './graphql-source.ts'

export type TalkReason = 'RESOLVED' | 'OUTDATED' | 'DUPLICATE'
export interface TalkComment {
  id: number
  body: string
  by: GithubPerson
  at: number
  isGone: boolean
  answers: TalkComment[]
}
export interface Talk {
  id: number
  number: number
  title: string
  body: string
  category: string
  by: GithubPerson
  at: number
  changedAt: number
  /** Null: it is open. */
  closed: TalkReason | null
  isLocked: boolean
  /** The comment that somebody has marked. */
  answer: number | null
  comments: TalkComment[]
}
export interface GithubTalks {
  isOn: boolean
  categories: Array<{ name: string; about: string; isAnswerable: boolean; /** Only those who look after the repository begin one there. */ isAnnouncement?: true }>
  all: Talk[]
}
export const newTalks = (): GithubTalks => ({
  isOn: false, all: [],
  categories: [{ name: 'Announcements', about: 'Updates from maintainers', isAnswerable: false, isAnnouncement: true }, { name: 'General', about: 'Chat about anything and everything here', isAnswerable: false }, { name: 'Ideas', about: 'Share ideas for new features', isAnswerable: false }, { name: 'Q&A', about: 'Ask the community for help', isAnswerable: true }],
})
export interface SayTalk { title: string; body?: string; category?: string; by?: string; at?: number; closed?: TalkReason | null; isLocked?: boolean }

interface More {
  stamp(at: number): string
  mayRead(token: GithubToken): boolean
  mayWrite(token: GithubToken): boolean
  writes(repo: GithubRepo, who: GithubPerson): boolean
}

const MOST_OF_A_TEXT = 65_536

export function talksOfGithub(inside: GithubInside, { stamp, mayRead, mayWrite, writes }: More) {
  const { address, now, pathOf, ofToken, actor } = inside
  let ids = 9_000_000
  const refused = (token: GithubToken) => refusal('FORBIDDEN', `Resource not accessible by ${token.isInstalled ? 'integration' : 'personal access token'}`)
  const unknown = (id: string) => refusal('NOT_FOUND', `Could not resolve to a node with the global id of '${id}'`)
  const wrote = (repo: GithubRepo, talk: Talk, said: string, by: GithubPerson) => inside.wrote(`${pathOf(repo)}#${talk.number}`, 'discussion', said, by.login)
  const said = (talk: Talk) => talk.comments.flatMap((one) => [one, ...one.answers])

  const categoryNode = ({ categories }: GithubTalks, name: string) => { const one = categories.find((each) => each.name === name)!; return { id: `DIC_${categories.indexOf(one)}`, name, description: one.about, isAnswerable: one.isAnswerable } }
  const urlOf = (repo: GithubRepo, talk: Talk) => `${address}/${pathOf(repo)}/discussions/${talk.number}`
  function commentNode(repo: GithubRepo, talk: Talk, one: TalkComment, token: GithubToken): Record<string, unknown> {
    const above = talk.comments.find((each) => each.answers.includes(one))
    return {
      __typename: 'DiscussionComment', id: `DC_${one.id}`, databaseId: one.id, body: one.isGone ? '' : one.body, createdAt: stamp(one.at), url: `${urlOf(repo, talk)}#discussioncomment-${one.id}`, isAnswer: talk.answer === one.id, viewerDidAuthor: one.by === token.person && !one.isGone, author: one.isGone ? null : actor(one.by),
      replyTo: above ? { __typename: 'DiscussionComment', id: `DC_${above.id}` } : null, discussion: () => node(repo, talk, token),
      replies: (a: object) => pageOf(one.answers.map((each) => commentNode(repo, talk, each, token)), a),
    }
  }
  function node(repo: GithubRepo, talk: Talk, token: GithubToken): Record<string, unknown> {
    const { talks } = repo.code
    const isAnswerable = talks.categories.find(({ name }) => name === talk.category)!.isAnswerable
    return {
      __typename: 'Discussion', id: `D_${talk.id}`, number: talk.number, title: talk.title, body: talk.body, url: urlOf(repo, talk), createdAt: stamp(talk.at), updatedAt: stamp(talk.changedAt), closed: talk.closed !== null, stateReason: talk.closed, locked: talk.isLocked,
      isAnswered: isAnswerable ? talk.answer !== null : null, author: actor(talk.by), category: categoryNode(talks, talk.category), comments: (a: object) => pageOf(talk.comments.map((one) => commentNode(repo, talk, one, token)), a), repository: () => ({ nameWithOwner: pathOf(repo) }),
    }
  }
  const mine = (token: GithubToken) => [...inside.repos.values()].filter((repo) => ofToken(repo, token) && repo.code.talks.isOn)
  const looks = (token: GithubToken) => { if (!mayRead(token)) throw refused(token) }
  function commentAt(id: string, token: GithubToken) {
    for (const repo of mine(token)) for (const talk of repo.code.talks.all) for (const one of said(talk)) if (`DC_${one.id}` === id) return { repo, talk, one }
    return null
  }
  function talkAt(id: string, token: GithubToken) {
    for (const repo of mine(token)) for (const talk of repo.code.talks.all) if (`D_${talk.id}` === id) return { repo, talk }
    throw unknown(id)
  }
  const sorted = (all: readonly Talk[], order?: { field: string; direction: string }) => [...all].sort((a, b) => ((order?.field === 'CREATED_AT' ? a.at - b.at || a.number - b.number : a.changedAt - b.changedAt || a.number - b.number)) * (order?.direction === 'ASC' ? 1 : -1))

  function begin(repo: GithubRepo, { title, body = '', category = 'General', by, at, closed = null, isLocked = false }: Omit<SayTalk, 'by' | 'at'> & { by: GithubPerson; at: number }): Talk {
    const talk: Talk = { id: ++ids, number: repo.next++, title, body, category, by, at, changedAt: at, closed, isLocked, answer: null, comments: [] }
    repo.code.talks.all.push(talk)
    return talk
  }
  function comment(talk: Talk, body: string, by: GithubPerson, at: number, above: TalkComment | null): TalkComment {
    const one: TalkComment = { id: ++ids, body, by, at, isGone: false, answers: [] }
    ;(above ? above.answers : talk.comments).push(one)
    talk.changedAt = Math.max(talk.changedAt, at)
    return one
  }

  /** What a question can ask of a repository. */
  function nodes(repo: GithubRepo, token: GithubToken): Record<string, unknown> {
    const { talks } = repo.code
    return {
      hasDiscussionsEnabled: talks.isOn,
      discussionCategories: (a: object) => { looks(token); return pageOf(talks.categories.map(({ name }) => categoryNode(talks, name)), a) },
      discussions: ({ categoryId, states, answered, orderBy, ...a }: { categoryId?: string | null; states?: string[] | null; answered?: boolean | null; orderBy?: { field: string; direction: string } }) => {
        looks(token)
        const all = talks.all.filter((one) => (categoryId == null || (categoryNode(talks, one.category).id === categoryId)) && (states == null || states.length === 0 || states.includes(one.closed === null ? 'OPEN' : 'CLOSED')) && (answered == null || (one.answer !== null) === answered))
        return pageOf(sorted(all, orderBy).map((one) => node(repo, one, token)), a)
      },
      discussion: ({ number }: { number: number }) => {
        looks(token)
        const one = talks.isOn ? talks.all.find((each) => each.number === number) : undefined
        if (!one) throw refusal('NOT_FOUND', `Could not resolve to a Discussion with the number of ${number}.`)
        return node(repo, one, token)
      },
    }
  }
  /** `search(type: DISCUSSION)`: words and a few conditions. What is newer than some moments is not found. */
  function search(question: string, token: GithubToken): Record<string, unknown>[] {
    looks(token)
    const [words, tests]: [string[], Array<(repo: GithubRepo, one: Talk) => boolean>] = [[], []]
    for (const [, name, value, phrase, word] of question.matchAll(/([a-z][a-z-]*):("[^"]*"|\S+)|"([^"]*)"|(\S+)/gi)) {
      const text = value?.replaceAll('"', '').toLowerCase() ?? ''
      if (name === undefined) words.push(phrase ?? word!)
      else if (name === 'repo') tests.push((repo) => pathOf(repo).toLowerCase() === text)
      else if (name === 'category') tests.push((_, one) => one.category.toLowerCase() === text)
      else if (name === 'is') tests.push((_, one) => ({ open: one.closed === null, closed: one.closed !== null, answered: one.answer !== null, unanswered: one.answer === null })[text] ?? false)
      else if (name === 'updated' && text.startsWith('>=')) tests.push((_, one) => one.changedAt >= Date.parse(text.slice(2).toUpperCase()))
      else if (name !== 'sort') throw new Error(`the made-up GitHub does not play "${name}" in a search of discussions`)
    }
    const flat = (text: string) => ` ${text.toLowerCase().replaceAll(/[^\p{L}\p{N}]+/gu, ' ')} `
    const all = mine(token).flatMap((repo) => repo.code.talks.all.filter((one) => one.at <= now() - inside.searchBehindMs && tests.every((test) => test(repo, one)) && words.every((word) => flat(`${one.title} ${one.body}`).includes(flat(word)))).map((one) => ({ repo, one })))
    return all.sort((a, b) => b.one.changedAt - a.one.changedAt).map(({ repo, one }) => node(repo, one, token))
  }

  function changes(token: GithubToken): Resolvers {
    const who = token.person
    const may = () => { if (!mayWrite(token)) throw refused(token) }
    const textIn = (body: string) => { if (body.trim() === '') throw refusal('UNPROCESSABLE', "Body can't be blank"); if (body.length > MOST_OF_A_TEXT) throw refusal('UNPROCESSABLE', 'Body is too long (maximum is 65536 characters)'); return body }
    const open = (repo: GithubRepo) => { if (repo.code.isArchived) throw refusal('UNPROCESSABLE', 'Repository was archived so is read-only.') }
    return {
      createDiscussion: ({ input }: { input: { repositoryId: string; categoryId: string; title: string; body: string } }) => {
        may()
        const repo = mine(token).find(({ id }) => id === input.repositoryId)
        if (!repo) throw unknown(input.repositoryId)
        open(repo)
        const category = repo.code.talks.categories.find(({ name }) => categoryNode(repo.code.talks, name).id === input.categoryId)
        if (!category) throw unknown(input.categoryId)
        if (category.isAnnouncement && !['MAINTAIN', 'ADMIN'].includes(inside.roleOf(repo, who) ?? '')) throw refusal('FORBIDDEN', `${who.login} does not have permission to create a discussion in this category.`)
        const talk = begin(repo, { title: input.title, body: textIn(input.body), category: category.name, by: who, at: now() })
        wrote(repo, talk, 'made', who)
        return { discussion: node(repo, talk, token) }
      },
      addDiscussionComment: ({ input }: { input: { discussionId: string; body: string; replyToId?: string | null } }) => {
        may()
        const { repo, talk } = talkAt(input.discussionId, token)
        open(repo)
        if (talk.isLocked && !writes(repo, who)) throw refusal('FORBIDDEN', 'Discussion is locked')
        const above = input.replyToId == null ? null : commentAt(input.replyToId, token)
        if (input.replyToId != null && above?.talk !== talk) throw unknown(input.replyToId)
        if (above && !talk.comments.includes(above.one)) throw refusal('UNPROCESSABLE', 'Parent comment is already in a thread, cannot reply to it')
        const one = comment(talk, textIn(input.body), who, now(), above?.one ?? null)
        wrote(repo, talk, above ? `answered ${above.one.id}` : 'comment', who)
        return { comment: commentNode(repo, talk, one, token) }
      },
      deleteDiscussionComment: ({ input }: { input: { id: string } }) => {
        may()
        const found = commentAt(input.id, token)
        if (!found) throw unknown(input.id)
        const { repo, talk, one } = found
        if (one.by !== who && !writes(repo, who)) throw refused(token)
        if (one.answers.length > 0) one.isGone = true
        else for (const all of [talk.comments, ...talk.comments.map(({ answers }) => answers)]) if (all.includes(one)) all.splice(all.indexOf(one), 1)
        wrote(repo, talk, `uncomment ${one.id}`, who)
        return { comment: commentNode(repo, talk, one, token) }
      },
      closeDiscussion: ({ input }: { input: { discussionId: string; reason?: TalkReason | null } }) => {
        may()
        const { repo, talk } = talkAt(input.discussionId, token)
        if (talk.by !== who && !inside.mayTriage(repo, who)) throw refused(token)
        if (talk.closed !== null) throw refusal('UNPROCESSABLE', 'Discussion is already closed')
        talk.closed = input.reason ?? 'RESOLVED'
        wrote(repo, talk, `closed ${talk.closed}`, who)
        return { discussion: node(repo, talk, token) }
      },
      reopenDiscussion: ({ input }: { input: { discussionId: string } }) => {
        may()
        const { repo, talk } = talkAt(input.discussionId, token)
        if (talk.by !== who && !inside.mayTriage(repo, who)) throw refused(token)
        talk.closed = null
        wrote(repo, talk, 'reopened', who)
        return { discussion: node(repo, talk, token) }
      },
    }
  }

  const talkOf = (repo: GithubRepo, number: number): Talk => {
    const talk = repo.code.talks.all.find((one) => one.number === number)
    if (!talk) throw new Error(`there is no discussion ${pathOf(repo)}#${number}`)
    return talk
  }
  return {
    nodes, search, changes, begin, talkOf,
    /** One comment by its global number, or null. */
    node: (id: string, token: GithubToken) => { const found = commentAt(id, token); if (found) looks(token); return found && commentNode(found.repo, found.talk, found.one, token) },
    say(repo: GithubRepo, number: number, body: string, by: GithubPerson, at: number, answers?: number): number {
      const talk = talkOf(repo, number)
      const above = answers === undefined ? null : talk.comments.find(({ id }) => id === answers)
      if (above === undefined) throw new Error(`there is no comment ${answers}`)
      return comment(talk, body, by, at, above).id
    },
  }
}
