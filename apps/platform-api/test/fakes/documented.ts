/**
 * The answers Microsoft, Atlassian, Figma, Google, Notion and Slack document for the calls the fakes answer (SRC-2.2, #895), with made-up names
 * and ids. `test/fake-documents-shapes.test.ts` compares each fake answer with them: what an example has, the fake's answer
 * has too, with the same kind of value, and it has nothing beside it that the page (or `also`) does not name.
 *
 * Read on 22 December 2026, Figma's, Google's and Notion's (SRC-12, #915) the lists and pages of a site (SRC-14, #917) and
 * Slack's and Teams' (SRC-13, #916) on 23 December, those about meetings (KNW-6, #1945) on the 28th and once more on the 31st (SWI-3, #2273). When a page changes, change the example and the fake together.
 */
export interface Documented {
  name: string
  /** The page the example is from. */
  source: string
  /** Fields of the answer that the example leaves out, and where they are documented: `path: page`. */
  also?: Record<string, string>
  example: unknown
}

const LEARN = 'https://learn.microsoft.com/en-us/graph/api'
const CLOUD_V2 = 'https://developer.atlassian.com/cloud/confluence/rest/v2'
const CLOUD_V1 = 'https://developer.atlassian.com/cloud/confluence/rest/v1'
const ORGANISATIONS = 'https://developer.atlassian.com/cloud/admin/organization/rest'
/** The pages show no example answers: these follow the fields of the OpenAPI file they are made from. */
const DATA_CENTER = 'https://developer.atlassian.com/server/confluence/rest/v10213'

const DRIVE_ITEM = `${LEARN}/resources/driveitem?view=graph-rest-1.0`
const ODATA = 'https://learn.microsoft.com/en-us/graph/paging'
/** "Users, groups, and roles REST API reference", the only page that documents who is in a group of a site. */
const SHAREPOINT_REST = 'https://learn.microsoft.com/en-us/previous-versions/office/developer/sharepoint-rest-reference/dn531432(v=office.15)'
const app = { application: { id: '89ea5c94-7736-4e25-95ad-3fa95f62b66e', displayName: 'Rules reader' } }
const itemFields = (at: string) => Object.fromEntries(['@microsoft.graph.downloadUrl', 'createdBy', 'createdDateTime', 'eTag', 'cTag', 'lastModifiedBy', 'lastModifiedDateTime', 'parentReference', 'webUrl', 'fileSystemInfo', 'size', 'folder', 'file', 'root', 'name'].map((k) => [`${at}${k}`, DRIVE_ITEM]))

const LIST = `${LEARN}/resources/list?view=graph-rest-1.0`
const LIST_ITEM = `${LEARN}/resources/listitem?view=graph-rest-1.0`
const COLUMN = `${LEARN}/resources/columndefinition?view=graph-rest-1.0`
const PAGE = `${LEARN}/resources/basesitepage?view=graph-rest-1.0`
const from = (page: string, ...paths: string[]) => Object.fromEntries(paths.map((path) => [path, page]))
const sitePage = { '@odata.type': '#microsoft.graph.sitePage', '@odata.etag': '"{5FA48F95-2FDF-40E8-A28C-6D0D8345BCD2},8"', eTag: '"{5FA48F95-2FDF-40E8-A28C-6D0D8345BCD2},8"', id: '5fa48f95-2fdf-40e8-a28c-6d0d8345bcd2', lastModifiedDateTime: '2026-04-16T08:37:51Z', name: 'Travel.aspx', webUrl: 'https://fabrikam.sharepoint.com/SitePages/Travel.aspx', title: 'Travel', pageLayout: 'article', showComments: false, showRecommendedPages: false, createdBy: { user: { displayName: 'Mia Member', email: 'mia@fabrikam.test' } }, lastModifiedBy: { user: { displayName: 'Mia Member', email: 'mia@fabrikam.test' } }, parentReference: { siteId: '45bb2a3b-0a4e-46f4-8c68-749c3fea75d3' }, publishingState: { level: 'draft', versionId: '0.4' } }

