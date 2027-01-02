/**
 * Azure DevOps publishes no description of its REST API in OpenAPI's form outside of GitHub, but a library for Node.js whose types are made from it
 * (`azure-devops-node-api`). Here they become such a description, for the addresses that we ask (`ADDRESSES`), so that `scripts/real-apis.ts` can hold
 * the made-up Azure DevOps against it as it does for the other hosts (#2305).
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Description, Schema } from './real-apis.ts'

const withoutRemarks = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

/** The text between the brace at `start` and its partner. */
function within(text: string, start: number): string {
  let depth = 0
  for (let i = start; i < text.length; i++) {
    if (text[i] === '{') depth++
    else if (text[i] === '}' && --depth === 0) return text.slice(start + 1, i)
  }
  throw new Error('a brace of the types has no partner')
}

/** `a: string; b: { c: number; };` as its two members. */
function membersOf(body: string): string[] {
  const members: string[] = []
  let [depth, from] = [0, 0]
  for (let i = 0; i < body.length; i++) {
    if ('{(<'.includes(body[i]!)) depth++
    else if ('})'.includes(body[i]!) || (body[i] === '>' && body[i - 1] !== '=')) depth--
    else if (body[i] === ';' && depth === 0) {
      members.push(body.slice(from, i).trim())
      from = i + 1
    }
  }
  return members.filter(Boolean)
}

