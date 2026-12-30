/**
 * Projects of the made-up GitHub (`fake-github-issues.ts`): boards of an organisation or a person, with issues, pull requests and notes in them, and fields.
 *
 * - **Who sees one** stands in the project itself, and not in a repository. An issue in it of a repository that somebody may not see is "redacted".
 * - **A value** is written with the number of its choice, and not with its name. Fields that belong to the issue cannot be written here.
 * - **An issue that is there already** is not put there twice: the answer is the entry that it has.
 *
 * Read on 30 December 2026:
 * https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/using-the-api-to-manage-projects and
 * https://docs.github.com/en/issues/planning-and-tracking-with-projects/customizing-views-in-your-project/filtering-projects. It was not compared with a
 * real one.
 */
import type { GithubInside, GithubIssue, GithubOwner, GithubPerson, GithubToken } from './fake-github-issues.ts'
import { pageOf, refusal, type Resolvers } from './graphql-source.ts'

export type ProjectFieldKind = 'TEXT' | 'NUMBER' | 'DATE' | 'SINGLE_SELECT' | 'ITERATION'
export interface ProjectField {
  name: string
  type: ProjectFieldKind | 'TITLE' | 'ASSIGNEES' | 'LABELS' | 'REPOSITORY'
  options?: string[]
  /** The first day of each, and how many days it has. */
  iterations?: Array<{ title: string; start: string; days: number }>
}
export interface ProjectEntry {
  id: number
  what: GithubIssue | { title: string; body: string }
  isArchived: boolean
  changedAt: number
  /** By the name of the field, as a person sees it. */
  values: Record<string, string | number>
}
export interface GithubProject {
  id: number
  owner: GithubOwner
  number: number
  title: string
  about: string | null
  readme: string
  isPublic: boolean
  isClosed: boolean
  changedAt: number
  fields: ProjectField[]
  entries: ProjectEntry[]
  /** Who can see it, and who can change it. */
  people: Map<string, 'READ' | 'WRITE'>
}
export interface SayProject { title: string; about?: string; readme?: string; isPublic?: boolean; isClosed?: boolean; fields?: ProjectField[]; people?: Record<string, 'READ' | 'WRITE'>; at?: number }

const OWN: ProjectField[] = [{ name: 'Title', type: 'TITLE' }, { name: 'Assignees', type: 'ASSIGNEES' }, { name: 'Labels', type: 'LABELS' }, { name: 'Repository', type: 'REPOSITORY' }]
const DAY = 86_400_000
const isIssue = (what: ProjectEntry['what']): what is GithubIssue => 'number' in what

interface More {
  stamp(at: number): string
  mayRead(token: GithubToken): boolean
  mayWrite(token: GithubToken): boolean
}