export const GRAPH_ANSWERS = {
  token: {
    name: 'a token for an app', source: 'https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-client-creds-grant-flow',
    also: { ext_expires_in: 'https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow' },
    example: { token_type: 'Bearer', expires_in: 3599, access_token: 'eyJ0eXAi...' },
  },
  personToken: {
    name: 'a token for a person', source: 'https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow',
    also: { ext_expires_in: 'https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow' },
    example: { access_token: 'eyJ0eXAi...', token_type: 'Bearer', expires_in: 3599, scope: 'https://graph.microsoft.com/mail.read', refresh_token: 'AwABAAAAvPM1...' },
  },
  search: {
    name: 'what a person finds', source: 'https://learn.microsoft.com/en-us/graph/search-concept-files',
    example: { '@odata.context': 'https://graph.microsoft.com/v1.0/$metadata#search', value: [{ searchTerms: ['contoso'], hitsContainers: [{ total: 1, moreResultsAvailable: false, hits: [] }] }] },
  },
  searchHit: {
    name: 'a file or a page that was found', source: 'https://learn.microsoft.com/en-us/graph/search-concept-files',
    example: {
      hitId: '01ALOVTAX7V22IS566BZF35SNCBTKPNQZN', rank: 1, summary: '<c0>Contoso</c0> Detailed Design <ddd/>',
      resource: {
        '@odata.type': '#microsoft.graph.driveItem', createdDateTime: '2019-06-10T06:37:43Z', lastModifiedDateTime: '2019-06-10T06:37:43Z', name: 'designs.docx', webUrl: 'https://contoso.sharepoint.com/sites/contoso-team/contoso-designs.docx',
        createdBy: { user: { displayName: 'Mia Member' } }, lastModifiedBy: { user: { displayName: 'Mia Member' } },
        parentReference: { siteId: 'm365x231305.sharepoint.com,5724d91f-650c-4810-83cc-61a8818917d6,c3ba25dc-2c9f-48cb-83be-74cdf68ea5a0', driveId: 'da61a2b0-4120-4a3f-812b-0fc0d79bf16b', sharepointIds: { listId: 'c61d1892-ca82-4f53-b16f-6bb8a379e2b2', listItemId: '1027', listItemUniqueId: 'E320AFEB-AD73-46A2-83D7-985FAA4B206D' } },
        fileSystemInfo: { createdDateTime: '2019-06-10T06:37:43Z', lastModifiedDateTime: '2019-06-10T06:37:43Z' },
      },
    },
  },
  tokenError: {
    name: 'a refused token', source: 'https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-client-creds-grant-flow',
    example: { error: 'invalid_scope', error_description: "AADSTS70011: The provided value for the input parameter 'scope' is not valid.", error_codes: [70011], timestamp: '2026-01-09 02:02:12Z', trace_id: '0000aaaa-11bb-cccc-dd22-eeeeee333333', correlation_id: 'aaaa0000-bb11-2222-33cc-444444dddddd' },
  },
  site: {
    name: 'a site by its path', source: `${LEARN}/site-get?view=graph-rest-1.0`,
    also: { '@odata.context': ODATA, siteCollection: `${LEARN}/resources/site?view=graph-rest-1.0`, root: `${LEARN}/resources/site?view=graph-rest-1.0` },
    example: { id: 'fabrikam.sharepoint.com,2C712604-1370-44E7-A1F5-426573FDA80A,2D2244C3-251A-49EA-93A8-39E1C3A060FE', isPersonalSite: false, displayName: 'Finance', name: 'finance', createdDateTime: '2026-05-09T20:56:00Z', lastModifiedDateTime: '2026-05-09T20:56:01Z', webUrl: 'https://fabrikam.sharepoint.com/sites/finance' },
  },
  sitePermissions: {
    name: 'who has a role on a site', source: `${LEARN}/site-list-permissions?view=graph-rest-1.0`,
    also: { '@odata.context': ODATA },
    example: { value: [{ id: '1', roles: ['read'], grantedToIdentities: [app], grantedToIdentitiesV2: [app] }] },
  },
  drives: {
    name: "a site's libraries", source: `${LEARN}/drive-list?view=graph-rest-1.0`,
    also: { 'value.lastModifiedBy.user.email': `${LEARN}/drive-list?view=graph-rest-1.0`, 'value.owner.group': `${LEARN}/resources/drive?view=graph-rest-1.0` },
    example: { '@odata.context': 'https://graph.microsoft.com/v1.0/$metadata#drives', value: [{ createdDateTime: '2026-07-27T02:41:36Z', description: '', id: 'b!-RIj2DuyvEyV1T4NlOaMHk8XkS_I8MdFlUCq1BlcjgmhRfAj3-Z8RY2VpuvV_tpd', lastModifiedDateTime: '2026-03-27T07:34:38Z', name: 'Documents', webUrl: 'https://fabrikam.sharepoint.com/sites/finance/Documents', driveType: 'documentLibrary', createdBy: { user: { displayName: 'System Account' } }, lastModifiedBy: { user: { id: '48d31887-5fad-4d73-a9f5-3c356e68a038', displayName: 'Mia Member' } }, owner: {}, quota: { deleted: 0, remaining: 1_099_217_021_300, state: 'normal', total: 1_099_511_627_776, used: 294_606_476 } }] },
  },
  children: {
    name: 'what is in a folder', source: `${LEARN}/driveitem-list-children?view=graph-rest-1.0`,
    also: { '@odata.context': ODATA, 'value.id': DRIVE_ITEM, ...itemFields('value.') },
    example: { value: [{ name: 'Rates.xlsx', size: 2048, file: {} }], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/...' },
  },
  delta: {
    name: 'what changed, with another page', source: `${LEARN}/driveitem-delta?view=graph-rest-1.0`,
    also: { '@odata.context': ODATA, ...itemFields('value.') },
    // no `cTag` and no `parentReference.path`: the page says that the change list leaves them out in SharePoint
    example: { value: [{ id: '0123456789abc', name: 'Rules', folder: {} }], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/drives/b!abc/root/delta?token=1230919asd190410jlka' },
  },
  deltaEnd: {
    name: 'what changed, the last page', source: `${LEARN}/driveitem-delta?view=graph-rest-1.0`,
    also: { '@odata.context': ODATA, 'value.parentReference': DRIVE_ITEM, 'value.size': DRIVE_ITEM, 'value.deleted.state': `${LEARN}/resources/deleted?view=graph-rest-1.0` },
    // the example has a name; the page's table says that OneDrive for Business and SharePoint leave it out
    example: { value: [{ id: '2353010204ddgg', file: {}, deleted: {} }], '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/drives/b!abc/root/delta?token=1230919asd190410jlka' },
  },
  uploaded: {
    name: 'a file whose content was replaced', source: `${LEARN}/driveitem-put-content?view=graph-rest-1.0`,
    also: { '@odata.context': ODATA, ...itemFields('') },
    example: { id: '0123456789abc', name: 'Rates.xlsx', size: 2048, file: {} },
  },
  nameTaken: { name: 'an upload under a name that is there', source: 'https://learn.microsoft.com/en-us/graph/errors', example: { error: { code: 'nameAlreadyExists', message: 'The specified item name already exists.', innerError: { date: '2026-01-09T02:02:12', 'request-id': '0000aaaa', 'client-request-id': '0000aaaa' } } } },
  versions: {
    name: "a file's versions, newest first", source: `${LEARN}/driveitem-list-versions?view=graph-rest-1.0`,
    also: { '@odata.context': ODATA, 'value.lastModifiedBy.user.email': `${LEARN}/drive-list?view=graph-rest-1.0` },
    example: { value: [{ id: '3.0', lastModifiedBy: { user: { id: 'CE251278-EF9E-4FE5-833C-1D89EEAE68E0', displayName: 'Mia Member' } }, lastModifiedDateTime: '2026-09-14T12:34:53.912Z', size: 123 }] },
  },
  publication: {
    name: 'the published state of a file', source: `${LEARN}/resources/publicationfacet?view=graph-rest-1.0`,
    also: { '@odata.context': ODATA, id: DRIVE_ITEM },
    example: { publication: { level: 'published', versionId: '1.0' } },
  },
  notebook: {
    name: 'a notebook of OneNote', source: `${LEARN}/resources/package?view=graph-rest-1.0`,
    also: { '@odata.context': ODATA, id: DRIVE_ITEM },
    example: { package: { type: 'oneNote' } },
  },
  shortcut: {
    name: 'a shortcut to another library', source: `${LEARN}/resources/remoteitem?view=graph-rest-1.0`,
    also: { '@odata.context': ODATA, id: DRIVE_ITEM },
    example: { remoteItem: { id: '1312abc!1231', name: 'Shared folder', folder: { childCount: 2 }, parentReference: { driveId: '1312def', driveType: 'documentLibrary' } } },
  },
  lists: {
    name: 'the lists of a site', source: `${LEARN}/list-list?view=graph-rest-1.0`,
    also: { ...from(ODATA, '@odata.context', 'value.@odata.etag'), ...from(LIST, 'value.displayName', 'value.description', 'value.webUrl', 'value.eTag', 'value.list.contentTypesEnabled') },
    example: { value: [{ id: 'b57af081-936c-4803-a120-d94887b03864', name: 'Countries', createdDateTime: '2026-08-30T08:32:00Z', lastModifiedDateTime: '2026-08-30T08:32:00Z', list: { hidden: false, template: 'genericList' } }] },
  },
  listColumns: {
    name: 'the columns of a list', source: `${LEARN}/list-list-columns?view=graph-rest-1.0`,
    also: { '@odata.context': ODATA, ...from(COLUMN, 'value.columnGroup', 'value.enforceUniqueValues', 'value.hidden') },
    example: { value: [{ description: '', displayName: 'Title', id: '99ddcf45-e2f7-4f17-82b0-6fba34445103', indexed: false, name: 'Title', readOnly: false, required: false, text: { allowMultipleLines: false, appendChangesToExistingText: false, linesForEditing: 0, maxLength: 255 } }] },
  },
  listItems: {
    name: 'the rows of a list with some of their columns', source: `${LEARN}/listitem-list?view=graph-rest-1.0`,
    also: from(ODATA, '@odata.context', 'value.@odata.etag', 'value.fields.@odata.etag'),
    example: { value: [{ id: '2', fields: { Name: 'Gadget', Color: 'Red', Quantity: 503 } }] },
  },
  listDelta: {
    name: 'the rows of a list that changed, with another page', source: `${LEARN}/listitem-delta?view=graph-rest-1.0`,
    also: { ...from(ODATA, '@odata.context', 'value.@odata.etag'), 'value.createdBy': LIST_ITEM, 'value.lastModifiedBy': LIST_ITEM },
    example: { value: [{ createdDateTime: '2026-06-02T22:46:58Z', eTag: '"{12AD05BB-59B8-43AA-9456-77C44E9BC066},756"', id: '1', lastModifiedDateTime: '2026-10-14T23:27:27Z', webUrl: 'http://fabrikam.sharepoint.com/Lists/Countries/1_.000', createdBy: { user: { displayName: 'Mia Member' } }, parentReference: { siteId: '12AD05BB-59B8-43AA-9456-77C44E9BC066' }, contentType: { id: '0x00123456789abc', name: 'Folder' } }], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/sites/fabrikam.sharepoint.com,2C712604,2D2244C3/lists/22e03ef3-6ef4-424d-a1d3-92a337807c30/items/delta?token=1230919asd190410jlka' },
  },
  listDeltaGone: {
    name: 'a row of a list that is gone, on the last page', source: `${LEARN}/listitem-delta?view=graph-rest-1.0`,
    also: { '@odata.context': ODATA },
    example: { value: [{ id: '3', parentReference: { siteId: '12AD05BB-59B8-43AA-9456-77C44E9BC066' }, contentType: { id: '0x00123456789abc', name: 'Document' }, deleted: { state: 'deleted' } }], '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/sites/fabrikam.sharepoint.com,2C712604,2D2244C3/lists/22e03ef3-6ef4-424d-a1d3-92a337807c30/items/delta?token=1230919asd190410jlka' },
  },
  pages: {
    name: 'the pages of a site', source: `${LEARN}/basesitepage-list?view=graph-rest-1.0`,
    also: { '@odata.context': ODATA, 'value.createdDateTime': PAGE, ...from(DRIVE_ITEM, 'value.createdBy.user.id', 'value.lastModifiedBy.user.id') },
    example: { value: [sitePage] },
  },
  pageContent: {
    name: 'a page with its sections and web parts', source: `${LEARN}/sitepage-get?view=graph-rest-1.0`,
    also: { ...from(ODATA, '@odata.context'), createdDateTime: PAGE, ...from(DRIVE_ITEM, 'createdBy.user.id', 'lastModifiedBy.user.id') },
    example: { ...sitePage, canvasLayout: { horizontalSections: [{ layout: 'oneColumn', id: '1', emphasis: 'neutral', columns: [{ id: '1', width: 12, webparts: [{ '@odata.type': '#oneDrive.textWebPart', id: 'f6d0ef70-c977-45e4-ae4b-4676a30d5aab', innerHtml: '<h1>sample content</h1>' }] }] }] } },
  },
  webPart: {
    name: 'a web part that is no text', source: `${LEARN}/resources/standardwebpart?view=graph-rest-1.0`,
    also: from(`${LEARN}/resources/webpartdata?view=graph-rest-1.0`, 'data'),
    example: { '@odata.type': '#microsoft.graph.standardWebPart', id: 'string (identifier)', webPartType: 'string', data: { title: 'string' } },
  },
  permissionPerson: {
    name: 'a permission of a person, from a folder above', source: `${LEARN}/driveitem-list-permissions?view=graph-rest-1.0`,
    also: { 'grantedToV2.user.email': `${LEARN}/resources/sharepointidentityset?view=graph-rest-1.0`, 'grantedTo.user.email': `${LEARN}/resources/sharepointidentityset?view=graph-rest-1.0`, 'grantedToV2.siteUser.email': `${LEARN}/resources/sharepointidentity?view=graph-rest-1.0` },
    example: { id: '2', roles: ['write'], grantedTo: { user: { id: '5D33DD65C6932946', displayName: 'Eddie Editor' } }, grantedToV2: { user: { id: '5D33DD65C6932946', displayName: 'Eddie Editor' }, siteUser: { id: '1', displayName: 'Eddie Editor', loginName: 'Eddie Editor' } }, inheritedFrom: { driveId: '1234567890ABD', id: '1234567890ABC!123', path: '/drive/root:/Documents' } },
  },
  permissionLink: {
    name: 'a link for named people', source: `${LEARN}/resources/permission?view=graph-rest-1.0`,
    also: { 'link.scope': `${LEARN}/resources/sharinglink?view=graph-rest-1.0`, 'link.type': `${LEARN}/resources/sharinglink?view=graph-rest-1.0`, 'link.preventsDownload': `${LEARN}/resources/sharinglink?view=graph-rest-1.0`, hasPassword: `${LEARN}/resources/permission?view=graph-rest-1.0`, 'grantedToIdentities.user.email': `${LEARN}/resources/sharepointidentityset?view=graph-rest-1.0`, 'grantedToIdentitiesV2.user.email': `${LEARN}/resources/sharepointidentityset?view=graph-rest-1.0`, 'grantedToIdentitiesV2.siteUser.email': `${LEARN}/resources/sharepointidentity?view=graph-rest-1.0` },
    example: { id: '3', grantedToIdentities: [{ user: { id: '35fij1974gb8832', displayName: 'Mia Member' } }], grantedToIdentitiesV2: [{ user: { id: '35fij1974gb8832', displayName: 'Mia Member' }, siteUser: { id: '1', displayName: 'Mia Member', loginName: 'Mia Member' } }], roles: ['write'], link: { webUrl: 'https://fabrikam.sharepoint.com/:w:/t/design/a577ghg9hgh737613bmbjf839026561fmzhsr85ng9f3hjck2t5s' }, shareId: '!LKj1lkdlals90j1nlkascl' },
  },
  permissionSiteGroup: {
    name: 'a permission of a group that only the site knows', source: `${LEARN}/resources/sharepointidentityset?view=graph-rest-1.0`,
    also: Object.fromEntries(['id', 'roles', 'inheritedFrom', 'grantedTo'].map((k) => [k, `${LEARN}/resources/permission?view=graph-rest-1.0`])),
    example: { grantedToV2: { siteGroup: { id: '5', displayName: 'Finance Members', loginName: 'Finance Members' } } },
  },
  /** SharePoint's own REST service, asked with `odata=nometadata`: the example's fields without its metadata. */
  siteGroupUsers: {
    name: 'the people and groups in a group of a site', source: SHAREPOINT_REST,
    example: { value: [{ Id: 16, IsHiddenInUI: false, LoginName: 'i:0#.f|membership|mia@fabrikam.test', Title: 'Mia Member', PrincipalType: 1, Email: 'mia@fabrikam.test', IsSiteAdmin: false, UserId: { NameId: '10032006dd2d', NameIdIssuer: 'urn:federation:microsoftonline' } }] },
  },
  groupMembersLimited: {
    name: 'the members of a group, for an app that may not read people', source: 'https://learn.microsoft.com/en-us/graph/permissions-overview',
    also: { '@odata.context': ODATA, 'value.displayName': `${LEARN}/resources/user?view=graph-rest-1.0`, 'value.mail': `${LEARN}/resources/user?view=graph-rest-1.0`, 'value.userPrincipalName': `${LEARN}/resources/user?view=graph-rest-1.0`, 'value.userType': `${LEARN}/resources/user?view=graph-rest-1.0` },
    example: { value: [{ '@odata.type': '#microsoft.graph.user', id: '11111111-2222-3333-4444-555555555555' }] },
  },
  groupMembers: {
    name: 'the members of a group, also of groups in it', source: `${LEARN}/group-list-transitivemembers?view=graph-rest-1.0`,
    also: { '@odata.context': ODATA, 'value.displayName': `${LEARN}/resources/user?view=graph-rest-1.0`, 'value.userPrincipalName': `${LEARN}/resources/user?view=graph-rest-1.0`, 'value.userType': `${LEARN}/resources/user?view=graph-rest-1.0` },
    example: { value: [{ '@odata.type': '#microsoft.graph.user', id: '11111111-2222-3333-4444-555555555555', mail: 'mia@fabrikam.test' }] },
  },
  groupMembersDirect: {
    name: 'the members of a group, people and groups', source: `${LEARN}/group-list-members?view=graph-rest-1.0`,
    also: { 'value.@odata.type': `${LEARN}/group-list-transitivemembers?view=graph-rest-1.0`, 'value.displayName': `${LEARN}/resources/user?view=graph-rest-1.0`, 'value.userPrincipalName': `${LEARN}/resources/user?view=graph-rest-1.0`, 'value.userType': `${LEARN}/resources/user?view=graph-rest-1.0` },
    example: { '@odata.context': 'https://graph.microsoft.com/v1.0/$metadata#directoryObjects', value: [{ id: '11111111-2222-3333-4444-555555555555', mail: 'mia@fabrikam.test' }] },
  },
  users: {
    name: 'the people of a company, with the properties that are asked for', source: `${LEARN}/user-list?view=graph-rest-1.0`, also: { 'value.@odata.type': `${LEARN}/group-list-transitivemembers?view=graph-rest-1.0`, 'value.userType': `${LEARN}/resources/user?view=graph-rest-1.0` },
    example: { '@odata.context': 'https://graph.microsoft.com/v1.0/$metadata#users', value: [{ id: '6ea91a8d-e32e-41a1-b7bd-d2d185eed0e0', displayName: 'Mia', mail: 'mia@fabrikam.test', userPrincipalName: 'mia@fabrikam.test' }] },
  },
  error: {
    name: 'an error', source: 'https://learn.microsoft.com/en-us/graph/errors',
    also: { 'error.innerError.client-request-id': 'https://learn.microsoft.com/en-us/graph/errors' },
    example: { error: { code: 'badRequest', message: 'Uploaded fragment overlaps with existing data.', innerError: { 'request-id': 'request-id', date: 'date-time' } } },
  },
  throttled: {
    name: 'asked to wait (429)', source: 'https://learn.microsoft.com/en-us/graph/throttling',
    example: { error: { code: 'TooManyRequests', innerError: { code: '429', date: '2026-08-18T12:51:51', message: 'Please retry after', 'request-id': '94fb3b52-452a-4535-a601-69e0a90e3aa2', status: '429' }, message: 'Please retry again later.' } },
  },
} satisfies Record<string, Documented>

const versionV2 = { createdAt: '2026-01-09T02:02:12.000Z', message: '', number: 2, minorEdit: false, authorId: '712020:0000aaaa' }
const pageV2 = { id: '65600', status: 'current', title: 'Refunds', spaceId: '65568', parentId: '65536', parentType: 'page', position: 0, authorId: '712020:0000aaaa', ownerId: '712020:0000aaaa', lastOwnerId: null, createdAt: '2026-01-09T02:02:12.000Z', version: versionV2, body: { storage: { representation: 'storage', value: '<p>…</p>' } }, _links: { webui: '/spaces/RULES/pages/65600/Refunds', editui: '/pages/resumedraft.action?draftId=65600', tinyui: '/x/abc' } }
const listLinks = { next: '/wiki/api/v2/spaces?limit=1&cursor=abc', base: 'https://fabrikam.atlassian.net/wiki' }
const lastLinks = { base: 'https://fabrikam.atlassian.net/wiki' }
const picture = { path: '/wiki/default.svg', width: 48, height: 48, isDefault: true }
const personV1 = { type: 'known', accountId: '712020:0000aaaa', accountType: 'atlassian', email: 'mia@fabrikam.test', publicName: 'Mia', profilePicture: picture, displayName: 'Mia', isExternalCollaborator: false, _expandable: { operations: '', personalSpace: '' }, _links: {} }
const SELF = { self: `${CLOUD_V1}/intro/` }

export const CLOUD_ANSWERS = {
  spaces: {
    name: 'the spaces, with another page', source: `${CLOUD_V2}/api-group-space/#api-spaces-get`,
    example: { results: [{ id: '65568', key: 'RULES', name: 'Rules', type: 'global', status: 'current', authorId: '712020:0000aaaa', spaceOwnerId: '712020:0000aaaa', currentActiveAlias: 'RULES', createdAt: '2026-01-09T02:02:12.000Z', homepageId: '65600', description: null, icon: null, _links: { webui: '/spaces/RULES' } }], _links: listLinks },
  },
  pages: { name: "a space's pages", source: `${CLOUD_V2}/api-group-page/#api-spaces-id-pages-get`, example: { results: [pageV2], _links: lastLinks } },
  page: {
    name: 'one page, with its labels', source: `${CLOUD_V2}/api-group-page/#api-pages-id-get`, also: { '_links.webui': `${CLOUD_V2}/api-group-page/#api-pages-id-get`, '_links.editui': `${CLOUD_V2}/api-group-page/#api-pages-id-get`, '_links.tinyui': `${CLOUD_V2}/api-group-page/#api-pages-id-get` },
    example: { ...pageV2, labels: { results: [{ id: '65632', name: 'approved', prefix: 'global' }], meta: { hasMore: false, cursor: '' }, _links: { self: 'https://…' } }, _links: { base: 'https://fabrikam.atlassian.net/wiki' } },
  },
  descendants: { name: 'the pages below a page', source: `${CLOUD_V2}/api-group-descendants/#api-pages-id-descendants-get`, example: { results: [{ id: '65600', status: 'current', title: 'Refunds', type: 'page', parentId: '65568', depth: 1, childPosition: 0 }], _links: lastLinks } },
  attachments: {
    name: "a page's attachments", source: `${CLOUD_V2}/api-group-attachment/#api-pages-id-attachments-get`,
    example: { results: [{ id: 'att65632', status: 'current', title: 'rates.xlsx', createdAt: '2026-01-09T02:02:12.000Z', pageId: '65600', mediaType: 'application/pdf', mediaTypeDescription: 'File', comment: '', fileId: '0000aaaa', fileSize: 12, webuiLink: '/pages/viewpageattachments.action', downloadLink: '/download/attachments/65600/rates.xlsx', version: versionV2, _links: { webui: '/pages/viewpageattachments.action', download: '/download/attachments/65600/rates.xlsx' } }], _links: lastLinks },
  },
  labels: { name: 'the pages with a label', source: `${CLOUD_V2}/api-group-label/#api-labels-get`, example: { results: [{ id: '65632', name: 'approved', prefix: 'global' }], _links: lastLinks } },
  pagePermissions: { name: "a page's own restrictions", source: `${CLOUD_V2}/api-group-content-permissions/#api-pages-id-permissions-get`, example: { results: [{ operation: 'read', principal: { principalType: 'user', principalId: '712020:0000aaaa' }, createdAt: '2026-01-09T02:02:12.000Z', createdBy: '712020:0000aaaa', createdByAaid: '712020:0000aaaa' }], _links: lastLinks } },
  restrictionState: { name: 'whether a page is restricted', source: `${CLOUD_V2}/api-group-content-permissions/`, example: { state: 'VIEW_RESTRICTED' } },
  spacePermissions: { name: 'who may read a space', source: `${CLOUD_V2}/api-group-space-permissions/#api-spaces-id-permissions-get`, example: { results: [{ id: '1', principal: { type: 'user', id: '712020:0000aaaa' }, operation: { key: 'read', targetType: 'space' } }], _links: lastLinks } },
  spaceOperations: { name: 'what the account may do in a space', source: `${CLOUD_V2}/api-group-operation/#api-spaces-id-operations-get`, example: { operations: [{ operation: 'create', targetType: 'page' }] } },
  attached: {
    name: 'a file that was attached', source: `${CLOUD_V1}/api-group-content---attachments/#api-wiki-rest-api-content-id-child-attachment-put`,
    also: Object.fromEntries(['version', 'metadata', 'extensions', '_links', '_expandable'].map((k) => [`results.${k}`, `${CLOUD_V1}/api-group-content---attachments/#api-wiki-rest-api-content-id-child-attachment-put`])),
    example: { results: [{ id: 'att65632', type: 'attachment', status: 'current', title: 'rates.xlsx' }], start: 0, limit: 25, size: 1, _links: { base: 'https://…', context: '/wiki' } },
  },
  roleAssignments: { name: 'the roles on a space, anonymous access among them', source: `${CLOUD_V2}/api-group-space-roles/#api-spaces-id-role-assignments-get`, example: { results: [{ principal: { principalType: 'ACCESS_CLASS', principalId: 'anonymous-users' }, roleId: '0000aaaa' }], _links: lastLinks } },
  errorV2: { name: 'an error of version 2', source: `${CLOUD_V2}/api-group-content-permissions/#api-pages-id-permissions-get`, example: { errors: [{ status: 404, code: 'NOT_FOUND', title: 'Not Found', detail: null }] } },
  people: { name: 'people by their ids', source: `${CLOUD_V2}/api-group-user/#api-users-bulk-post`, example: { results: [{ displayName: 'Mia', timeZone: 'Europe/Berlin', personalSpaceId: null, isExternalCollaborator: false, accountStatus: 'active', accountId: '712020:0000aaaa', email: '', accountType: 'atlassian', publicName: 'Mia', profilePicture: { path: '/wiki/default.svg', isDefault: true } }], _links: lastLinks } },
  organisations: { name: 'the organisation of a key', source: `${ORGANISATIONS}/api-group-orgs/#api-v1-orgs-get`, example: { data: [{ id: '0000aaaa', type: 'orgs', attributes: { name: 'Fabrikam' }, links: { self: 'https://…' } }], links: { self: 'https://…' } } },
  directoryPeople: { name: "an organisation's people with their addresses", source: `${ORGANISATIONS}/api-group-users/#api-v2-orgs-orgid-directories-directoryid-users-search-post`, example: { data: [{ accountId: '712020:0000aaaa', accountType: 'atlassian', status: 'active', accountStatus: 'active', membershipStatus: 'active', addedToOrg: '2026-01-01T00:00:00.000Z', name: 'Mia', nickname: 'Mia', email: 'mia@fabrikam.test', emailVerified: true, claimStatus: 'managed' }], links: { next: 'abc' } } },
  currentUser: { name: "the token's account", source: `${CLOUD_V1}/api-group-users/#api-wiki-rest-api-user-current-get`, also: { '_links.self': SELF.self }, example: personV1 },
  groupMembers: { name: 'the members of a group', source: `${CLOUD_V1}/api-group-group/#api-wiki-rest-api-group-groupid-membersbygroupid-get`, also: { '_links.self': SELF.self, '_links.base': SELF.self, '_links.context': SELF.self, 'results._links.self': SELF.self }, example: { results: [personV1], start: 0, limit: 200, size: 1, _links: {} } },
  searchUsers: {
    name: 'a search for people', source: `${CLOUD_V1}/api-group-search/#api-wiki-rest-api-search-user-get`, also: { 'results.user._links.self': SELF.self, 'results.user._links': SELF.self },
    example: {
      results: [{ user: personV1, title: 'Mia', excerpt: '', url: '/people/712020:0000aaaa', breadcrumbs: [], entityType: 'user', iconCssClass: 'aui-icon content-type-profile', lastModified: '2026-01-09T02:02:12.000Z', score: 0 }],
      start: 0, limit: 25, size: 1, totalSize: 1, cqlQuery: 'type=user', searchDuration: 5, _links: { base: 'https://…', context: '/wiki', next: '/rest/api/search/user?cql=type=user&limit=25&start=25', self: 'https://…' },
    },
  },
  search: {
    name: 'a search', source: `${CLOUD_V1}/api-group-content/#api-wiki-rest-api-content-search-get`,
    also: Object.fromEntries(['space', 'version', 'extensions', '_expandable', '_links.webui', '_links.edit', '_links.tinyui', '_links.self'].map((k) => [`results.${k}`, `${CLOUD_V1}/api-group-content/`])),
    example: { results: [{ id: '65600', type: 'page', status: 'current', title: 'Refunds', _links: {} }], start: 0, limit: 25, size: 1, _links: { base: 'https://…', context: '/wiki', next: '/rest/api/content/search?cql=type=page&limit=25&cursor=abc', self: 'https://…' } },
  },
} satisfies Record<string, Documented>

const personDc = { type: 'known', displayName: 'Mia', profilePicture: picture, _links: { self: 'https://…' }, _expandable: {} }
const personDcAlso = (at: string) => ({ [`${at}username`]: 'https://docs.atlassian.com/ConfluenceServer/rest/7.19.18/', [`${at}userKey`]: 'https://docs.atlassian.com/ConfluenceServer/rest/7.19.18/', [`${at}_expandable.status`]: `${DATA_CENTER}/api-group-user/` })
const contentDc = { id: '65600', type: 'page', status: 'current', title: 'Refunds' }
/** The older reference has the fields of `_links`, `_expandable` and `extensions`, which the OpenAPI file calls `links`. */
const EXAMPLES = 'https://developer.atlassian.com/server/confluence/confluence-rest-api-examples/'
const contentDcAlso = (at: string) => Object.fromEntries(['extensions', '_links', '_expandable'].map((k) => [`${at}${k}`, EXAMPLES]))
const dcLinks = { base: 'https://…', context: '', self: 'https://…' }

export const DATA_CENTER_ANSWERS = {
  spaces: {
    name: 'the spaces, with another page', source: `${DATA_CENTER}/api-group-space/`,
    also: { 'results._links': EXAMPLES, 'results._expandable': EXAMPLES },
    example: { results: [{ id: 65_568, key: 'RULES', name: 'Rules', status: 'current', type: 'global' }], start: 0, limit: 1, size: 1, _links: { ...dcLinks, next: '/rest/api/space?limit=1&start=1' } },
  },
  spacesWithHomepage: {
    name: 'the spaces with their first page', source: `${DATA_CENTER}/api-group-space/`,
    also: { 'results._links': EXAMPLES, 'results._expandable': EXAMPLES, ...contentDcAlso('results.homepage.') },
    example: { results: [{ id: 65_568, key: 'RULES', name: 'Rules', status: 'current', type: 'global', homepage: contentDc }], start: 0, limit: 1, size: 1, _links: { ...dcLinks, next: '/rest/api/space?limit=1&start=1' } },
  },
  attached: {
    name: 'a file that was attached', source: EXAMPLES,
    also: { ...contentDcAlso('results.'), 'results.version': EXAMPLES, 'results.metadata': EXAMPLES },
    example: { results: [{ id: 'att65632', type: 'attachment', status: 'current', title: 'rates.xlsx' }], start: 0, limit: 25, size: 1, _links: { base: 'https://…', context: '' } },
  },
  pages: { name: "a space's pages", source: `${DATA_CENTER}/api-group-space/`, also: contentDcAlso('results.'), example: { results: [contentDc], start: 0, limit: 25, size: 1, _links: dcLinks } },
  page: {
    name: 'one page with its text, place and version', source: EXAMPLES,
    also: { ...contentDcAlso(''), ...personDcAlso('version.by.'), 'space._links': EXAMPLES, 'space._expandable': EXAMPLES, 'ancestors.extensions': EXAMPLES, 'ancestors._links': EXAMPLES, 'ancestors._expandable': EXAMPLES },
    example: { ...contentDc, space: { id: 65_568, key: 'RULES', name: 'Rules', type: 'global', status: 'current' }, version: { by: personDc, when: '2026-01-09T02:02:12.000Z', message: '', number: 2, minorEdit: false }, ancestors: [contentDc], body: { storage: { value: '<p>blah blah</p>', representation: 'storage' } } },
  },
  attachments: { name: "a page's attachments", source: `${DATA_CENTER}/api-group-attachments/`, also: { ...contentDcAlso('results.'), 'results.version': EXAMPLES, 'results.metadata': EXAMPLES }, example: { results: [{ id: 'att65632', type: 'attachment', status: 'current', title: 'rates.xlsx' }], start: 0, limit: 50, size: 1, _links: dcLinks } },
  spacePermissions: {
    name: 'who may read a space', source: `${DATA_CENTER}/api-group-space-permissions/`,
    also: { ...personDcAlso('subject.'), 'subject.profilePicture': `${DATA_CENTER}/api-group-user/`, 'subject._links': `${DATA_CENTER}/api-group-user/`, 'subject._expandable': `${DATA_CENTER}/api-group-user/` },
    example: [{ operation: { targetType: 'space', operationKey: 'read' }, subject: { displayName: 'Mia', type: 'known' }, spaceKey: 'RULES', spaceId: 65_568 }],
  },
  restriction: {
    name: 'who may read a page', source: `${DATA_CENTER}/api-group-content-restrictions/`,
    also: { ...personDcAlso('restrictions.user.results.'), 'restrictions.user.results': `${DATA_CENTER}/api-group-user/`, 'restrictions.group.results': `${DATA_CENTER}/api-group-group/`, _links: EXAMPLES, _expandable: EXAMPLES },
    example: { operation: 'read', restrictions: { user: { results: [{}], start: 0, limit: 100, size: 1 }, group: { results: [{}], start: 0, limit: 100, size: 1 } } },
  },
  activePeople: {
    name: 'the active people with their addresses', source: `${DATA_CENTER}/api-group-admin-users/`, also: personDcAlso('results.'),
    example: { results: [{ ...personDc, email: 'mia@fabrikam.test' }], start: 0, limit: 100, size: 1, _links: dcLinks },
  },
  currentUser: { name: "the token's account", source: `${DATA_CENTER}/api-group-user/`, also: personDcAlso(''), example: personDc },
  groupMembers: { name: 'the members of a group', source: `${DATA_CENTER}/api-group-group/`, also: personDcAlso('results.'), example: { results: [personDc], start: 0, limit: 200, size: 1, _links: dcLinks } },
  groupsInGroup: { name: 'the groups in a group', source: `${DATA_CENTER}/api-group-group/`, also: { 'results._links': EXAMPLES }, example: { results: [{ type: 'group', name: 'rules-writers' }], start: 0, limit: 200, size: 1, _links: dcLinks } },
  error: { name: 'an error', source: `${DATA_CENTER}/api-group-content-resource/`, example: { statusCode: 404, data: { successful: false, allowedInReadOnlyMode: true, authorized: true, valid: true, errors: [] }, message: 'No content found with id', reason: 'Not Found' } },
} satisfies Record<string, Documented>

const JIRA_V3 = 'https://developer.atlassian.com/cloud/jira/platform/rest/v3'
const jiraAvatars = { '16x16': 'https://…', '24x24': 'https://…', '32x32': 'https://…', '48x48': 'https://…' }
const jiraPerson = { self: 'https://…', accountId: '712020:0000aaaa', accountType: 'atlassian', active: true, avatarUrls: jiraAvatars, displayName: 'Mia Member', emailAddress: 'mia@fabrikam.test', timeZone: 'Europe/Vienna' }
const jiraCategory = { self: 'https://…', id: 3, key: 'done', colorName: 'green', name: 'Done' }
const jiraType = { self: 'https://…', id: '10001', name: 'Story', description: '', iconUrl: 'https://…', subtask: false, hierarchyLevel: 0 }
const jiraStatus = { self: 'https://…', id: '10002', name: 'Done', description: '', iconUrl: 'https://…', statusCategory: jiraCategory }
const jiraRef = { self: 'https://…', id: '10000', name: 'Medium' }
const jiraProject = { self: 'https://…', id: '10000', key: 'SHOP', name: 'Shop', avatarUrls: jiraAvatars, simplified: false, style: 'classic' }
const linkedIssue = { id: '10002', key: 'SHOP-2', self: 'https://…', fields: { summary: 'Pay later', status: jiraStatus, priority: jiraRef, issuetype: jiraType } }
/** What a ticket's `fields` hold is described with the fields, not with the search. */
const TICKET_FIELDS = 'https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/'
const ticketAlso = { 'issues.fields.priority.iconUrl': TICKET_FIELDS, 'issues.fields.fixVersions.archived': `${JIRA_V3}/api-group-project-versions/`, 'issues.fields.fixVersions.released': `${JIRA_V3}/api-group-project-versions/`, ...Object.fromEntries(['from', 'fromString', 'to'].map((k) => [`issues.changelog.histories.items.${k}`, `${JIRA_V3}/api-group-issues/#api-rest-api-3-issue-issueidorkey-changelog-get`])) }
const ticketFields = { summary: 'Refunds', issuetype: jiraType, status: jiraStatus, priority: jiraRef, labels: ['shop'], components: [jiraRef], fixVersions: [jiraRef], created: '2026-01-09T02:02:12.000+0000', updated: '2026-01-09T02:02:12.000+0000', resolutiondate: '2026-01-09T02:02:12.000+0000', reporter: jiraPerson, assignee: null, issuelinks: [{ id: '1', self: 'https://…', type: { id: '10000', name: 'Blocks', inward: 'is blocked by', outward: 'blocks', self: 'https://…' }, outwardIssue: linkedIssue }] }
const jiraChange = { field: 'status', fieldtype: 'jira', from: '1', fromString: 'To Do', to: '3', toString: 'Done' }
const jiraFieldMeta = { name: 'Priority', required: true, hasDefaultValue: false, operations: ['set'], schema: { type: 'priority' }, allowedValues: [jiraRef] }
const jiraDoc = { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: '…' }] }] }