/** The interfaces and enumerations of one file, the names with the file in front: several files have a `Change`. */
export function schemasOf(file: string, text: string, known: ReadonlyMap<string, string>): Record<string, Schema> {
  const schemas: Record<string, Schema> = {}
  const source = withoutRemarks(text)
  const nameOf = (word: string): string => {
    const short = word.split('.').at(-1)!
    return known.has(`${file}.${short}`) && !word.includes('.') ? `${file}.${short}` : (known.get(short) ?? short)
  }
  const typeOf = (written: string): Schema => {
    const type = written.trim()
    if (type.endsWith('[]')) return { type: 'array', items: typeOf(type.slice(0, -2)) }
    if (type.startsWith('{')) return objectOf(within(type, 0))
    if (type === 'string' || type === 'Date') return { type: 'string' }
    if (type === 'number' || type === 'boolean') return { type }
    const word = /^[\w.]+/.exec(type)?.[0] ?? ''
    const name = nameOf(word)
    return known.has(name) ? { $ref: `#/components/schemas/${name}` } : {}
  }
  const objectOf = (body: string): Schema => {
    const properties: Record<string, Schema> = {}
    let others: Schema | undefined
    for (const member of membersOf(body)) {
      const any = /^\[\w+: (?:string|number)\]: ([\s\S]+)$/.exec(member)
      if (any) { others = typeOf(any[1]!); continue }
      const one = /^["']?([\w.$-]+)["']?\??: ([\s\S]+)$/.exec(member)
      if (one) properties[one[1]!] = typeOf(one[2]!)
    }
    return { type: 'object', properties, ...(others ? { additionalProperties: Object.keys(others).length > 0 ? others : true } : {}) }
  }
  for (const found of source.matchAll(/export interface (\w+)(?:<[^>]*>)?(?: extends ([\w., <>]+?))? \{/g)) {
    const own = objectOf(within(source, found.index + found[0].length - 1))
    const above = (found[2] ?? '').split(',').map((word) => word.trim()).filter(Boolean).map((word) => typeOf(word))
    schemas[`${file}.${found[1]}`] = above.length > 0 ? { allOf: [...above, own] } : own
  }
  for (const found of source.matchAll(/export declare enum (\w+) \{/g)) {
    schemas[`${file}.${found[1]}`] = { type: 'string', enum: within(source, found.index + found[0].length - 1).split(',').map((one) => one.split('=')[0]!.trim()).filter(Boolean) }
  }
  return schemas
}

const GIT = '/_apis/git/repositories/{repositoryId}'
const REQUEST = `${GIT}/pullRequests/{pullRequestId}`
/** Method and address, what comes (`…[]`: a list with its `count` and `value`; '': not known), and what is sent. */
const ADDRESSES: ReadonlyArray<readonly ['get' | 'put' | 'post' | 'delete' | 'patch', string, string, string?]> = [
  ['get', '/_apis/connectionData', 'Locations.ConnectionData'],
  ['get', '/_apis/projects', 'Core.TeamProjectReference[]'],
  ['get', '/_apis/projects/{projectId}', 'Core.TeamProject'],
  ['get', '/_apis/git/repositories', 'Git.GitRepository[]'],
  ['get', GIT, 'Git.GitRepository'],
  ['get', `${GIT}/commits`, 'Git.GitCommitRef[]'],
  ['get', `${GIT}/commits/{commitId}`, 'Git.GitCommit'],
  ['get', `${GIT}/commits/{commitId}/statuses`, 'Git.GitStatus[]'],
  ['post', `${GIT}/commits/{commitId}/statuses`, 'Git.GitStatus', 'Git.GitStatus'],
  ['get', `${GIT}/diffs/commits`, 'Git.GitCommitDiffs'],
  ['get', `${GIT}/refs`, 'Git.GitRef[]'],
  ['get', `${GIT}/trees/{sha}`, 'Git.GitTreeRef'],
  ['post', `${GIT}/pushes`, 'Git.GitPush', 'Git.GitPush'],
  ['post', `${GIT}/pullrequestquery`, 'Git.GitPullRequestQuery', 'Git.GitPullRequestQuery'],
  ['get', `${GIT}/pullRequests`, 'Git.GitPullRequest[]'],
  ['post', `${GIT}/pullRequests`, 'Git.GitPullRequest', 'Git.GitPullRequest'],
  ['get', REQUEST, 'Git.GitPullRequest'],
  ['patch', REQUEST, 'Git.GitPullRequest', 'Git.GitPullRequest'],
  ['get', `${REQUEST}/commits`, 'Git.GitCommitRef[]'],
  ['get', `${REQUEST}/iterations`, 'Git.GitPullRequestIteration[]'],
  ['get', `${REQUEST}/iterations/{iterationId}/changes`, 'Git.GitPullRequestIterationChanges'],
  ['get', `${REQUEST}/labels`, 'Core.WebApiTagDefinition[]'],
  ['put', `${REQUEST}/reviewers/{reviewerId}`, 'Git.IdentityRefWithVote', 'Git.IdentityRefWithVote'],
  ['get', `${REQUEST}/statuses`, 'Git.GitPullRequestStatus[]'],
  ['post', `${REQUEST}/statuses`, 'Git.GitPullRequestStatus', 'Git.GitPullRequestStatus'],
  ['get', `${REQUEST}/threads`, 'Git.GitPullRequestCommentThread[]'],
  ['post', `${REQUEST}/threads`, 'Git.GitPullRequestCommentThread', 'Git.GitPullRequestCommentThread'],
  ['patch', `${REQUEST}/threads/{threadId}`, 'Git.GitPullRequestCommentThread', 'Git.GitPullRequestCommentThread'],
  ['post', `${REQUEST}/threads/{threadId}/comments`, 'Git.Comment', 'Git.Comment'],
  ['patch', `${REQUEST}/threads/{threadId}/comments/{commentId}`, 'Git.Comment', 'Git.Comment'],
  ['get', '/_apis/git/policy/configurations', 'Policy.PolicyConfiguration[]'],
  ['get', '/_apis/policy/configurations', 'Policy.PolicyConfiguration[]'],
  ['get', '/_apis/policy/evaluations', 'Policy.PolicyEvaluationRecord[]'],
  ['get', '/_apis/build/builds', 'Build.Build[]'],
  ['get', '/_apis/build/builds/{buildId}', 'Build.Build'],
  ['get', '/_apis/build/builds/{buildId}/timeline', 'Build.Timeline'],
  ['get', '/_apis/pipelines/environments', 'TaskAgent.EnvironmentInstance[]'],
  ['get', '/_apis/pipelines/environments/{environmentId}/environmentdeploymentrecords', 'TaskAgent.EnvironmentDeploymentExecutionRecord[]'],
  ['get', '/_apis/test/runs', 'Test.TestRun[]'],
  ['get', '/_apis/test/runs/{runId}/results', 'Test.TestCaseResult[]'],
  ['get', '/_apis/wit/classificationnodes', 'WorkItemTracking.WorkItemClassificationNode[]'],
  ['get', '/_apis/wit/fields', 'WorkItemTracking.WorkItemField2[]'],
  ['get', '/_apis/wit/workitemrelationtypes', 'WorkItemTracking.WorkItemRelationType[]'],
  ['get', '/_apis/wit/workitemtypes', 'WorkItemTracking.WorkItemType[]'],
  ['get', '/_apis/wit/workitemtypes/{type}/fields', 'WorkItemTracking.WorkItemTypeFieldWithReferences[]'],
  ['get', '/_apis/wit/workitemtypes/{type}/states', 'WorkItemTracking.WorkItemStateColor[]'],
  ['get', '/_apis/wit/workitemtypecategories', 'WorkItemTracking.WorkItemTypeCategory[]'],
  ['post', '/_apis/wit/wiql', 'WorkItemTracking.WorkItemQueryResult', 'WorkItemTracking.Wiql'],
  ['post', '/_apis/wit/workitemsbatch', 'WorkItemTracking.WorkItem[]', 'WorkItemTracking.WorkItemBatchGetRequest'],
  ['get', '/_apis/wit/workitems/{id}', 'WorkItemTracking.WorkItem'],
  ['patch', '/_apis/wit/workitems/{id}', 'WorkItemTracking.WorkItem'],
  ['post', '/_apis/wit/workitems/{type}', 'WorkItemTracking.WorkItem'],
  ['get', '/_apis/wit/workitems/{id}/comments', 'WorkItemTracking.CommentList'],
  ['get', '/_apis/wit/workitems/{id}/updates', 'WorkItemTracking.WorkItemUpdate[]'],
  // the library has no type for what comes here, or a file comes
  ...['/_apis/hooks/subscriptions', '/_apis/security/permissionevaluationbatch', `${GIT}/blobs`, `${REQUEST}/threads/{threadId}/comments/{commentId}/likes`, `${GIT}/refs`].map((path) => ['post', path, ''] as const),
  ...['/_apis/hooks/subscriptions', '/_apis/hooks/subscriptions/{id}', '/_apis/build/builds/{buildId}/logs/{logId}', `${GIT}/blobs/{sha}`, `${GIT}/items`, '/_apis/wit/attachments/{id}', '/_apis/userentitlements/{id}', '/_apis/serviceprincipalentitlements/{id}', '/_apis/wit/workitemtypes/{type}/fields/{field}'].map((path) => ['get', path, ''] as const),
  ['delete', '/_apis/hooks/subscriptions/{id}', ''],
]

/** `folder`: the unpacked library. */
export function describeAzure(folder: string): Description {
  const files = ['interfaces/common', 'interfaces'].flatMap((place) => readdirSync(join(folder, place)).filter((name) => name.endsWith('Interfaces.d.ts'))
    .map((name) => ({ file: name.replace('Interfaces.d.ts', ''), text: readFileSync(join(folder, place, name), 'utf8') })))
  // by its name alone, where a type of another file is meant
  const known = new Map<string, string>()
  for (const { file, text } of files) {
    for (const [, name] of text.matchAll(/export (?:interface|declare enum) (\w+)/g)) {
      if (!known.has(name!)) known.set(name!, `${file}.${name}`)
      known.set(`${file}.${name}`, `${file}.${name}`)
    }
  }
  const schemas = Object.assign({}, ...files.map(({ file, text }) => schemasOf(file, text, known))) as Record<string, Schema>
  const paths: Description['paths'] = {}
  for (const [method, path, comes, goes] of ADDRESSES) {
    const isList = comes.endsWith('[]')
    const of = (name: string): Schema => {
      if (!schemas[name]) throw new Error(`The library of Azure DevOps has no type ${name}`)
      return { $ref: `#/components/schemas/${name}` }
    }
    const schema: Schema = comes === '' ? {} : isList ? { type: 'object', properties: { count: { type: 'integer' }, value: { type: 'array', items: of(comes.slice(0, -2)) }, continuationToken: {} } } : of(comes)
    // Azure takes `pullRequests` and `pullrequests` alike
    ;(paths[path.toLowerCase()] ??= {})[method] = {
      responses: { '2XX': { content: { 'application/json': { schema } } } },
      ...(goes ? { requestBody: { content: { 'application/json': { schema: of(goes) } } } } : {}),
    }
  }
  return { paths, components: { schemas } }
}
