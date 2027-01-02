/** What Slack and Microsoft Teams say of their interfaces, out of the types of their own libraries (scripts/real-types.ts). */
import { join } from 'node:path'
import ts from 'typescript'
import type { Description, Schema } from './real-apis.ts'
import { described, LibraryTypes, type Address } from './real-types.ts'

/** `modules`: where the library stands with what it needs. Each method of Slack is a function of its library: what it takes, and what it gives. */
export function describeSlack(modules: string): Description {
  const methods = join(modules, '@slack/web-api/dist/methods.d.ts')
  const events = join(modules, '@slack/types/dist/events/index.d.ts')
  const types = new LibraryTypes([methods, events])
  const { checker, schemas } = types
  const paths: Description['paths'] = {}
  const walk = (type: ts.Type, above: readonly string[]): void => {
    for (const member of checker.getPropertiesOfType(type)) {
      const own = checker.getTypeOfSymbol(member)
      const name = [...above, member.name]
      const call = own.getCallSignatures()[0]
      if (!call) { if (name.length < 4) walk(own, name); continue }
      if (name.length === 1) continue
      const takes = call.parameters[0] ? types.schemaOf(checker.getNonNullableType(checker.getTypeOfSymbol(call.parameters[0]))) : {}
      const given = checker.getAwaitedType(call.getReturnType())
      const answers = { responses: { 200: { content: { 'application/json': { schema: given ? types.schemaOf(given) : {} } } } } }
      const fields = (way: Schema): string[] => (way.$ref ? fields(schemas[way.$ref.split('/').at(-1)!]!) : way.oneOf ? way.oneOf.flatMap(fields) : Object.keys(way.properties ?? {}))
      paths[`/api/${name.join('.')}`] = {
        get: { ...answers, parameters: [...new Set(fields(takes))].map((field) => ({ name: field, in: 'query' })) },
        post: { ...answers, requestBody: { content: { 'application/json': { schema: takes } } } },
      }
    }
  }
  walk(types.typeOf(methods, 'Methods'), [])
  const sent = new Map<string, ts.Type[]>()
  const event = types.typeOf(events, 'SlackEvent')
  for (const one of event.isUnion() ? event.types : [event]) {
    const kind = one.getProperty('type')
    const word = kind && checker.getTypeOfSymbol(kind)
    if (word?.isStringLiteral()) sent.set(word.value, [...(sent.get(word.value) ?? []), one])
  }
  const webhooks = Object.fromEntries([...sent].map(([kind, ways]) => [kind.replaceAll('_', '-'), { post: { requestBody: { content: { 'application/json': { schema: { oneOf: ways.map((way) => types.schemaOf(way)) } } } } } }]))
  return { paths, components: { schemas }, 'x-webhooks': webhooks }
}

const TALK = '/v3/conversations/{conversationId}'
const TEAMS: readonly Address[] = [
  ['post', '/v3/conversations', 'ConversationResourceResponse', 'ConversationParameters'],
  ['post', `${TALK}/activities`, 'ResourceResponse', 'Activity'],
  ['post', `${TALK}/activities/{activityId}`, 'ResourceResponse', 'Activity'],
  ['put', `${TALK}/activities/{activityId}`, 'ResourceResponse', 'Activity'],
  ['delete', `${TALK}/activities/{activityId}`, ''],
  ['get', `${TALK}/members`, 'TeamsChannelAccount[]'],
  ['get', `${TALK}/members/{memberId}`, 'TeamsChannelAccount'],
  ['get', `${TALK}/pagedmembers`, 'TeamsPagedMembersResult'],
  ['get', '/v3/teams/{teamId}', 'TeamDetails'],
  ['get', '/v3/teams/{teamId}/conversations', 'ConversationList'],
]

/** The service that bots of Teams speak with. */
export function describeTeams(modules: string): Description {
  const file = join(modules, 'botframework-schema/lib/index.d.ts')
  const types = new LibraryTypes([file])
  const schemaOf = (name: string): Schema => {
    const { required: _, ...schema } = types.schemas[types.exported(file, name).$ref!.split('/').at(-1)!]!
    // the library marks as asked for what the service fills in itself
    return schema
  }
  return { ...described(types, TEAMS, schemaOf, (items) => ({ type: 'array', items })), 'x-webhooks': { activity: { post: { requestBody: { content: { 'application/json': { schema: schemaOf('Activity') } } } } } } }
}