/** From the OpenAPI file of the pages, `https://developer.atlassian.com/cloud/jira/platform/swagger-v3.v3.json`. */
export const JIRA_CLOUD_ANSWERS = {
  myself: { name: "the token's account", source: `${JIRA_V3}/api-group-myself/#api-rest-api-3-myself-get`, also: { locale: `${JIRA_V3}/api-group-myself/` }, example: { ...jiraPerson, groups: { size: 3, items: [] }, applicationRoles: { size: 1, items: [] } } },
  projects: { name: 'the projects, with another page', source: `${JIRA_V3}/api-group-projects/#api-rest-api-3-project-search-get`, also: { 'values.projectTypeKey': `${JIRA_V3}/api-group-projects/`, 'values.isPrivate': `${JIRA_V3}/api-group-projects/` }, example: { self: 'https://…', nextPage: 'https://…', startAt: 0, maxResults: 1, total: 2, isLast: false, values: [jiraProject] } },
  project: { name: 'a project, with its types', source: `${JIRA_V3}/api-group-projects/#api-rest-api-3-project-projectidorkey-get`, also: { projectTypeKey: `${JIRA_V3}/api-group-projects/`, isPrivate: `${JIRA_V3}/api-group-projects/`, versions: `${JIRA_V3}/api-group-projects/` }, example: { ...jiraProject, description: '', lead: jiraPerson, components: null, issueTypes: [jiraType] } },
  statuses: { name: "a project's types, with the statuses of each", source: `${JIRA_V3}/api-group-projects/#api-rest-api-3-project-projectidorkey-statuses-get`, example: [{ self: 'https://…', id: '3', name: 'Task', subtask: false, statuses: [{ self: 'https://…', id: '10000', name: 'In Progress', description: '', iconUrl: 'https://…' }] }] },
  statusList: { name: 'every status, with its category', source: `${JIRA_V3}/api-group-workflow-statuses/#api-rest-api-3-status-get`, example: [jiraStatus] },
  fields: { name: 'the fields', source: `${JIRA_V3}/api-group-issue-fields/#api-rest-api-3-field-get`, also: { 'schema.items': `${JIRA_V3}/api-group-issue-fields/`, 'schema.custom': `${JIRA_V3}/api-group-issue-fields/`, 'schema.customId': `${JIRA_V3}/api-group-issue-fields/`, 'schema.system': `${JIRA_V3}/api-group-issue-fields/` }, example: [{ id: 'summary', key: 'summary', name: 'Summary', custom: false, orderable: true, navigable: true, searchable: true, clauseNames: ['summary'], schema: { type: 'string' } }] },
  linkTypes: { name: 'the kinds of links', source: `${JIRA_V3}/api-group-issue-link-types/#api-rest-api-3-issuelinktype-get`, example: { issueLinkTypes: [{ id: '1000', name: 'Duplicate', inward: 'Duplicated by', outward: 'Duplicates', self: 'https://…' }] } },
  permissions: { name: 'what the account may do', source: `${JIRA_V3}/api-group-permissions/#api-rest-api-3-mypermissions-get`, example: { permissions: { EDIT_ISSUES: { id: '12', key: 'EDIT_ISSUES', name: 'Edit Issues', type: 'PROJECT', description: '', havePermission: true } } } },
  searchIds: { name: 'a search, its ids only, with another page', source: `${JIRA_V3}/api-group-issue-search/#api-rest-api-3-search-jql-post`, example: { issues: [{ id: '10002' }], isLast: false, nextPageToken: 'abc' } },
  search: { name: 'a search, with fields and changes', source: `${JIRA_V3}/api-group-issue-search/#api-rest-api-3-search-jql-post`, also: ticketAlso, example: { issues: [{ expand: '', id: '10002', self: 'https://…', key: 'SHOP-1', fields: { ...ticketFields, description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: '…' }] }] } }, changelog: { startAt: 0, maxResults: 40, total: 1, histories: [{ id: '10001', author: jiraPerson, created: '2026-01-09T02:02:12.000+0000', items: [{ ...jiraChange, fieldId: 'status' }] }] } }], isLast: true } },
  transitions: { name: 'where a ticket can go, with the fields that wants', source: `${JIRA_V3}/api-group-issues/#api-rest-api-3-issue-issueidorkey-transitions-get`, also: { expand: `${JIRA_V3}/api-group-issues/`, 'transitions.looped': `${JIRA_V3}/api-group-issues/`, 'transitions.fields.resolution.schema.system': `${JIRA_V3}/api-group-issues/` }, example: { transitions: [{ id: '711', name: 'Close Issue', to: jiraStatus, hasScreen: true, isAvailable: true, isConditional: false, isGlobal: false, isInitial: false, fields: { resolution: { ...jiraFieldMeta, key: 'resolution' } } }] } },
  editMeta: { name: 'what can be changed in a ticket', source: `${JIRA_V3}/api-group-issues/#api-rest-api-3-issue-issueidorkey-editmeta-get`, also: { 'fields.priority.allowedValues.iconUrl': TICKET_FIELDS, 'fields.priority.schema.system': `${JIRA_V3}/api-group-issues/` }, example: { fields: { priority: { ...jiraFieldMeta, key: 'priority' } } } },
  createMeta: { name: 'the fields of a new ticket', source: `${JIRA_V3}/api-group-issues/#api-rest-api-3-issue-createmeta-projectidorkey-issuetypes-issuetypeid-get`, also: { 'fields.schema.items': `${JIRA_V3}/api-group-issue-fields/`, 'fields.schema.system': `${JIRA_V3}/api-group-issue-fields/` }, example: { startAt: 0, maxResults: 50, total: 1, fields: [{ ...jiraFieldMeta, fieldId: 'priority', key: 'priority' }] } },
  comment: { name: 'a new comment', source: `${JIRA_V3}/api-group-issue-comments/#api-rest-api-3-issue-issueidorkey-comment-post`, also: { jsdPublic: `${JIRA_V3}/api-group-issue-comments/` }, example: { self: 'https://…', id: '10000', author: jiraPerson, updateAuthor: jiraPerson, body: jiraDoc, created: '2021-01-17T12:34:00.000+0000', updated: '2021-01-17T12:34:00.000+0000' } },
  made: { name: 'a new ticket', source: `${JIRA_V3}/api-group-issues/#api-rest-api-3-issue-post`, example: { id: '10000', key: 'ED-24', self: 'https://…' } },
  count: { name: 'how many tickets a search finds', source: `${JIRA_V3}/api-group-issue-search/#api-rest-api-3-search-approximate-count-post`, example: { count: 153 } },
  error: { name: 'an error', source: `${JIRA_V3}/intro/#status-codes`, example: { errorMessages: ['The value does not exist.'], errors: {} } },
} satisfies Record<string, Documented>