export function projectsOfGithub(inside: GithubInside, { stamp, mayRead, mayWrite }: More) {
  const { address, now, pathOf, ofToken, actor } = inside
  const all: GithubProject[] = []
  let ids = 11_000_000
  const refused = (token: GithubToken) => refusal('FORBIDDEN', `Resource not accessible by ${token.isInstalled ? 'integration' : 'personal access token'}`)
  const unknown = (id: string) => refusal('NOT_FOUND', `Could not resolve to a node with the global id of '${id}'`)
  const wrote = (project: GithubProject, said: string, by: GithubPerson) => inside.wrote(`${project.owner.login}/projects/${project.number}`, 'project', said, by.login)
  const roleIn = (project: GithubProject, who: GithubPerson) => project.people.get(who.login.toLowerCase()) ?? (project.isPublic ? 'READ' : null)
  const sees = (project: GithubProject, token: GithubToken) => roleIn(project, token.person) !== null
  const looks = (token: GithubToken) => { if (!mayRead(token)) throw refused(token) }

  const choiceId = (field: ProjectField, name: string) => Buffer.from(`${field.name}/${name}`).toString('hex').slice(-8)
  const today = () => new Date(now()).toISOString().slice(0, 10)
  const isOver = ({ start, days }: { start: string; days: number }) => Date.parse(start) + days * DAY <= Date.parse(today())
  function fieldNode(project: GithubProject, field: ProjectField): Record<string, unknown> {
    const iteration = (one: { title: string; start: string; days: number }) => ({ id: choiceId(field, one.title), title: one.title, startDate: one.start, duration: one.days })
    return {
      __typename: field.type === 'SINGLE_SELECT' ? 'ProjectV2SingleSelectField' : field.type === 'ITERATION' ? 'ProjectV2IterationField' : 'ProjectV2Field', id: `PVTF_${project.id}_${project.fields.indexOf(field)}`, name: field.name, dataType: field.type,
      ...(field.options && { options: field.options.map((name) => ({ id: choiceId(field, name), name })) }),
      ...(field.iterations && { configuration: { iterations: field.iterations.filter((one) => !isOver(one)).map(iteration), completedIterations: field.iterations.filter(isOver).map(iteration) } }),
    }
  }
  const titleOf = ({ what }: ProjectEntry) => what.title
  function valuesOf(project: GithubProject, entry: ProjectEntry): Record<string, unknown>[] {
    const title = project.fields.find(({ type }) => type === 'TITLE')!
    return [{ __typename: 'ProjectV2ItemFieldTextValue', id: `PVTFV_${entry.id}_title`, text: titleOf(entry), field: fieldNode(project, title) }, ...project.fields.flatMap((field) => {
      const value = entry.values[field.name]
      if (value === undefined) return []
      const [kind, said] = ({ TEXT: ['Text', { text: value }], NUMBER: ['Number', { number: value }], DATE: ['Date', { date: value }], SINGLE_SELECT: ['SingleSelect', { name: value }], ITERATION: ['Iteration', { title: value }] } as Record<string, [string, object]>)[field.type]!
      return [{ __typename: `ProjectV2ItemField${kind}Value`, id: `PVTFV_${entry.id}_${field.name}`, field: fieldNode(project, field), ...said }]
    })]
  }
  function entryNode(project: GithubProject, entry: ProjectEntry, token: GithubToken): Record<string, unknown> {
    const { what } = entry
    const isHidden = isIssue(what) && !ofToken(what.repo, token)
    return {
      __typename: 'ProjectV2Item', id: `PVTI_${entry.id}`, type: isHidden ? 'REDACTED' : !isIssue(what) ? 'DRAFT_ISSUE' : what.pull ? 'PULL_REQUEST' : 'ISSUE', isArchived: entry.isArchived, updatedAt: stamp(entry.changedAt), project: () => node(project, token),
      content: isHidden ? null : isIssue(what) ? inside.contentNode(what, token) : { __typename: 'DraftIssue', id: `DI_${entry.id}`, title: what.title, body: what.body, assignees: (a: object) => pageOf([], a) },
      fieldValues: (a: object) => pageOf(isHidden ? [] : valuesOf(project, entry), a),
    }
  }
  /** The language of the filter: `status:"In progress"`, `assignee:mia`, `is:issue`, `no:status`, and words of the title. A comma stands between choices. */
  function filtered(project: GithubProject, question: string): ProjectEntry[] {
    const tests: Array<(one: ProjectEntry) => boolean> = []
    const low = (value: unknown) => String(value).toLowerCase()
    for (const [, minus, name, value, phrase, word] of question.matchAll(/(-?)([\p{L}][\p{L}\p{N}-]*):((?:"[^"]*"|[^\s"])+)|"([^"]*)"|(\S+)/gu)) {
      if (name === undefined) { tests.push((one) => low(titleOf(one)).includes(low(phrase ?? word))); continue }
      const wanted = [...value!.matchAll(/"([^"]*)"|([^,"]+)/g)].map(([, quoted, plain]) => low(quoted ?? plain))
      const field = project.fields.find((one) => low(one.name).replaceAll(' ', '-') === low(name))
      const test = (one: ProjectEntry): boolean => {
        const issue = isIssue(one.what) ? one.what : null
        if (low(name) === 'is') return wanted.some((each) => ({ issue: issue?.pull === false, pr: issue?.pull === true, draft: issue === null, open: issue?.state === 'open', closed: issue?.state === 'closed' })[each] ?? false)
        if (low(name) === 'assignee') return issue?.assignees.some(({ login }) => wanted.includes(low(login))) ?? false
        if (low(name) === 'label') return issue?.labels.some((label) => wanted.includes(low(label))) ?? false
        if (low(name) === 'repo') return issue !== null && wanted.includes(low(pathOf(issue.repo)))
        if (low(name) === 'no') return wanted.some((each) => project.fields.some((other) => low(other.name).replaceAll(' ', '-') === each && one.values[other.name] === undefined))
        if (field === undefined) return false
        const there = one.values[field.name]
        return there !== undefined && wanted.includes(low(there))
      }
      tests.push(minus === '-' ? (one) => !test(one) : test)
    }
    return project.entries.filter((one) => !one.isArchived && tests.every((test) => test(one)))
  }
  function node(project: GithubProject, token: GithubToken): Record<string, unknown> {
    return {
      __typename: 'ProjectV2', id: `PVT_${project.id}`, number: project.number, title: project.title, shortDescription: project.about, readme: project.readme, public: project.isPublic, closed: project.isClosed, updatedAt: stamp(project.changedAt),
      url: `${address}/${project.owner.organisation ? 'orgs' : 'users'}/${project.owner.login}/projects/${project.number}`, owner: { __typename: project.owner.organisation ? 'Organization' : 'User', id: `O_${project.owner.login}`, login: project.owner.login },
      fields: (a: object) => pageOf(project.fields.map((one) => fieldNode(project, one)), a),
      items: ({ query, ...a }: { query?: string | null }) => pageOf(filtered(project, query ?? '').map((one) => entryNode(project, one, token)), a),
    }
  }
  const seen = (token: GithubToken) => all.filter((one) => sees(one, token))

  /** What a question can ask of an organisation or a person. */
  const ofOwner = (owner: GithubOwner, token: GithubToken): Record<string, unknown> => ({
    projectV2: ({ number }: { number: number }) => {
      looks(token)
      const one = seen(token).find((each) => each.owner === owner && each.number === number)
      if (!one) throw refusal('NOT_FOUND', `Could not resolve to a ProjectV2 with the number ${number}.`)
      return node(one, token)
    },
    projectsV2: ({ query, ...a }: { query?: string | null }) => {
      looks(token)
      const words = (query ?? '').toLowerCase().split(/\s+/).filter((one) => one !== '')
      const isWanted = (one: GithubProject) => words.every((word) => (word === 'is:open' ? !one.isClosed : word === 'is:closed' ? one.isClosed : one.title.toLowerCase().includes(word)))
      return pageOf(seen(token).filter((one) => one.owner === owner && isWanted(one)).sort((x, y) => y.changedAt - x.changedAt || y.id - x.id).map((one) => node(one, token)), a)
    },
  })
  /** In which projects an issue is. */
  const ofContent = (issue: GithubIssue, token: GithubToken) => ({ includeArchived = true, ...a }: { includeArchived?: boolean }) => {
    looks(token)
    return pageOf(seen(token).flatMap((project) => project.entries.filter((one) => one.what === issue && (includeArchived || !one.isArchived)).map((one) => entryNode(project, one, token))), a)
  }
  const entryAt = (id: string, token: GithubToken) => {
    for (const project of seen(token)) for (const entry of project.entries) if (`PVTI_${entry.id}` === id) return { project, entry }
    return null
  }

  function changes(token: GithubToken): Resolvers {
    const who = token.person
    function at(id: string): GithubProject {
      if (!mayWrite(token)) throw refused(token)
      const project = seen(token).find((one) => `PVT_${one.id}` === id)
      if (!project) throw unknown(id)
      if (roleIn(project, who) !== 'WRITE') throw refusal('FORBIDDEN', `${who.login} does not have permission to update this project.`)
      return project
    }
    function inIt(project: GithubProject, id: string): ProjectEntry {
      const entry = project.entries.find((one) => `PVTI_${one.id}` === id)
      if (!entry) throw unknown(id)
      return entry
    }
    const fieldAt = (project: GithubProject, id: string): ProjectField => {
      const field = project.fields.find((_, n) => `PVTF_${project.id}_${n}` === id)
      if (!field) throw unknown(id)
      return field
    }
    const touched = (project: GithubProject, entry: ProjectEntry) => { project.changedAt = entry.changedAt = now() }
    return {
      addProjectV2ItemById: ({ input }: { input: { projectId: string; contentId: string } }) => {
        const project = at(input.projectId)
        const what = [...inside.repos.values()].filter((repo) => ofToken(repo, token)).flatMap(({ issues }) => issues).find((one) => `${one.pull ? 'PR' : 'I'}_${one.id}` === input.contentId)
        if (!what) throw unknown(input.contentId)
        const entry = project.entries.find((one) => one.what === what) ?? { id: ++ids, what, isArchived: false, changedAt: now(), values: {} }
        if (!project.entries.includes(entry)) {
          project.entries.push(entry)
          touched(project, entry)
          wrote(project, `+ ${pathOf(what.repo)}#${what.number}`, who)
        }
        return { item: entryNode(project, entry, token) }
      },
      deleteProjectV2Item: ({ input }: { input: { projectId: string; itemId: string } }) => {
        const project = at(input.projectId)
        const entry = inIt(project, input.itemId)
        project.entries.splice(project.entries.indexOf(entry), 1)
        project.changedAt = now()
        wrote(project, `- ${titleOf(entry)}`, who)
        return { deletedItemId: input.itemId }
      },
      updateProjectV2ItemFieldValue: ({ input }: { input: { projectId: string; itemId: string; fieldId: string; value: { text?: string; number?: number; date?: string; singleSelectOptionId?: string; iterationId?: string } } }) => {
        const project = at(input.projectId)
        const [entry, field, { text, number, date, singleSelectOptionId, iterationId }] = [inIt(project, input.itemId), fieldAt(project, input.fieldId), input.value]
        const given = { TEXT: text, NUMBER: number, DATE: date, SINGLE_SELECT: field.options?.find((name) => choiceId(field, name) === singleSelectOptionId), ITERATION: field.iterations?.find(({ title }) => choiceId(field, title) === iterationId)?.title } as Record<string, string | number | undefined>
        if (!Object.hasOwn(given, field.type)) throw refusal('UNPROCESSABLE', `The field of type ${field.type.toLowerCase()} is currently not supported.`)
        if (given[field.type] === undefined) throw refusal('UNPROCESSABLE', `The value does not fit the field ${field.name}.`)
        entry.values[field.name] = given[field.type]!
        touched(project, entry)
        wrote(project, `${titleOf(entry)}: ${field.name} = ${given[field.type]}`, who)
        return { projectV2Item: entryNode(project, entry, token) }
      },
      clearProjectV2ItemFieldValue: ({ input }: { input: { projectId: string; itemId: string; fieldId: string } }) => {
        const project = at(input.projectId)
        const [entry, field] = [inIt(project, input.itemId), fieldAt(project, input.fieldId)]
        delete entry.values[field.name]
        touched(project, entry)
        wrote(project, `${titleOf(entry)}: ${field.name} is empty`, who)
        return { projectV2Item: entryNode(project, entry, token) }
      },
    }
  }

  const projectOf = (owner: string, number: number): GithubProject => {
    const one = all.find((each) => each.owner.login.toLowerCase() === owner.toLowerCase() && each.number === number)
    if (!one) throw new Error(`there is no project ${owner}/${number}`)
    return one
  }
  return {
    ofOwner, ofContent, changes, projectOf, all,
    node: (id: string, token: GithubToken) => { const found = entryAt(id, token); if (found) looks(token); return found && entryNode(found.project, found.entry, token) },
    make(owner: GithubOwner, { title, about, readme = '', isPublic = false, isClosed = false, fields = [], people = {}, at = now() }: SayProject): number {
      const number = Math.max(0, ...all.filter((one) => one.owner === owner).map((one) => one.number)) + 1
      all.push({ id: ++ids, owner, number, title, about: about ?? null, readme, isPublic, isClosed, changedAt: at, fields: [...OWN, ...fields], entries: [], people: new Map(Object.entries(people).map(([login, role]) => [login.toLowerCase(), role])) })
      return number
    },
    /** Puts something there, or changes what is there. Answers the number of the entry. */
    put(project: GithubProject, what: ProjectEntry['what'], values: Record<string, string | number | null> = {}, isArchived?: boolean): string {
      const entry = project.entries.find((one) => one.what === what || (!isIssue(what) && !isIssue(one.what) && one.what.title === what.title)) ?? { id: ++ids, what, isArchived: false, changedAt: now(), values: {} }
      if (!project.entries.includes(entry)) project.entries.push(entry)
      for (const [name, value] of Object.entries(values)) {
        if (!project.fields.some((one) => one.name === name)) throw new Error(`the project has no field ${name}`)
        if (value === null) delete entry.values[name]
        else entry.values[name] = value
      }
      if (isArchived !== undefined) entry.isArchived = isArchived
      project.changedAt = entry.changedAt = now()
      return `PVTI_${entry.id}`
    },
  }
}