const NOTION: readonly Address[] = [
  ['get', '/v1/users/me', 'GetSelfResponse'],
  ['get', '/v1/users', 'ListUsersResponse'],
  ['get', '/v1/users/{user_id}', 'GetUserResponse'],
  ['post', '/v1/search', 'SearchResponse', 'SearchParameters'],
  ['get', '/v1/pages/{page_id}', 'GetPageResponse'],
  ['get', '/v1/pages/{page_id}/markdown', 'GetPageMarkdownResponse'],
  ['get', '/v1/blocks/{block_id}', 'GetBlockResponse'],
  ['get', '/v1/blocks/{block_id}/children', 'ListBlockChildrenResponse'],
  ['get', '/v1/databases/{database_id}', 'GetDatabaseResponse'],
  ['get', '/v1/data_sources/{data_source_id}', 'GetDataSourceResponse'],
  ['post', '/v1/data_sources/{data_source_id}/query', 'QueryDataSourceResponse', 'QueryDataSourceParameters'],
  ['get', '/v1/comments', 'ListCommentsResponse'],
]

export function describeNotion(modules: string): Description {
  const file = join(modules, '@notionhq/client/build/src/api-endpoints.d.ts')
  const types = new LibraryTypes([file])
  return described(types, NOTION, (name) => types.exported(file, name), (items) => ({ type: 'array', items }))
}

const DRIVE = '/drives/{driveId}'
const MESSAGES = '/teams/{teamId}/channels/{channelId}/messages'
const LIST = '/sites/{siteId}/lists/{listId}'
const GRAPH: readonly Address[] = [
  ['get', DRIVE, 'Drive'],
  ['get', `${DRIVE}/root`, 'DriveItem'],
  ['get', `${DRIVE}/root/children`, 'DriveItem[]'],
  ['get', `${DRIVE}/root/delta`, 'DriveItem[]'],
  ['get', `${DRIVE}/root/permissions`, 'Permission[]'],
  ['get', `${DRIVE}/root:/{path}`, 'DriveItem'],
  ['post', `${DRIVE}/root:/{name}:/createUploadSession`, 'UploadSession'],
  ['put', `${DRIVE}/root:/{name}:/content`, 'DriveItem'],
  ['get', `${DRIVE}/items/{itemId}`, 'DriveItem'],
  ['patch', `${DRIVE}/items/{itemId}`, 'DriveItem', 'DriveItem'],
  ['delete', `${DRIVE}/items/{itemId}`, ''],
  ['get', `${DRIVE}/items/{itemId}/children`, 'DriveItem[]'],
  ['get', `${DRIVE}/items/{itemId}/content`, ''],
  ['put', `${DRIVE}/items/{itemId}/content`, 'DriveItem'],
  ['get', `${DRIVE}/items/{itemId}/delta`, 'DriveItem[]'],
  ['get', `${DRIVE}/items/{itemId}/permissions`, 'Permission[]'],
  ['get', `${DRIVE}/items/{itemId}/versions`, 'DriveItemVersion[]'],
  ['get', `${DRIVE}/items/{itemId}/versions/{versionId}/content`, ''],
  ['get', `${DRIVE}/items/{itemId}:/{name}:/content`, ''],
  ['put', `${DRIVE}/items/{itemId}:/{name}:/content`, 'DriveItem'],
  ['post', `${DRIVE}/items/{itemId}:/{name}:/createUploadSession`, 'UploadSession'],
  ['get', '/groups/{groupId}/members', 'User[]'],
  ['get', '/groups/{groupId}/transitiveMembers', 'User[]'],
  ['get', '/groups/{groupId}/transitiveMembers/microsoft.graph.user', 'User[]'],
  ['get', '/me/calendarView', 'Event[]'],
  ['get', '/me/onlineMeetings', 'OnlineMeeting[]'],
  ['get', '/me/onlineMeetings/{meetingId}/transcripts', 'CallTranscript[]'],
  ['get', '/me/onlineMeetings/{meetingId}/transcripts/{transcriptId}/content', ''],
  ['get', '/sites', 'Site[]'],
  ['get', '/sites/{siteId}', 'Site'],
  ['get', '/sites/{host}:/{path}', 'Site'],
  ['get', '/sites/{siteId}/drives', 'Drive[]'],
  ['get', '/sites/{siteId}/drive/root/children', 'DriveItem[]'],
  ['get', '/sites/{siteId}/drive/root/permissions', 'Permission[]'],
  ['post', '/sites/{siteId}/drive/root:/{name}:/createUploadSession', 'UploadSession'],
  ['get', '/sites/{siteId}/lists', 'List[]'],
  ['get', '/sites/{siteId}/pages', 'SitePage[]'],
  ['get', '/sites/{siteId}/pages/{pageId}/microsoft.graph.sitePage', 'SitePage'],
  ['get', '/sites/{siteId}/permissions', 'Permission[]'],
  ['get', `${LIST}/columns`, 'ColumnDefinition[]'],
  ['get', `${LIST}/items`, 'ListItem[]'],
  ['get', `${LIST}/items/delta`, 'ListItem[]'],
  ['get', `${LIST}/items/{itemId}/permissions`, 'Permission[]'],
  ['get', `${LIST}/permissions`, 'Permission[]'],
  ['get', '/teams/{teamId}/channels/{channelId}', 'Channel'],
  ['get', '/teams/{teamId}/channels/{channelId}/allMembers', 'AadUserConversationMember[]'],
  ['get', '/teams/{teamId}/channels/{channelId}/filesFolder', 'DriveItem'],
  ['get', MESSAGES, 'ChatMessage[]'],
  ['get', `${MESSAGES}/{messageId}`, 'ChatMessage'],
  ['get', `${MESSAGES}/{messageId}/replies`, 'ChatMessage[]'],
  ['get', `${MESSAGES}/{messageId}/replies/{replyId}`, 'ChatMessage'],
  ['get', '/users', 'User[]'],
  ['get', '/users/{userId}', 'User'],
  ['get', '/subscriptions', 'Subscription[]'],
  ['post', '/subscriptions', 'Subscription', 'Subscription'],
  ['patch', '/subscriptions/{subscriptionId}', 'Subscription', 'Subscription'],
  ['delete', '/subscriptions/{subscriptionId}', ''],
  ['post', '/search/query', 'SearchResponse[]'],
]