/** The pages show no example answers: these follow the fields of the OpenAPI file they are made from. */
const JIRA_DC = 'https://developer.atlassian.com/server/jira/platform/rest/v11003'
const { accountId: _accountId, accountType: _accountType, ...jiraPersonShared } = jiraPerson
const jiraPersonDc = { ...jiraPersonShared, name: 'mia', key: 'JIRAUSER10100' }
const { hierarchyLevel: _level, ...jiraTypeDc } = jiraType
const linkedIssueDc = { ...linkedIssue, fields: { ...linkedIssue.fields, issuetype: jiraTypeDc } }
const jiraFieldMetaDc = { ...jiraFieldMeta, fieldId: 'priority', schema: { type: 'priority', system: 'priority' } }

export const JIRA_DATA_CENTER_ANSWERS = {
  myself: { name: "the token's account", source: `${JIRA_DC}/api-group-myself/`, example: { ...jiraPersonDc, locale: 'en_US', groups: { size: 1, items: [] }, applicationRoles: { size: 1, items: [] } } },
  projects: { name: 'the projects', source: `${JIRA_DC}/api-group-project/`, also: { projectTypeKey: `${JIRA_DC}/api-group-project/` }, example: [{ self: 'https://…', id: '10000', key: 'SHOP', name: 'Shop', avatarUrls: jiraAvatars, archived: false }] },
  statuses: { name: "a project's types, with the statuses of each", source: `${JIRA_DC}/api-group-project/`, example: [{ self: 'https://…', id: '1', name: 'Bug', subtask: false, statuses: [jiraStatus] }] },
  fields: { name: 'the fields', source: `${JIRA_DC}/api-group-field/`, also: { 'schema.items': `${JIRA_DC}/api-group-field/`, 'schema.custom': `${JIRA_DC}/api-group-field/`, 'schema.customId': `${JIRA_DC}/api-group-field/`, 'schema.system': `${JIRA_DC}/api-group-field/` }, example: [{ id: 'summary', name: 'Summary', custom: false, orderable: true, navigable: true, searchable: true, clauseNames: ['summary'], schema: { type: 'string' } }] },
  permissions: { name: 'what the account may do', source: `${JIRA_DC}/api-group-mypermissions/`, also: { 'permissions.EDIT_ISSUES.key': `${JIRA_DC}/api-group-mypermissions/` }, example: { permissions: { EDIT_ISSUES: { id: '12', name: 'Edit Issues', type: 'PROJECT', description: '', havePermission: true } } } },
  search: { name: 'a search, with fields, changes and shown text', source: `${JIRA_DC}/api-group-search/`, also: ticketAlso, example: { expand: 'names,schema', startAt: 0, maxResults: 50, total: 1, maxResultWindow: 10_000, warningMessages: [], issues: [{ expand: '', id: '10002', self: 'https://…', key: 'SHOP-1', renderedFields: { summary: null, description: '<p>…</p>', issuetype: null, status: null, priority: null, labels: null, components: null, fixVersions: null, created: null, updated: null, resolutiondate: null, reporter: null, assignee: null, issuelinks: null }, fields: { ...ticketFields, reporter: jiraPersonDc, issuetype: jiraTypeDc, issuelinks: [{ ...ticketFields.issuelinks[0], outwardIssue: linkedIssueDc }], description: '…' }, changelog: { startAt: 0, maxResults: 1, total: 1, histories: [{ id: '10001', author: jiraPersonDc, created: '2026-01-09T02:02:12.000+0000', items: [jiraChange] }] } }] } },
  person: { name: 'a person, by their key', source: `${JIRA_DC}/api-group-user/`, example: jiraPersonDc },
  transitions: { name: 'where a ticket can go, with the fields that wants', source: `${JIRA_DC}/api-group-issue/`, example: { expand: 'transitions', transitions: [{ id: '711', name: 'Close Issue', to: jiraStatus, fields: { resolution: jiraFieldMetaDc } }] } },
  editMeta: { name: 'what can be changed in a ticket', source: `${JIRA_DC}/api-group-issue/`, also: { 'fields.priority.allowedValues.iconUrl': `${JIRA_DC}/api-group-priority/` }, example: { fields: { priority: jiraFieldMetaDc } } },
  createMeta: { name: 'the fields of a new ticket', source: `${JIRA_DC}/api-group-issue/`, also: { 'values.schema.items': `${JIRA_DC}/api-group-field/` }, example: { maxResults: 50, startAt: 0, total: 1, isLast: true, values: [jiraFieldMetaDc] } },
  comment: { name: 'a new comment', source: `${JIRA_DC}/api-group-issue/`, example: { self: 'https://…', id: '10000', author: jiraPersonDc, updateAuthor: jiraPersonDc, body: '…', created: '2021-01-17T12:34:00.000+0000', updated: '2021-01-17T12:34:00.000+0000' } },
  made: { name: 'a new ticket', source: `${JIRA_DC}/api-group-issue/`, example: { id: '10000', key: 'ED-24', self: 'https://…' } },
  error: { name: 'an error', source: `${JIRA_DC}/intro/`, example: { errorMessages: ['The value does not exist.'], errors: {} } },
} satisfies Record<string, Documented>