/** Microsoft Graph gives a list as `value`, with a mark for the next page. */
export function describeGraph(modules: string): Description {
  const file = join(modules, '@microsoft/microsoft-graph-types/microsoft-graph.d.ts')
  const types = new LibraryTypes([file])
  return described(types, GRAPH, (name) => types.exported(file, name), (items) => ({ type: 'object', properties: { value: { type: 'array', items } } }))
}

interface Discovered { httpMethod: string; path: string; flatPath?: string; parameters?: Record<string, { type?: string; enum?: string[]; repeated?: boolean; location?: string }>; request?: { $ref: string }; response?: { $ref: string } }
interface Discovery { servicePath: string; parameters?: Discovered['parameters']; schemas: Record<string, Schema>; resources?: Record<string, { methods?: Record<string, Discovered>; resources?: Discovery['resources'] }> }

/** Google describes its interfaces in a form of its own. */
export function describeGoogle(text: string): Description {
  const { servicePath, parameters = {}, schemas, resources = {} } = JSON.parse(text, (key, value: unknown) => (key === '$ref' && typeof value === 'string' ? `#/components/schemas/${value}` : value)) as Discovery
  const paths: Description['paths'] = {}
  const walk = (all: NonNullable<Discovery['resources']>): void => {
    for (const { methods = {}, resources: below } of Object.values(all)) {
      for (const one of Object.values(methods)) {
        const query = Object.entries({ ...parameters, ...one.parameters }).filter(([, { location }]) => location === 'query')
        ;(paths[`/${servicePath}${one.path}`] ??= {})[one.httpMethod.toLowerCase() as 'get'] = {
          parameters: query.map(([name, { type, enum: words, repeated }]) => { const schema: Schema = { ...(type ? { type } : {}), ...(words ? { enum: words } : {}) }; return { name, in: 'query', schema: repeated ? { type: 'array', items: schema } : schema } }),
          ...(one.request ? { requestBody: { content: { 'application/json': { schema: one.request } } } } : {}),
          responses: { 200: one.response ? { content: { 'application/json': { schema: one.response } } } : {} },
        }
      }
      if (below) walk(below)
    }
  }
  walk(resources)
  return { paths, components: { schemas } }
}