const FIGMA = 'https://developers.figma.com/docs/rest-api'
const figmaUser = { id: '1', handle: 'Dana Designer', img_url: '' }
const figmaColour = [{ blendMode: 'NORMAL', type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 1 } }]
const figmaBox = { x: 0, y: 0, width: 375, height: 300 }
const figmaLayer = { id: '1:2', name: 'Pay now', blendMode: 'PASS_THROUGH', fills: figmaColour, strokes: [], effects: [], absoluteBoundingBox: figmaBox, absoluteRenderBounds: figmaBox }
const figmaText = { ...figmaLayer, type: 'TEXT', characters: 'Pay now', style: { fontFamily: 'Inter', fontWeight: 400, fontSize: 16, textAlignHorizontal: 'LEFT', letterSpacing: 0, lineHeightPx: 19.36 }, characterStyleOverrides: [], styleOverrideTable: {} }
const figmaButton = { ...figmaLayer, type: 'INSTANCE', componentId: '2:1', componentProperties: { State: { value: 'Enabled', type: 'VARIANT', boundVariables: {} } }, children: [figmaText] }
const figmaMessage = { event_type: 'FILE_UPDATE', passcode: '…', timestamp: '2026-01-09T02:02:12Z', webhook_id: '22' }

/** From the pages and the types that Figma publishes for them (`@figma/rest-api-spec` 0.33). */
export const FIGMA_ANSWERS = {
  meta: { name: 'the facts of a file', source: `${FIGMA}/file-endpoints/#get-file-metadata-endpoint`, example: { file: { name: 'Shop', folder_name: 'Shop', last_touched_at: '2026-01-09T02:02:12Z', creator: figmaUser, last_touched_by: figmaUser, editorType: 'figma', role: 'viewer', link_access: 'view', url: 'https://…', version: '2100000000' } } },
  nodes: {
    name: 'frames with what is in them', source: `${FIGMA}/file-endpoints/#get-file-nodes-endpoint`,
    example: {
      name: 'Shop', lastModified: '2026-01-09T02:02:12Z', thumbnailUrl: 'https://…', version: '2100000000', role: 'viewer', editorType: 'figma', linkAccess: 'view',
      nodes: { '1:1': { document: { ...figmaLayer, type: 'FRAME', scrollBehavior: 'SCROLLS', children: [figmaButton] }, components: { '2:1': { key: '8b1a', name: 'State=Enabled', description: '', remote: false, componentSetId: '2:0', documentationLinks: [] } }, componentSets: { '2:0': { key: '9c2b', name: 'Button', description: '', remote: false } }, schemaVersion: 0, styles: {} } },
    },
  },
  pictures: { name: 'where the pictures of frames are', source: `${FIGMA}/file-endpoints/#get-image-endpoint`, example: { err: null, images: { '1:1': 'https://…' } } },
  webhook: { name: 'a new webhook', source: `${FIGMA}/webhooks-endpoints/#post-webhooks-v2-endpoint`, example: { id: '22', event_type: 'FILE_UPDATE', team_id: '', context: 'file', context_id: 'madeUpShop', plan_api_id: '1', status: 'ACTIVE', client_id: null, passcode: '', endpoint: 'https://…', description: 'Tells Nexgile of changes' } },
  message: { name: 'that a file changed', source: `${FIGMA}/webhooks-events/#file_update`, example: { ...figmaMessage, file_key: 'madeUpShop', file_name: 'Shop' } },
  ping: { name: 'that a webhook was made', source: `${FIGMA}/webhooks-events/#ping`, example: { ...figmaMessage, event_type: 'PING' } },
  error: { name: 'an error', source: `${FIGMA}/errors/`, example: { status: 403, err: 'Invalid token' } },
} satisfies Record<string, Documented>

const DRIVE_V3 = 'https://developers.google.com/workspace/drive/api/reference/rest/v3'
const DRIVE_ERRORS = 'https://developers.google.com/workspace/drive/api/guides/handle-errors'
const SERVICE_ACCOUNT = 'https://developers.google.com/identity/protocols/oauth2/service-account'
const DIRECTORY_V1 = 'https://developers.google.com/workspace/admin/directory/reference/rest/v1'
const sharedDrive = { kind: 'drive#drive', id: '0ABcdEfGhIjKlUk9PVA', name: 'Handbook', capabilities: { canListChildren: true, canDownload: true, canComment: false, canEdit: false, canAddChildren: false, canDeleteChildren: false, canManageMembers: false } }
const driveFile = {
  kind: 'drive#file', id: '1RulesRulesRulesRules', name: 'Refunds.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', driveId: '0ABcdEfGhIjKlUk9PVA', parents: ['1FolderFolderFolder'], trashed: false,
  modifiedTime: '2026-12-01T09:30:00.000Z', webViewLink: 'https://drive.google.com/file/d/1RulesRulesRulesRules', size: '3', md5Checksum: 'f97c5d29941bfb1b2fdab0874906ab82',
  lastModifyingUser: { kind: 'drive#user', displayName: 'Mia Member', me: false, permissionId: '012345' }, capabilities: { canDownload: true, canListChildren: false },
}
/** The pages show the fields of each answer and no example: these follow the fields, but for the token and the errors. */
export const GOOGLE_ANSWERS = {
  token: {
    name: 'a token for a service account', source: SERVICE_ACCOUNT,
    example: { access_token: '1/8xbJqaOZ...', scope: 'https://www.googleapis.com/auth/prediction', token_type: 'Bearer', expires_in: 3600 },
  },
  tokenError: { name: 'a refused token', source: SERVICE_ACCOUNT, example: { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' } },
  drives: { name: 'the shared drives of an account', source: `${DRIVE_V3}/drives/list`, example: { nextPageToken: 'x', kind: 'drive#driveList', drives: [sharedDrive] } },
  drive: { name: 'a shared drive', source: `${DRIVE_V3}/drives`, example: sharedDrive },
  files: { name: 'the files of a shared drive', source: `${DRIVE_V3}/files/list`, example: { nextPageToken: 'x', kind: 'drive#fileList', incompleteSearch: false, files: [driveFile] } },
  file: { name: 'a file', source: `${DRIVE_V3}/files`, example: driveFile },
  startPageToken: { name: 'where the changes of a drive are now', source: `${DRIVE_V3}/changes/getStartPageToken`, example: { startPageToken: '101', kind: 'drive#startPageToken' } },
  changes: {
    name: 'what changed in a drive', source: `${DRIVE_V3}/changes/list`,
    example: { kind: 'drive#changeList', nextPageToken: '102', changes: [{ kind: 'drive#change', changeType: 'file', time: '2026-12-01T09:30:00.000Z', removed: false, fileId: '1RulesRulesRulesRules', driveId: '0ABcdEfGhIjKlUk9PVA', file: driveFile }] },
  },
  changesEnd: {
    name: 'the last part of what changed in a drive', source: `${DRIVE_V3}/changes/list`,
    example: { kind: 'drive#changeList', newStartPageToken: '103', changes: [{ kind: 'drive#change', changeType: 'file', time: '2026-12-01T09:30:00.000Z', removed: true, fileId: '1RulesRulesRulesRules', driveId: '0ABcdEfGhIjKlUk9PVA' }] },
  },
  permissions: {
    name: 'who may open a file', source: `${DRIVE_V3}/permissions/list`,
    also: { 'permissions.domain': `${DRIVE_V3}/permissions`, 'permissions.expirationTime': `${DRIVE_V3}/permissions`, 'permissions.view': `${DRIVE_V3}/permissions` },
    example: { nextPageToken: 'x', kind: 'drive#permissionList', permissions: [{ kind: 'drive#permission', id: '01234567890123456789', type: 'user', role: 'reader', emailAddress: 'mia@fabrikam.test', displayName: 'Mia Member', deleted: false }] },
  },
  permissionsRefused: {
    name: 'who may open a file, asked by somebody who may not know', source: DRIVE_ERRORS,
    example: { error: { errors: [{ domain: 'global', reason: 'insufficientFilePermissions', message: 'The user does not have sufficient permissions for file {fileId}.' }], code: 403, message: 'The user does not have sufficient permissions for file {fileId}.' } },
  },
  members: {
    name: 'who is in a group', source: `${DIRECTORY_V1}/members/list`,
    example: { kind: 'admin#directory#members', etag: '"x"', nextPageToken: 'x', members: [{ kind: 'admin#directory#member', etag: '"x"', id: '100', email: 'mia@fabrikam.test', role: 'MEMBER', type: 'USER', status: 'ACTIVE' }] },
  },
  users: {
    name: 'the users of the company', source: `${DIRECTORY_V1}/users/list`,
    example: { kind: 'admin#directory#users', etag: '"x"', nextPageToken: 'x', users: [{ kind: 'admin#directory#user', id: '100', etag: '"x"', primaryEmail: 'mia@fabrikam.test', suspended: false, archived: false, isGuestUser: false }] },
  },
  error: {
    name: 'an error of a request', source: DRIVE_ERRORS,
    also: { 'error.errors.locationType': DRIVE_ERRORS, 'error.errors.location': DRIVE_ERRORS },
    example: { error: { errors: [{ domain: 'global', reason: 'notFound', message: 'File not found: 1Rules.' }], code: 404, message: 'File not found: 1Rules.' } },
  },
  tooMany: {
    name: 'too many requests', source: DRIVE_ERRORS,
    example: { error: { errors: [{ domain: 'usageLimits', reason: 'rateLimitExceeded', message: 'Rate Limit Exceeded' }], code: 429, message: 'Rate Limit Exceeded' } },
  },
} satisfies Record<string, Documented>

// ── Notion ───────────────────────────────────────────────────────────────────

const NOTION = 'https://developers.notion.com/reference'
const notionPerson = { object: 'user', id: 'c2f20311-9e54-4d11-8c79-7398424ae41e' }
const notionText = { type: 'text', text: { content: 'Bug bash', link: null }, annotations: { bold: false, italic: false, strikethrough: false, underline: false, code: false, color: 'default' }, plain_text: 'Bug bash', href: null }
const notionPage = {
  object: 'page', id: 'be633bf1-dfa0-436d-b259-571129a590e5', created_time: '2022-10-24T22:54:00.000Z', last_edited_time: '2023-03-08T18:25:00.000Z', created_by: notionPerson, last_edited_by: notionPerson, cover: null, icon: null,
  parent: { type: 'data_source_id', data_source_id: '1a44be12-0953-4631-b498-9e5817518db8', database_id: 'a1d8501e-1ac1-43e9-a6bd-ea9fe6c8822b' },
  in_trash: true,
  properties: {
    'Due date': { id: 'M%3BBw', type: 'date', date: { start: '2023-02-23', end: null, time_zone: null } },
    Status: { id: 'Z%3ClH', type: 'status', status: { id: '86ddb6ec-0627-47f8-800d-b65afd28be13', name: 'Not started', color: 'default' } },
    Title: { id: 'title', type: 'title', title: [notionText] },
  },
  url: 'https://app.notion.com/p/Bug-bash-be633bf1dfa0436db259571129a590e5', public_url: null,
}
const notionPageAlso = { 'results.properties.Order': `${NOTION}/page-property-values`, 'properties.Order': `${NOTION}/page-property-values` }
const notionDatabaseFields = { created_time: '2026-03-08T18:25:00.000Z', last_edited_time: '2026-03-08T18:25:00.000Z', icon: null, cover: null, url: 'https://app.notion.com/p/a1d8501e1ac143e9a6bdea9fe6c8822b', public_url: null }
const notionList = { object: 'list', next_cursor: 'be633bf1-dfa0-436d-b259-571129a590e5', has_more: true, type: 'page_or_data_source', page_or_data_source: {}, request_status: { type: 'complete' } }

/** Notion's pages show examples of a page and of its text; the others follow the fields of the OpenAPI file on each page. */
export const NOTION_ANSWERS = {
  me: {
    name: 'the bot of a token', source: `${NOTION}/get-self`,
    example: { object: 'user', id: '9188c6a5-7381-452f-b3dc-d4865aa89bdf', name: 'Reader', avatar_url: null, type: 'bot', bot: { owner: { type: 'workspace', workspace: true }, workspace_name: 'Ada', workspace_id: '17ab3186-873d-418f-b899-c3f6a43f68de', workspace_limits: { max_file_upload_size_in_bytes: 5242880 } } },
  },
  page: { name: 'a page', source: `${NOTION}/page`, also: notionPageAlso, example: notionPage },
  markdown: { name: 'the text of a page', source: `${NOTION}/retrieve-page-markdown`, example: { object: 'page_markdown', id: 'be633bf1-dfa0-436d-b259-571129a590e5', markdown: '# Large Document', truncated: true, unknown_block_ids: ['be633bf1-dfa0-436d-b259-571129a590e6'] } },
  search: { name: 'pages by title', source: `${NOTION}/post-search`, also: notionPageAlso, example: { ...notionList, results: [notionPage] } },
  database: {
    name: 'a database', source: `${NOTION}/retrieve-database`,
    example: { object: 'database', id: 'a1d8501e-1ac1-43e9-a6bd-ea9fe6c8822b', title: [notionText], description: [notionText], parent: { type: 'page_id', page_id: '255104cd-477e-808c-b279-d39ab803a7d2' }, is_inline: false, database_type: null, in_trash: false, is_locked: false, show_data_source_title: false, data_sources: [{ id: '1a44be12-0953-4631-b498-9e5817518db8', name: 'My data source' }], ...notionDatabaseFields },
  },
  dataSource: {
    name: 'a data source', source: `${NOTION}/retrieve-a-data-source`, also: { 'properties.Order': `${NOTION}/property-object` },
    example: {
      object: 'data_source', id: '1a44be12-0953-4631-b498-9e5817518db8', title: [notionText], description: [notionText], parent: { type: 'database_id', database_id: 'a1d8501e-1ac1-43e9-a6bd-ea9fe6c8822b' }, database_parent: { type: 'page_id', page_id: '255104cd-477e-808c-b279-d39ab803a7d2' },
      is_inline: false, database_type: null, in_trash: false, created_by: notionPerson, last_edited_by: notionPerson,
      properties: { 'Due date': { id: 'M%3BBw', name: 'Due date', description: null, type: 'date', date: {} }, Status: { id: 'Z%3ClH', name: 'Status', description: null, type: 'status', status: {} }, Title: { id: 'title', name: 'Title', description: null, type: 'title', title: {} } },
      ...notionDatabaseFields,
    },
  },
  rows: { name: 'rows of a data source', source: `${NOTION}/query-a-data-source`, also: notionPageAlso, example: { ...notionList, results: [notionPage] } },
  block: {
    name: 'a block', source: `${NOTION}/block`,
    example: { object: 'block', id: 'c02fc1d3-db8b-45c5-a222-27595b15aea7', parent: { type: 'page_id', page_id: '59833787-2cf9-4fdf-8782-e53db20768a5' }, created_time: '2022-03-01T19:05:00.000Z', last_edited_time: '2022-07-06T19:41:00.000Z', created_by: notionPerson, last_edited_by: notionPerson, has_children: false, in_trash: false, type: 'toggle', toggle: { rich_text: [notionText], color: 'default' } },
  },
  error: { name: 'an error of a request', source: `${NOTION}/status-codes`, example: { object: 'error', status: 404, code: 'object_not_found', message: 'Could not find page.' } },
  tooMany: { name: 'too many requests', source: `${NOTION}/request-limits`, example: { object: 'error', status: 429, code: 'rate_limited', message: 'You have been rate limited.' } },
} satisfies Record<string, Documented>

const DEVOPS = 'https://learn.microsoft.com/en-us/rest/api/azure/devops'
const WORK_ITEM = `${DEVOPS}/wit/work-items/get-work-item?view=azure-devops-rest-7.1`
const TYPE_PAGE = `${DEVOPS}/wit/work-item-types/list?view=azure-devops-rest-7.1`
const COMMENTS_PAGE = `${DEVOPS}/wit/comments/get-comments?view=azure-devops-rest-7.1`
const EVENTS_PAGE = 'https://learn.microsoft.com/en-us/azure/devops/service-hooks/events?view=azure-devops'
const devOpsPerson = { displayName: 'Mia Member', url: 'https://…', _links: { avatar: { href: 'https://…' } }, id: '00ca946b-2fe9-4f2a-ae2f-40d5c48001bc', uniqueName: 'mia@fabrikam.test', imageUrl: 'https://…', descriptor: 'aad.YTkz…' }
/** Of a field only its kind counts: each type has its own. */
const workItem = { id: 131489, rev: 1, fields: { 'System.TeamProject': 'Shop', 'System.WorkItemType': 'Task', 'System.State': 'New', 'System.CreatedDate': '2026-10-06T01:04:51.57Z', 'System.CreatedBy': devOpsPerson, 'System.Title': 'Sample task', 'Microsoft.VSTS.Common.Priority': 2 }, url: 'https://…' }
const typeField = { alwaysRequired: false, referenceName: 'System.IterationPath', name: 'Iteration Path', url: 'https://…' }

/** Azure DevOps Boards (JSY-4), read on 23 December 2026. */
export const BOARDS_ANSWERS = {
  types: {
    name: "a project's types of work items", source: TYPE_PAGE, also: from(TYPE_PAGE, 'value.states'),
    example: { count: 15, value: [{ name: 'Bug', referenceName: 'Microsoft.VSTS.WorkItemTypes.Bug', description: 'Describes a divergence', color: 'CC293D', icon: { id: 'icon_insect', url: 'https://…' }, isDisabled: false, xmlForm: '<FORM>', fields: [typeField], fieldInstances: [typeField], transitions: { Active: [{ to: 'Active', actions: null }], Closed: [{ to: 'Closed', actions: null }], New: [{ to: 'New', actions: null }], Resolved: [{ to: 'Resolved', actions: null }], '': [{ to: 'New', actions: null }] }, url: 'https://…' }] },
  },
  states: { name: 'the states of a type', source: `${DEVOPS}/wit/work-item-type-states/list?view=azure-devops-rest-7.1`, example: { count: 4, value: [{ name: 'New', color: 'b2b2b2', category: 'Proposed' }] } },
  categories: {
    name: 'the categories of types', source: `${DEVOPS}/wit/work-item-type-categories/list?view=azure-devops-rest-7.1`,
    example: { count: 14, value: [{ name: 'Bug Category', referenceName: 'Microsoft.BugCategory', defaultWorkItemType: { name: 'Bug', url: 'https://…' }, workItemTypes: [{ name: 'Bug', url: 'https://…' }], url: 'https://…' }] },
  },
  query: {
    name: 'the ids that a query finds', source: `${DEVOPS}/wit/wiql/query-by-wiql?view=azure-devops-rest-7.1`, also: from(`${DEVOPS}/wit/wiql/query-by-wiql?view=azure-devops-rest-7.1`, 'queryResultType'),
    example: { queryType: 'flat', asOf: '2026-12-29T20:49:34.617Z', columns: [{ referenceName: 'System.Id', name: 'ID', url: 'https://…' }], sortColumns: [{ field: { referenceName: 'System.Id', name: 'ID', url: 'https://…' }, descending: false }], workItems: [{ id: 300, url: 'https://…' }] },
  },
  batch: {
    name: 'work items by their ids', source: `${DEVOPS}/wit/work-items/get-work-items-batch?view=azure-devops-rest-7.1`, also: from(WORK_ITEM, 'value.fields', 'value.relations', 'value.multilineFieldsFormat', 'value._links'),
    example: { count: 3, value: [workItem] },
  },
  updates: {
    name: 'the changes of a work item', source: `${DEVOPS}/wit/updates/list?view=azure-devops-rest-7.1`, also: from(`${DEVOPS}/wit/updates/list?view=azure-devops-rest-7.1`, 'value.fields'),
    example: { count: 2, value: [{ id: 1, workItemId: 1, rev: 1, revisedBy: devOpsPerson, revisedDate: '2026-09-04T02:28:56.253Z', fields: {}, url: 'https://…' }] },
  },
  /** Its example says `commentId`, its list of fields `id`. */
  comments: {
    name: 'the comments of a work item, with another page', source: COMMENTS_PAGE, also: from(COMMENTS_PAGE, 'comments.format', 'comments.renderedText', 'comments.isDeleted'),
    example: { totalCount: 10, count: 1, comments: [{ workItemId: 299, id: 45, version: 1, text: 'Johnnie does it', createdBy: devOpsPerson, createdDate: '2026-01-21T20:12:14.683Z', modifiedBy: devOpsPerson, modifiedDate: '2026-01-21T20:12:14.683Z', url: 'https://…' }], nextPage: 'https://…', continuationToken: 'DFkODYt' },
  },
  made: { name: 'a new work item', source: `${DEVOPS}/wit/work-items/create?view=azure-devops-rest-7.1`, also: from(WORK_ITEM, 'fields', 'multilineFieldsFormat', '_links'), example: workItem },
  subscription: {
    name: 'a service hook', source: `${DEVOPS}/hooks/subscriptions/create?view=azure-devops-rest-7.1`, also: from(`${DEVOPS}/hooks/subscriptions/create?view=azure-devops-rest-7.1`, 'status', 'publisherInputs', 'consumerInputs'),
    example: { id: 'fd672255-8b6b-4769-9260-beea83d752ce', url: 'https://…', publisherId: 'tfs', eventType: 'workitem.created', resourceVersion: '1.0', eventDescription: 'Any', consumerId: 'webHooks', consumerActionId: 'httpRequest', actionDescription: 'To host myservice', publisherInputs: { projectId: '6ce954b1-ce1f-45d1-b94d-e6bf2464ba2c' }, consumerInputs: { url: 'https://…' } },
  },
  /** With every detail and message, as a hook has them that nobody set to fewer. */
  message: {
    name: 'a message of a service hook', source: EVENTS_PAGE, also: from(EVENTS_PAGE, 'subscriptionId', 'notificationId', 'resource.fields', 'resource._links'),
    example: { id: 'a0a0a0a0-bbbb-cccc-dddd-e1e1e1e1e1e1', eventType: 'workitem.created', publisherId: 'tfs', message: { text: 'Bug #5', html: 'Bug #5', markdown: 'Bug #5' }, detailedMessage: { text: 'Bug #5', html: 'Bug #5', markdown: 'Bug #5' }, resource: { id: 5, rev: 1, fields: {}, url: 'https://…' }, resourceVersion: '1.0', resourceContainers: { collection: { id: 'b1b1b1b1', baseUrl: 'https://…' }, account: { id: 'bbbb1b1b', baseUrl: 'https://…' }, project: { id: '00aa00aa', baseUrl: 'https://…' } }, createdDate: '2026-09-19T13:03:29.23Z' },
  },
} satisfies Record<string, Documented>

const SLACK = 'https://docs.slack.dev/reference/methods'
const SLACK_PERSON = 'https://docs.slack.dev/reference/objects/user-object'
const SLACK_MESSAGE = 'https://docs.slack.dev/reference/events/message'
const SLACK_SHORTCUT = 'https://docs.slack.dev/reference/interaction-payloads/shortcuts-interaction-payload'
/** Its table lists what every message of this kind has. */
const SLACK_ACTIONS = 'https://docs.slack.dev/reference/interaction-payloads/block_actions-payload'
const SLACK_SUBMIT = 'https://docs.slack.dev/reference/interaction-payloads/view-interactions-payload'
const SLACK_MODAL = 'https://docs.slack.dev/reference/views/modal-views'
const slackPerson = {
  id: 'W012A3CDE', team_id: 'T012AB3C4', name: 'spengler', deleted: false, color: '9f69e7', real_name: 'Egon Spengler', tz: 'America/Los_Angeles', tz_label: 'Pacific Daylight Time', tz_offset: -25200,
  profile: {
    avatar_hash: 'ge3b51ca72de', status_text: 'Print is dead', status_emoji: ':books:', real_name: 'Egon Spengler', display_name: 'spengler', real_name_normalized: 'Egon Spengler', display_name_normalized: 'spengler', email: 'spengler@fabrikam.test',
    image_24: 'https://…', image_32: 'https://…', image_48: 'https://…', image_72: 'https://…', image_192: 'https://…', image_512: 'https://…', team: 'T012AB3C4',
  },
  is_admin: true, is_owner: false, is_primary_owner: false, is_restricted: false, is_ultra_restricted: false, is_bot: false, updated: 1502138686, is_app_user: false, has_2fa: false,
}
const slackMore = { response_metadata: { next_cursor: 'e3VzZXJfaWQ6IFcxMjM0NTY3fQ==' } }

/**
 * Slack (SRC-13, #916), its answers and the two messages it sends to an app. What stays where the first message of a deleted thread was
 * (`subtype: tombstone`) is on none of its pages: #1104 has the step that looks at it.
 */
export const SLACK_ANSWERS = {
  me: {
    name: 'the account of an app', source: `${SLACK}/auth.test`,
    example: { ok: true, url: 'https://fabrikam.slack.com/', team: 'Fabrikam', user: 'bot', team_id: 'T0G9PQBBK', user_id: 'W23456789', bot_id: 'BZYBOTHED' },
  },
  replies: {
    name: 'the first message of a thread', source: `${SLACK}/conversations.replies`, also: from(SLACK_MESSAGE, 'messages.edited'),
    example: { messages: [{ type: 'message', user: 'U061F7AUR', text: 'island', thread_ts: '1482960137.003543', reply_count: 3, subscribed: true, ts: '1482960137.003543' }], has_more: true, ok: true, response_metadata: { next_cursor: 'bmV4dF90czoxNDg0Njc4MjkwNTE3MDkx' } },
  },
  /** The page leaves `response_metadata` out where there is no other page. */
  answers: {
    name: 'the answers of a thread', source: `${SLACK}/conversations.replies`,
    also: { ...from(SLACK_MESSAGE, 'edited'), ...from(`${SLACK_MESSAGE}/file_share`, 'files'), ...from(`${SLACK_MESSAGE}/bot_message`, 'bot_id'), ...from(`${SLACK}/chat.postMessage`, 'app_id') },
    example: { type: 'message', user: 'U061F7AUR', text: 'one island', thread_ts: '1482960137.003543', parent_user_id: 'U061F7AUR', ts: '1483037603.017503' },
  },
  channel: {
    name: 'a channel', source: `${SLACK}/conversations.info`,
    example: {
      ok: true,
      channel: {
        id: 'C012AB3CD', name: 'general', is_channel: true, is_group: false, is_im: false, is_mpim: false, is_private: false, created: 1654868334, is_archived: false, is_general: true, unlinked: 0, name_normalized: 'general', is_shared: false, is_frozen: false,
        is_org_shared: false, is_pending_ext_shared: false, pending_shared: [], context_team_id: 'T123ABC456', updated: 1723130875818, parent_conversation: null, creator: 'U123ABC456', is_ext_shared: false, shared_team_ids: ['T123ABC456'], pending_connected_team_ids: [],
        topic: { value: 'For public discussion', creator: 'W012A3BCD', last_set: 1449709364 }, purpose: { value: 'For fun', creator: 'W012A3BCD', last_set: 1449709364 }, properties: { tabs: [{ id: 'files', label: '', type: 'files' }] }, previous_names: [],
      },
    },
  },
  members: { name: 'who is in a channel', source: `${SLACK}/conversations.members`, example: { ok: true, members: ['U023BECGF', 'U061F7AUR'], ...slackMore } },
  person: { name: 'a person', source: `${SLACK}/users.info`, also: from(SLACK_PERSON, 'user.is_email_confirmed', 'user.is_stranger'), example: { ok: true, user: slackPerson } },
  people: { name: 'the people of a workspace', source: `${SLACK}/users.list`, also: from(SLACK_PERSON, 'members.is_email_confirmed'), example: { ok: true, members: [slackPerson], cache_ts: 1498777272, ...slackMore } },
  link: { name: 'the link of a message', source: `${SLACK}/chat.getPermalink`, example: { ok: true, channel: 'C123ABC456', permalink: 'https://fabrikam.slack.com/archives/C1H9RESGL/p135854651700023?thread_ts=1358546515.000008&cid=C1H9RESGL' } },
  /** What may stand in a dialog is checked by the fake itself (`viewProblem`). */
  opened: {
    name: 'a dialog that was opened', source: `${SLACK}/views.open`, also: from(SLACK_MODAL, 'view.close'),
    example: {
      ok: true,
      view: {
        id: 'VMHU10V25', team_id: 'T8N4K1JN', type: 'modal', title: { type: 'plain_text', text: 'Quite a plain modal' }, submit: { type: 'plain_text', text: 'Create' }, blocks: [], private_metadata: 'Shh it is a secret', callback_id: 'identify_your_modals', external_id: '',
        state: { values: {} }, hash: '156772938.1827394', clear_on_close: false, notify_on_close: false, root_view_id: 'VMHU10V25', app_id: 'AA4928AQ', bot_id: 'BA13894H',
      },
    },
  },
  notOpened: { name: 'a dialog that is refused', source: `${SLACK}/views.open`, example: { ok: false, error: 'invalid_arguments', response_metadata: { messages: ['invalid `trigger_id`'] } } },
  error: { name: 'an error', source: `${SLACK}/conversations.replies`, example: { ok: false, error: 'thread_not_found' } },
  tooMany: { name: 'too many requests', source: 'https://docs.slack.dev/apis/web-api/rate-limits', example: { ok: false, error: 'ratelimited' } },
  action: {
    name: 'an action on a message', source: SLACK_SHORTCUT, also: { ...from(SLACK_SHORTCUT, 'action_ts', 'user.username', 'user.team_id'), ...from(SLACK_ACTIONS, 'api_app_id', 'message_ts'), ...from(SLACK_MESSAGE, 'message.thread_ts', 'message.reply_count', 'message.subscribed', 'message.edited') },
    example: {
      token: 'Nj2rfC2hU8mAfgaJLemZgO7H', callback_id: 'chirp_message', type: 'message_action', trigger_id: '13345224609.8534564800.6f8ab1f53e13d0cd15f96106292d5536', response_url: 'https://hooks.slack.com/app-actions/T0MJR11A4/21974584944/yk1S9ndf35Q1flupVG5JbpM6', // gitleaks:allow: a test value, not a secret (OPS-05)
      team: { id: 'T0MJRM1A7', domain: 'pandamonium' }, channel: { id: 'D0LFFBKLZ', name: 'cats' }, user: { id: 'U0D15K92L', name: 'dr_maomao' }, message: { type: 'message', user: 'U0MJRG1AL', ts: '1516229207.000133', text: "World's smallest big cat!" },
    },
  },
  submitted: {
    name: 'a dialog whose button was pressed', source: SLACK_SUBMIT, also: { ...from(SLACK_SUBMIT, 'api_app_id', 'view.state.values'), ...from(SLACK_ACTIONS, 'token', 'trigger_id', 'user.name', 'user.team_id'), ...from(SLACK_MODAL, 'view.close') },
    example: {
      type: 'view_submission', team: { id: 'T1234567', domain: 'example-domain' }, user: { id: 'U1234567', username: 'example-user' },
      view: { id: 'VNHU13V36', type: 'modal', title: { type: 'plain_text', text: 'Modal Title' }, submit: { type: 'plain_text', text: 'Submit' }, blocks: [], private_metadata: 'shhh-its-secret', callback_id: 'modal-with-inputs', state: { values: {} }, hash: '156663117.cd33ad1f' },
    },
  },
} satisfies Record<string, Documented>

const TEAMS_PLATFORM = 'https://learn.microsoft.com/en-us/microsoftteams/platform'
const TEAMS_ACTION = `${TEAMS_PLATFORM}/messaging-extensions/how-to/action-commands/create-task-module`
const BOT_AUTH = 'https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-authentication'
/** No page of the REST API shows it: the reference of Microsoft's own library, which asks `v3/teams/{teamId}`, lists its fields. */
const TEAM_DETAILS = 'https://learn.microsoft.com/en-us/javascript/api/botframework-schema/teamdetails?view=botbuilder-ts-latest'
const TEAM_INFO = 'https://learn.microsoft.com/en-us/javascript/api/botframework-schema/teaminfo?view=botbuilder-ts-latest'
const ATTACHMENT = `${LEARN}/resources/chatmessageattachment?view=graph-rest-1.0`
const MENTION = `${LEARN}/resources/chatmessagemention?view=graph-rest-1.0`
const teamsPerson = { '@odata.type': '#microsoft.graph.teamworkUserIdentity', id: '8ea0e38b-efb3-4757-924a-5f94061cf8c2', displayName: 'Robin Kline', userIdentityType: 'aadUser', tenantId: 'e61ef81e-8bd8-476a-92e8-4a62f8426fca' }
const teamsReply = {
  id: '1616989753153', replyToId: '1616989510408', etag: '1616989753153', messageType: 'message', createdDateTime: '2021-03-29T03:49:13.153Z', lastModifiedDateTime: '2021-03-29T03:49:13.153Z', lastEditedDateTime: null, deletedDateTime: null, subject: null, summary: null, chatId: null, importance: 'normal', locale: 'en-us',
  webUrl: 'https://teams.microsoft.com/l/message/19%3A4a95f7d8db4c4e7fae857bcebe0623e6%40thread.tacv2/1616989753153?groupId=fbe2bf47-16c8-47cf-b4a5-4b9b187c508b&tenantId=2432b57b-0abd-43db-aa7b-16eadd115d34&createdTime=1616989753153&parentMessageId=1616989510408',
  policyViolation: null, eventDetail: null, from: { application: null, device: null, user: teamsPerson }, body: { contentType: 'text', content: 'Reply3' }, channelIdentity: { teamId: 'fbe2bf47-16c8-47cf-b4a5-4b9b187c508b', channelId: '19:4a95f7d8db4c4e7fae857bcebe0623e6@thread.tacv2' }, attachments: [], mentions: [], reactions: [], messageHistory: [],
}
const teamsContext = '@odata.context'

export const TEAMS_ANSWERS = {
  message: { name: 'the first message of a thread', source: `${LEARN}/chatmessage-get?view=graph-rest-1.0`, also: from(ODATA, teamsContext), example: { ...teamsReply, replyToId: null } },
  replies: {
    name: 'the answers of a thread', source: `${LEARN}/chatmessage-list-replies?view=graph-rest-1.0`, also: { ...from(ODATA, '@odata.nextLink') },
    example: { [teamsContext]: 'https://graph.microsoft.com/v1.0/$metadata#…', '@odata.count': 3, value: [teamsReply] },
  },
  attachment: { name: 'something attached to a message', source: `${LEARN}/chatmessage-get?view=graph-rest-1.0`, also: from(ATTACHMENT, 'contentUrl', 'name'), example: { id: '1727881360458', contentType: 'forwardedMessageReference', contentUrl: null, content: null, name: null, thumbnailUrl: null, teamsAppId: null } },
  mention: {
    name: 'somebody who is mentioned', source: `${LEARN}/chatmessage-get?view=graph-rest-1.0`, also: from(MENTION, 'mentioned.user'),
    example: { id: 0, mentionText: 'Everyone', mentioned: { application: null, device: null, user: null, tag: null, conversation: null } },
  },
  members: {
    name: 'the people of a channel', source: `${LEARN}/channel-list-allmembers?view=graph-rest-1.0`, also: from(ODATA, '@odata.nextLink'),
    example: {
      [teamsContext]: 'https://graph.microsoft.com/v1.0/$metadata#…', '@odata.count': 2,
      value: [{ '@odata.type': '#microsoft.graph.aadUserConversationMember', '@microsoft.graph.originalSourceMembershipUrl': 'https://graph.microsoft.com/v1.0/tenants/…', id: 'MmFiOWM3OTYtMjkwMi00NWY4', roles: [], displayName: 'Caleb Foster', userId: 'eef9cb36-06de-469b-87cd-70f4cbe32d14', email: 'calfos@contoso.com', tenantId: 'df81db53-c7e2-418a-8803-0e68d4b88607' }],
    },
  },
  channel: {
    name: 'a channel', source: `${LEARN}/channel-get?view=graph-rest-1.0`, also: from(ODATA, teamsContext),
    example: { id: '19:561fbdbbfca848a484f0a6f00ce9dbbd@thread.tacv2', createdDateTime: '2020-05-27T19:22:25.692Z', displayName: 'General', description: null, membershipType: 'standard', layoutType: 'post', isArchived: false },
  },
  channelName: { name: 'one property of a channel', source: `${LEARN}/channel-get?view=graph-rest-1.0`, example: { [teamsContext]: 'https://graph.microsoft.com/v1.0/$metadata#…', displayName: 'General' } },
  team: { name: 'a team at the Bot Connector', source: TEAM_DETAILS, example: { id: '19:acca514e83cb497e960e0b014d405336@thread.skype', name: 'Shop', aadGroupId: '2ab9c796-2902-45f8-b712-7c5a63cf41c4', type: 'standard' } },
  botToken: { name: 'a token for the Bot Connector', source: BOT_AUTH, example: { token_type: 'Bearer', expires_in: 3600, ext_expires_in: 3600, access_token: 'eyJhbGciOiJIUzI1Ni...' } }, // gitleaks:allow: a test value, not a secret (OPS-05)
  metadata: {
    name: 'where the keys of the Bot Connector are', source: BOT_AUTH,
    example: { issuer: 'https://api.botframework.com', authorization_endpoint: 'https://invalid.botframework.com', jwks_uri: 'https://login.botframework.com/v1/.well-known/keys', id_token_signing_alg_values_supported: ['RS256'], token_endpoint_auth_methods_supported: ['private_key_jwt'] },
  },
  tokenHead: { name: 'the head of a token that Teams sends', source: BOT_AUTH, example: { typ: 'JWT', alg: 'RS256', x5t: 'a key', kid: 'a key' } },
  /** The page writes the claim `serviceUrl`; the libraries of Microsoft read `serviceurl` (`AuthenticationConstants.ServiceUrlClaim`), which is what is sent. */
  tokenWords: { name: 'what such a token says', source: BOT_AUTH, also: from(BOT_AUTH, 'serviceurl'), example: { aud: 'an app', iss: 'https://api.botframework.com', nbf: 1481049243, exp: 1481053143 } },
  action: {
    name: 'an action on a message', source: TEAMS_ACTION, also: { ...from(TEAMS_ACTION, 'timestamp', 'channelId', 'serviceUrl', 'locale', 'recipient', 'value.messagePayload.subject'), ...from(TEAM_INFO, 'channelData.team.aadGroupId') },
    example: {
      type: 'invoke', id: 'f:19ccc884-c792-35ef-2f40-d0ff43dcca71', from: { id: '29:1aBjVi5MwCFfhPIV03E5uDdfpBFXp', name: 'Olo Brockhouse', aadObjectId: 'b130c271-d2eb-45f9-83ab-9eb3fe3788bc' },
      conversation: { isGroup: true, conversationType: 'channel', id: '19:6decf54d86d945e4b3924b63a9161a78@thread.skype;messageid=1611060744833', name: 'parsable', tenantId: '0d9b645f-597b-41f0-a2a3-ef103fbd91bb' },
      channelData: { channel: { id: '19:6decf54d86d945e4b3924b63a9161a78@thread.skype' }, team: { id: '19:acca514e83cb497e960e0b014d405336@thread.skype' }, tenant: { id: '0d9b645f-597b-41f0-a2a3-ef103fbd91bb' }, source: { name: 'compose' } },
      value: {
        commandId: 'TEst', commandContext: 'message', requestId: '7f7d22efe5414818becebcec649a7912', context: { theme: 'default' },
        messagePayload: {
          linkToMessage: 'https://teams.microsoft.com/l/message/19:6decf54d86d945e4b3924b63a9161a78@thread.skype/1611060744833', id: '1611060744833', replyToId: null, createdDateTime: '2021-01-19T12:52:24.833Z', lastModifiedDateTime: null, deleted: false, summary: null, importance: 'normal', locale: 'en-us',
          body: { contentType: 'html', content: '<div>Hi</div>' }, from: { device: null, conversation: null, user: { userIdentityType: 'aadUser', id: 'b130c271-d2eb-45f9-83ab-9eb3fe3788bc', displayName: 'Olo Brockhouse' }, application: null }, reactions: [], mentions: [], attachments: [],
        },
      },
      name: 'composeExtension/fetchTask',
    },
  },
  submitted: {
    name: 'a dialog whose button was pressed', source: `${TEAMS_PLATFORM}/messaging-extensions/how-to/action-commands/respond-to-task-module-submit`,
    also: { ...from(TEAMS_ACTION, 'type', 'id', 'timestamp', 'channelId', 'locale', 'from', 'recipient', 'channelData', 'conversation', 'value.requestId', 'value.messagePayload', 'value.data') },
    example: { name: 'composeExtension/submitAction', serviceUrl: 'https://smba.trafficmanager.net/amer/', value: { commandId: 'giveKudos', commandContext: 'compose', context: { theme: 'default' }, data: {} }, conversation: { id: '19:7705841b240044b297123ad7f9c99217@thread.skype' } },
  },
} satisfies Record<string, Documented>

const ZOOM = 'https://developers.zoom.us/docs/api/meetings/'
const MEET = 'https://developers.google.com/workspace/meet/api/reference/rest/v2/conferenceRecords'
const EVENT = 'https://developers.google.com/workspace/calendar/api/v3/reference/events'
const TRANSCRIPT = `${LEARN}/resources/calltranscript?view=graph-rest-1.0`
/**
 * Where people have their meetings (KNW-6, #1945). The pages of Zoom and Google show the fields and their types and no answer, so those
 * examples have made-up values; of Microsoft's long examples there is what Nexgile reads.
 */
export const MEETING_ANSWERS = {
  calendar: {
    name: "a person's calendar, with the fields that are asked for", source: `${LEARN}/user-list-calendarview?view=graph-rest-1.0`,
    also: { ...from(`${LEARN}/resources/event?view=graph-rest-1.0`, 'value.isCancelled', 'value.seriesMasterId', 'value.attendees', 'value.onlineMeetingUrl', 'value.sensitivity', 'value.isOrganizer'), '@odata.nextLink': ODATA },
    example: {
      '@odata.context': 'https://graph.microsoft.com/v1.0/$metadata#users(…)/calendarView',
      value: [{
        '@odata.etag': 'W/"ZlnW4RIAV06KYYwlrfNZvQAAKGWwbw=="', id: 'AAMkAGI1AAAoZDOFAAA=', subject: 'Orientation', type: 'singleInstance', isOnlineMeeting: true,
        start: { dateTime: '2017-01-01T10:00:00.0000000', timeZone: 'UTC' }, end: { dateTime: '2017-01-01T11:00:00.0000000', timeZone: 'UTC' },
        onlineMeeting: { joinUrl: 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_NTg0NmQ3' }, organizer: { emailAddress: { name: 'Mia Member', address: 'mia@fabrikam.test' } },
      }],
    },
  },
  onlineMeeting: {
    name: 'a meeting by the address to join it', source: `${LEARN}/onlinemeeting-get?view=graph-rest-1.0`, also: { '@odata.context': ODATA },
    example: { value: [{ id: 'dc17674c-81d9-4adb-bfb2-8f6a442e4622_19:meeting_MGQ4@thread.v2', creationDateTime: '2020-09-29T22:35:33.1594516Z', startDateTime: '2020-09-29T22:35:31.389759Z', endDateTime: '2020-09-29T23:35:31.389759Z', joinWebUrl: 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_MGQ4', subject: null }] },
  },
  transcripts: {
    name: 'the transcripts of a meeting', source: `${LEARN}/onlinemeeting-list-transcripts?view=graph-rest-1.0`, also: { '@odata.nextLink': ODATA, 'value.meetingOrganizer': TRANSCRIPT },
    example: {
      '@odata.context': "https://graph.microsoft.com/v1.0/$metadata#users('ba321e0d')/onlineMeetings('MSo1N2Y5')/transcripts", '@odata.count': 3,
      value: [{ id: 'MSMjMCMjZDAwYWU3NjUt', meetingId: 'MSo1N2Y5ZGFjYy03MWJm', callId: 'af630fe0-04d3-4559-8cf9-91fe45e36296', createdDateTime: '2021-09-17T06:09:24.8968037Z', endDateTime: '2023-04-10T08:27:25.2346000Z', contentCorrelationId: 'bc842d7a-2f6e-4b18-a1c7-73ef91d5c8e3', transcriptContentUrl: 'https://graph.microsoft.com/v1.0/$metadata#…/content' }],
    },
  },
  transcriptsOff: {
    name: 'a company that keeps transcripts from programs', source: `${LEARN}/onlinemeeting-list-transcripts?view=graph-rest-1.0`,
    also: from('https://learn.microsoft.com/en-us/graph/errors', 'error.innerError.date', 'error.innerError.request-id', 'error.innerError.client-request-id'),
    example: { error: { code: 'Forbidden', message: 'Graph API access to transcripts is disabled for this tenant.', innerError: { code: 'GraphAccessToTranscriptsDisabled' } } },
  },
  speakersOff: {
    name: 'a company that does not tell programs who spoke', source: 'https://learn.microsoft.com/en-us/microsoftteams/meeting-transcript-api-access',
    also: from('https://learn.microsoft.com/en-us/graph/errors', 'error.innererror.date', 'error.innererror.request-id', 'error.innererror.client-request-id'),
    // the page about the transcript writes `innerError`, the one about errors `innererror`
    example: { error: { code: 'Forbidden', message: 'Speaker attribution is not allowed for this tenant.', innererror: { code: 'SpeakerAttributionNotAllowed' } } },
  },
  noMailbox: {
    // no page of the reference has it; it is what Exchange answers, as people asked Microsoft about it
    name: 'an account without a calendar', source: 'https://learn.microsoft.com/en-us/answers/questions/1161425/graph-api-mailboxnotenabledforrestapi-the-mailbox',
    also: from('https://learn.microsoft.com/en-us/graph/errors', 'error.innerError.date', 'error.innerError.request-id', 'error.innerError.client-request-id'),
    example: { error: { code: 'MailboxNotEnabledForRESTAPI', message: 'The mailbox is either inactive, soft-deleted, or is hosted on-premise.', innerError: {} } },
  },
  zoomRefuses: { name: 'what Zoom says for no', source: 'https://developers.zoom.us/docs/api/errors/', example: { code: 3001, message: 'Meeting does not exist.' } },
  recordings: {
    name: "a person's recordings", source: ZOOM,
    also: from(ZOOM, 'meetings.timezone', 'meetings.recording_files.status'),
    example: {
      from: '2026-12-01', to: '2026-12-28', next_page_token: '', page_count: 1, page_size: 30, total_records: 1,
      meetings: [{
        account_id: 'Cx3wERazSgup7ZWRHQM8-w', duration: 20, host_id: '_0ctZtY0REqWalTmwvrdIw', id: 6_840_331_990, recording_count: 2, share_url: 'https://example.com/rec/share/abc', start_time: '2026-12-22T05:18:12Z', topic: 'Weekly', total_size: 22, type: '8', uuid: 'BOKXuumlTAGXuqwr3bLyuQ==',
        recording_files: [{ download_url: 'https://example.com/rec/download/abc', file_extension: 'VTT', file_size: 7220, file_type: 'TRANSCRIPT', id: '72576a1f-4e66-4a77-87c4-f13f9808bd76', meeting_id: 'L0AGOEPVR9m5WSOOs/d+FQ==', play_url: 'https://example.com/rec/play/abc', recording_end: '2026-12-22T05:41:36Z', recording_start: '2026-12-22T05:18:12Z', recording_type: 'audio_transcript' }],
      }],
    },
  },
  pastParticipants: {
    name: 'who was in a meeting', source: ZOOM,
    example: {
      next_page_token: '', page_count: 1, page_size: 30, total_records: 1,
      participants: [{ id: '30R7kT7bTIKSNUFEuH_Qlg', name: 'Mia Member', user_id: '27423744', registrant_id: '', user_email: 'mia@fabrikam.test', join_time: '2026-12-22T05:18:12Z', leave_time: '2026-12-22T05:41:36Z', duration: 259, failover: false, status: 'in_meeting', internal_user: false }],
    },
  },
  events: {
    name: 'the events of a calendar, with the fields that are asked for', source: EVENT, also: from(EVENT, 'items.recurringEventId', 'items.visibility', 'items.organizer.self', 'items.attendees.self'),
    example: {
      items: [{
        id: 'c9ab', status: 'confirmed', summary: 'Weekly', start: { dateTime: '2026-12-22T05:00:00Z', timeZone: 'UTC' }, end: { dateTime: '2026-12-22T06:00:00Z', timeZone: 'UTC' }, organizer: { email: 'mia@fabrikam.test', displayName: 'Mia Member' },
        attendees: [{ email: 'mia@fabrikam.test', displayName: 'Mia Member' }], conferenceData: { conferenceId: 'aaa-bbbb-ccc', conferenceSolution: { key: { type: 'hangoutsMeet' } } },
      }],
    },
  },
  conferenceRecords: {
    name: 'the meetings that took place', source: MEET,
    example: { conferenceRecords: [{ name: 'conferenceRecords/abc', startTime: '2026-12-22T05:00:00Z', endTime: '2026-12-22T06:00:00Z', expireTime: '2027-01-21T06:00:00Z', space: 'spaces/abc' }] },
  },
  participants: {
    name: 'who was in it', source: `${MEET}.participants`, also: from(`${MEET}.participants`, 'participants.anonymousUser', 'participants.phoneUser', 'participants.signedinUser'),
    example: { participants: [{ name: 'conferenceRecords/abc/participants/1', earliestStartTime: '2026-12-22T05:00:00Z', latestEndTime: '2026-12-22T06:00:00Z' }] },
  },
  meetTranscripts: {
    name: 'its transcripts', source: `${MEET}.transcripts`,
    example: { transcripts: [{ name: 'conferenceRecords/abc/transcripts/1', state: 'FILE_GENERATED', startTime: '2026-12-22T05:00:00Z', endTime: '2026-12-22T06:00:00Z', docsDestination: { document: 'abc', exportUri: 'https://docs.google.com/document/d/abc/view' } }] },
  },
  entries: {
    name: 'the lines of a transcript', source: `${MEET}.transcripts.entries`,
    example: { transcriptEntries: [{ name: 'conferenceRecords/abc/transcripts/1/entries/1', participant: 'conferenceRecords/abc/participants/1', text: 'Good morning.', languageCode: 'en-US', startTime: '2026-12-22T05:00:01Z', endTime: '2026-12-22T05:00:02Z' }] },
  },
} satisfies Record<string, Documented>
