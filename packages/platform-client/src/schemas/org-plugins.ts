/**
 * CTL-14: which plugins an organisation lets its work use, and the ones that it gives out (docs/cloud/plugin-rules.md), behind `cloud.plugin_rules`.
 *
 * GET    /api/v1/orgs/:orgId/plugin-rules                                 orgPlugins.rules               rules.manage   token scope rules:write
 * PATCH  /api/v1/orgs/:orgId/plugin-rules                                 orgPlugins.setRules            rules.manage   token scope rules:write
 * GET    /api/v1/orgs/:orgId/plugins                                      orgPlugins.list                rules.manage   token scope rules:write
 * GET    /api/v1/orgs/:orgId/plugins/:pluginId                            orgPlugins.get                 rules.manage   token scope rules:write
 * POST   /api/v1/orgs/:orgId/plugins/from-file                            orgPlugins.fromFile            rules.manage   token scope rules:write
 * POST   /api/v1/orgs/:orgId/plugins/from-repository                      orgPlugins.fromRepository      rules.manage   token scope rules:write
 * POST   /api/v1/orgs/:orgId/plugins/forbidden                            orgPlugins.forbid              rules.manage   token scope rules:write
 * PATCH  /api/v1/orgs/:orgId/plugins/:pluginId                            orgPlugins.update              rules.manage   token scope rules:write
 * POST   /api/v1/orgs/:orgId/plugins/take-over                            orgPlugins.takeOver            rules.manage   token scope rules:write
 * POST   /api/v1/orgs/:orgId/plugins/:pluginId/look                       orgPlugins.look                rules.manage   token scope rules:write
 * DELETE /api/v1/orgs/:orgId/plugins/:pluginId                            orgPlugins.remove              rules.manage   token scope rules:write
 * POST   /api/v1/orgs/:orgId/plugin-marketplaces                          orgPlugins.addMarketplace      rules.manage   token scope rules:write
 * PATCH  /api/v1/orgs/:orgId/plugin-marketplaces/:marketplaceId           orgPlugins.updateMarketplace   rules.manage   token scope rules:write
 * POST   /api/v1/orgs/:orgId/plugin-marketplaces/:marketplaceId/look      orgPlugins.lookMarketplace     rules.manage   token scope rules:write
 * DELETE /api/v1/orgs/:orgId/plugin-marketplaces/:marketplaceId           orgPlugins.removeMarketplace   rules.manage   token scope rules:write
 * POST   /api/v1/orgs/:orgId/plugin-rules/mine                            orgPlugins.mine                workspace.list the desktop app, with the scope workspaces:connect
 * GET    /api/v1/orgs/:orgId/plugins/:pluginId/versions/:number/bundle    orgPlugins.bundle              workspace.list the desktop app, with the scope workspaces:connect
 *
 * A plugin is code, so each version of one is read, looked at and kept by the platform before anybody may use it: what it may do stands in `brings`, read from
 * its files and not from its words. An administrator takes a version over; only that one is used, and only while each of its files is the same. A newer one
 * (`news`) says what is different and waits. `expectedVersion` is the `revision` that the page read: another one answers 409 `conflict` with
 * `details: { reason: 'version_conflict', currentVersion }`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { LibraryScanReport } from '../skills-library.ts'
import { Id, isOneLine, ONE_LINE_MESSAGE, Timestamp } from './common.ts'

/** The name of a plugin: lowercase letters, digits and hyphens, as `PLUGIN_NAME_PATTERN` of `@nexgile/shared/plugins` says (its test checks this copy). */
export const ORG_PLUGIN_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/

const MB = 1024 * 1024
export const ORG_PLUGIN_LIMITS = {
  /** Plugins on the list of an organisation, and marketplaces. */
  plugins: 1_000,
  marketplaces: 50,
  /** Plugins that are read out of one marketplace. */
  ofMarketplace: 300,
  /** Of one version: its files, all of them unpacked, one of them, and the file that somebody hands over. */
  files: 2_000,
  bytes: 50 * MB,
  fileBytes: 20 * MB,
  upload: 50 * MB,
  /** Versions of a plugin that stay, beside the one that is used: to go back to. */
  versions: 10,
  /** Entries of each kind that are told of what a plugin may do. */
  brings: 200,
  page: 50,
  name: 64,
  address: 500,
  description: 1_000,
} as const

export const PLUGINS_ALLOWED = ['all', 'list', 'none'] as const
export type PluginsAllowed = (typeof PLUGINS_ALLOWED)[number]
/** `everybody`: in each workspace, and nobody there removes it. `forbidden` counts where all others are allowed. */
export const ORG_PLUGIN_STANDINGS = ['everybody', 'recommended', 'allowed', 'forbidden'] as const
export type OrgPluginStanding = (typeof ORG_PLUGIN_STANDINGS)[number]

const Count = z.number().int().min(0)
const Revision = z.number().int().min(1).max(2_147_483_647)
const Line = (max: number) => z.string().max(max)
const PersonName = z.strictObject({ id: Id, name: z.string().max(200) })
export const OrgPluginName = z.string().trim().regex(ORG_PLUGIN_NAME, 'must be lowercase letters, digits and hyphens')

/** What a plugin may do, read from its files. Each list is as long as `ORG_PLUGIN_LIMITS.brings` at most; `more` says how many entries were left out. */
export const PluginBrings = z.strictObject({
  /** The commands that run by themselves: at which event, and for which tools. */
  hooks: z.array(z.strictObject({ event: Line(60), when: Line(300).nullable(), runs: Line(1_000) })),
  commands: z.array(Line(200)),
  agents: z.array(Line(200)),
  skills: z.array(Line(200)),
  /** Connections: a program that is started (`program`), an address (`address`), or a folder. */
  sources: z.array(z.strictObject({ name: Line(200), kind: z.enum(['program', 'address', 'folder']), reaches: Line(1_000) })),
  /** Every host that stands in a file that is no text for people. */
  addresses: z.array(Line(253)),
  /** Programs that its hooks and sources start, which a machine has to have. */
  programs: z.array(Line(200)),
  /** Files that a machine runs, and files that nobody can read as text. */
  scripts: z.array(Line(500)),
  binaries: z.array(Line(500)),
  /** It writes into what the agent is told, whenever its words come up in a message. */
  instructs: z.boolean(),
  more: Count,
})
export type PluginBrings = z.infer<typeof PluginBrings>

/** What one version has that the other has not. */
export const PluginChanges = z.strictObject({
  added: PluginBrings,
  gone: PluginBrings,
  /** Files that are new, gone, or different. */
  files: z.strictObject({ added: Count, gone: Count, changed: Count }),
})
export type PluginChanges = z.infer<typeof PluginChanges>

export const OrgPluginVersion = z.strictObject({
  /** 1 for the first one of this plugin that was read. */
  number: z.number().int().min(1),
  /** As its manifest says; many say none. */
  version: Line(100).nullable(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  bytes: Count,
  files: Count,
  brings: PluginBrings,
  scan: LibraryScanReport,
  /** Of the repository that it was read from. */
  commit: Line(64).nullable(),
  foundAt: Timestamp,
  foundBy: PersonName.nullable(),
  takenAt: Timestamp.nullable(),
  takenBy: PersonName.nullable(),
})
export type OrgPluginVersion = z.infer<typeof OrgPluginVersion>

/** Where a plugin comes from. `nowhere`: only its name, or its address, is forbidden. */
export const OrgPluginFrom = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('file'), name: Line(300) }),
  z.strictObject({ kind: z.literal('repository'), address: Line(600), ref: Line(300).nullable(), path: Line(500) }),
  z.strictObject({ kind: z.literal('marketplace'), id: Id, name: Line(200), address: Line(600) }),
  z.strictObject({ kind: z.literal('nowhere'), address: Line(600).nullable() }),
])
export type OrgPluginFrom = z.infer<typeof OrgPluginFrom>

/** Why a plugin, or a marketplace, is not as it should be. `not_read`: its place did not answer as it has to, and `words` says it. */
export const OrgPluginProblem = z.strictObject({
  code: z.enum(['not_read', 'gone', 'refused']),
  words: Line(600),
  at: Timestamp,
})
export type OrgPluginProblem = z.infer<typeof OrgPluginProblem>

/** What workspaces said about the version that is used: its copy did not come, a file of it was changed there, or it needs a program that is not there. */
export const PLUGIN_TROUBLES = ['not_here', 'changed', 'program_missing'] as const
export type PluginTrouble = (typeof PLUGIN_TROUBLES)[number]

export const OrgPlugin = z.strictObject({
  id: Id,
  name: Line(ORG_PLUGIN_LIMITS.name),
  description: Line(ORG_PLUGIN_LIMITS.description),
  /** Null: it was read, and nobody has said yet what holds for it. Until then nobody gets it. */
  standing: z.enum(ORG_PLUGIN_STANDINGS).nullable(),
  from: OrgPluginFrom,
  /** The version that is used; null: none was taken over yet. */
  used: z.strictObject({ number: z.number().int().min(1), version: Line(100).nullable() }).nullable(),
  /** A newer one, and what is different in it. For a plugin of which none is used: everything that it brings. */
  news: z.strictObject({ number: z.number().int().min(1), version: Line(100).nullable(), changes: PluginChanges, risky: Count }).nullable(),
  problem: OrgPluginProblem.nullable(),
  /** In how many workspaces something is wrong with it. */
  troubles: Count,
  revision: Revision,
  updatedAt: Timestamp,
  updatedBy: PersonName.nullable(),
})
export type OrgPlugin = z.infer<typeof OrgPlugin>

export const OrgPluginDetail = z.strictObject({
  plugin: OrgPlugin,
  /** The newest first. */
  versions: z.array(OrgPluginVersion),
  /** What it may do as it is used; null: none is. */
  brings: PluginBrings.nullable(),
  troubles: z.array(z.strictObject({ workspace: z.strictObject({ id: Id, name: Line(200) }), what: z.enum(PLUGIN_TROUBLES), words: Line(300), at: Timestamp })).max(100),
  /** The sets of rules that name it, so that it is there for some work and not for other. */
  sets: z.array(z.strictObject({ id: Id, name: Line(200), gives: z.boolean() })).max(200),
})
export type OrgPluginDetail = z.infer<typeof OrgPluginDetail>

export const OrgPluginMarketplace = z.strictObject({
  id: Id,
  name: Line(200),
  address: Line(600),
  /** Null: it is being read, or nobody has said yet what holds for it. */
  standing: z.enum(['allowed', 'forbidden']).nullable(),
  state: z.enum(['reading', 'read']),
  /** How many plugins of it are here, and how many wait with something new. */
  plugins: Count,
  news: Count,
  /** Entries that could not be read, with the reason. */
  leftOut: z.array(z.strictObject({ name: Line(200), words: Line(600) })).max(ORG_PLUGIN_LIMITS.ofMarketplace),
  problem: OrgPluginProblem.nullable(),
  readAt: Timestamp.nullable(),
  revision: Revision,
})
export type OrgPluginMarketplace = z.infer<typeof OrgPluginMarketplace>

export const OrgPluginRules = z.strictObject({
  allowed: z.enum(PLUGINS_ALLOWED),
  revision: Revision,
  changedBy: PersonName.nullable(),
  changedAt: Timestamp.nullable(),
  /** `waiting`: read, and nobody has said yet what holds. `news`: a newer version of one that is used. */
  counts: z.strictObject({ everybody: Count, recommended: Count, allowed: Count, forbidden: Count, waiting: Count, news: Count }),
  marketplaces: z.array(OrgPluginMarketplace).max(ORG_PLUGIN_LIMITS.marketplaces),
  /** Workspaces that run now, and those whose machine does not hold this yet. */
  workspaces: z.strictObject({ running: Count, behind: z.array(z.strictObject({ id: Id, name: Line(200), why: z.enum(['too_old', 'not_yet']) })).max(20) }),
})
export type OrgPluginRules = z.infer<typeof OrgPluginRules>

const Address = z.string().trim().min(1).max(ORG_PLUGIN_LIMITS.address).refine(isOneLine, { message: ONE_LINE_MESSAGE })
const Standing = z.enum(ORG_PLUGIN_STANDINGS)
const PluginRef = z.string().trim().min(1).max(300).refine(isOneLine, { message: ONE_LINE_MESSAGE })
/** A folder in a repository, empty for the repository itself. */
const PluginPath = z
  .string()
  .max(500)
  .refine((path) => path === '' || path.split('/').every((part) => part !== '' && part !== '.' && part !== '..'), { message: 'must be a folder, such as tools/notes, with no slash at its begin and end' })
  .refine(isOneLine, { message: ONE_LINE_MESSAGE })

/** A plugin of the list as a program writes it (`docs/cloud/settings-api.md`). Without an address only its name is known, or it came as a file. */
export const PluginInCode = z.strictObject({
  name: OrgPluginName,
  address: Address.nullable().default(null),
  /** Null: the branch that the repository has as its default. */
  ref: PluginRef.nullable().default(null),
  path: PluginPath.default(''),
  /** Null: it waits until somebody says what holds. */
  standing: Standing.nullable().default(null),
})
export const MarketplaceInCode = z.strictObject({ address: Address, standing: z.enum(['allowed', 'forbidden']).nullable().default(null) })

export const OrgPluginQuery = z.strictObject({
  /** Part of the name, or of what it is about. */
  q: z.string().trim().max(200).default(''),
  /** `waiting` and `news`: those for which somebody has to do something. */
  show: z.enum([...ORG_PLUGIN_STANDINGS, 'waiting', 'news']).optional(),
  marketplaceId: Id.optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
})
export const PageOfOrgPlugins = z.strictObject({ plugins: z.array(OrgPlugin).max(ORG_PLUGIN_LIMITS.page), total: Count })
export type PageOfOrgPlugins = z.infer<typeof PageOfOrgPlugins>

export const UpdateOrgPluginBody = z
  .strictObject({
    /** Null: what was said is taken back, and it waits again. */
    standing: Standing.nullable().optional(),
    /** The version that is used from now on: the one that is new, or an older one to go back. */
    use: z.number().int().min(1).optional(),
    expectedVersion: Revision,
  })
  .refine((body) => body.standing !== undefined || body.use !== undefined, { message: 'must say a standing or a version' })
  .refine((body) => body.standing !== null || body.use === undefined, { message: 'takes no version: nothing is used of a plugin that waits', path: ['use'] })
export type UpdateOrgPluginBody = z.infer<typeof UpdateOrgPluginBody>

/** Signs in an upload: a zip file, or a tar file, with gzip or without. */
export const ORG_PLUGIN_UPLOAD_TYPES = ['application/zip', 'application/x-tar', 'application/gzip', 'application/octet-stream'] as const
export const ORG_PLUGIN_BUNDLE_TYPE = 'application/x-tar'

/** What the program of a person, or of a workspace, has to know to hold all this. */
export const PluginRulesToHold = z.object({
  /** Another one with each change. */
  stamp: z.number().int().min(0),
  allowed: z.enum(PLUGINS_ALLOWED),
  organization: Line(200),
  plugins: z.array(z.object({
    id: Id,
    name: Line(ORG_PLUGIN_LIMITS.name),
    standing: z.enum(['everybody', 'recommended', 'allowed']),
    description: Line(ORG_PLUGIN_LIMITS.description),
    version: Line(100).nullable(),
    number: z.number().int().min(1),
    /** Of the tar that the bundle route sends, and of the files in it (`computePluginContentHash`). */
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    contentHash: z.string().regex(/^[0-9a-f]{64}$/),
    bytes: Count,
    programs: z.array(Line(200)).max(ORG_PLUGIN_LIMITS.brings),
  })).max(ORG_PLUGIN_LIMITS.plugins),
  forbidden: z.array(z.object({ name: Line(200).nullable(), address: Line(600).nullable(), files: z.array(z.string().regex(/^[0-9a-f]{64}$/)).max(50) })).max(ORG_PLUGIN_LIMITS.plugins),
  forbiddenMarketplaces: z.array(Line(600)).max(ORG_PLUGIN_LIMITS.marketplaces),
})
export type PluginRulesToHold = z.infer<typeof PluginRulesToHold>

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/)

const Org = z.strictObject({ orgId: Id })
const One = z.strictObject({ orgId: Id, pluginId: Id })
const Market = z.strictObject({ orgId: Id, marketplaceId: Id })
const BundleParams = z.strictObject({ orgId: Id, pluginId: Id, number: z.coerce.number().int().min(1).max(2_147_483_647) })
const Expected = z.strictObject({ expectedVersion: z.coerce.number().pipe(Revision) })
const PATH = '/api/v1/orgs/:orgId'
const token = { auth: 'session_or_token', scope: 'org', scopes: ['rules:write'] } as const
/** The desktop app's sign-in holds `workspaces:connect`. */
const person = { auth: 'session_or_token', scope: 'org', scopes: ['workspaces:read', 'workspaces:connect'] } as const

export const ORG_PLUGIN_ROUTES = {
  'orgPlugins.rules': defineRoute({ id: 'orgPlugins.rules', method: 'GET', path: `${PATH}/plugin-rules`, params: Org, response: OrgPluginRules, ...token }),
  'orgPlugins.setRules': defineRoute({ id: 'orgPlugins.setRules', method: 'PATCH', path: `${PATH}/plugin-rules`, params: Org, body: z.strictObject({ allowed: z.enum(PLUGINS_ALLOWED), expectedVersion: Revision }), response: OrgPluginRules, ...token, idempotency: 'supported' }),
  'orgPlugins.list': defineRoute({ id: 'orgPlugins.list', method: 'GET', path: `${PATH}/plugins`, params: Org, query: OrgPluginQuery, response: PageOfOrgPlugins, ...token }),
  'orgPlugins.get': defineRoute({ id: 'orgPlugins.get', method: 'GET', path: `${PATH}/plugins/:pluginId`, params: One, response: OrgPluginDetail, ...token }),
  'orgPlugins.fromFile': defineRoute({
    id: 'orgPlugins.fromFile',
    method: 'POST',
    path: `${PATH}/plugins/from-file`,
    params: Org,
    query: z.strictObject({ fileName: z.string().trim().min(1).max(300).refine(isOneLine, { message: ONE_LINE_MESSAGE }) }),
    response: OrgPluginDetail,
    status: 201,
    idempotency: 'supported',
    maxBodyBytes: ORG_PLUGIN_LIMITS.upload,
    rawBody: { contentTypes: [...ORG_PLUGIN_UPLOAD_TYPES], timeoutSeconds: 300 },
    ...token,
  }),
  /**
   * `address`: a page of a repository, or of a branch or a folder in it. A private one has to be connected with the organisation. A program that knows them
   * says the branch, tag or commit (`ref`) and the folder (`path`) apart; then the address is that of the repository.
   */
  'orgPlugins.fromRepository': defineRoute({
    id: 'orgPlugins.fromRepository',
    method: 'POST',
    path: `${PATH}/plugins/from-repository`,
    params: Org,
    body: z.strictObject({ address: Address, ref: PluginRef.optional(), path: PluginPath.optional() }),
    response: OrgPluginDetail,
    status: 201,
    idempotency: 'supported',
    ...token,
  }),
  'orgPlugins.forbid': defineRoute({
    id: 'orgPlugins.forbid',
    method: 'POST',
    path: `${PATH}/plugins/forbidden`,
    params: Org,
    body: z.strictObject({ name: OrgPluginName, address: Address.optional() }),
    response: OrgPlugin,
    status: 201,
    idempotency: 'supported',
    ...token,
  }),
  'orgPlugins.update': defineRoute({ id: 'orgPlugins.update', method: 'PATCH', path: `${PATH}/plugins/:pluginId`, params: One, body: UpdateOrgPluginBody, response: OrgPluginDetail, ...token, idempotency: 'supported' }),
  /** The newest version of each of them, as the page showed it: one that is newer still is left out, and the answer says so. */
  'orgPlugins.takeOver': defineRoute({
    id: 'orgPlugins.takeOver',
    method: 'POST',
    path: `${PATH}/plugins/take-over`,
    params: Org,
    body: z.strictObject({ plugins: z.array(z.strictObject({ id: Id, number: z.number().int().min(1) })).min(1).max(ORG_PLUGIN_LIMITS.page) }),
    response: z.strictObject({ taken: Count, left: z.array(z.strictObject({ id: Id, why: z.enum(['gone', 'newer']) })) }),
    ...token,
    idempotency: 'supported',
  }),
  'orgPlugins.look': defineRoute({ id: 'orgPlugins.look', method: 'POST', path: `${PATH}/plugins/:pluginId/look`, params: One, response: OrgPluginDetail, ...token }),
  'orgPlugins.remove': defineRoute({ id: 'orgPlugins.remove', method: 'DELETE', path: `${PATH}/plugins/:pluginId`, params: One, query: Expected, response: z.undefined(), status: 204, ...token }),
  'orgPlugins.addMarketplace': defineRoute({ id: 'orgPlugins.addMarketplace', method: 'POST', path: `${PATH}/plugin-marketplaces`, params: Org, body: z.strictObject({ address: Address, forbid: z.boolean().default(false) }), response: OrgPluginMarketplace, status: 201, idempotency: 'supported', ...token }),
  /** With `allowed`, every plugin of it that nobody has said anything about yet is allowed, in the version that was read. */
  'orgPlugins.updateMarketplace': defineRoute({ id: 'orgPlugins.updateMarketplace', method: 'PATCH', path: `${PATH}/plugin-marketplaces/:marketplaceId`, params: Market, body: z.strictObject({ standing: z.enum(['allowed', 'forbidden']).nullable(), expectedVersion: Revision }), response: OrgPluginMarketplace, ...token, idempotency: 'supported' }),
  'orgPlugins.lookMarketplace': defineRoute({ id: 'orgPlugins.lookMarketplace', method: 'POST', path: `${PATH}/plugin-marketplaces/:marketplaceId/look`, params: Market, response: OrgPluginMarketplace, ...token }),
  /** Its plugins go with it, but for those of which somebody said on their own what holds. */
  'orgPlugins.removeMarketplace': defineRoute({ id: 'orgPlugins.removeMarketplace', method: 'DELETE', path: `${PATH}/plugin-marketplaces/:marketplaceId`, params: Market, query: Expected, response: z.undefined(), status: 204, ...token }),
  /**
   * For the program on a person's own computer: what the organisation says about plugins, and which of the repositories there are connected with it, so that
   * the work with them follows its rules.
   */
  'orgPlugins.mine': defineRoute({
    id: 'orgPlugins.mine',
    method: 'POST',
    path: `${PATH}/plugin-rules/mine`,
    params: Org,
    /** SHA-256 of `repositoryKey` of each address: which repositories somebody has beside those of the organisation is not its business. `known`: the last `stamp`. */
    body: z.strictObject({ repositories: z.array(Sha256).max(500), known: z.string().max(64).nullable() }),
    /** `rules` is left out while it is what `known` says, and null where nobody made any. `here`: those of the repositories that the organisation connected. */
    response: z.object({ stamp: z.string().max(64), rules: PluginRulesToHold.nullable().optional(), here: z.array(Sha256).max(500) }),
    ...person,
  }),
  'orgPlugins.bundle': defineRoute({ id: 'orgPlugins.bundle', method: 'GET', path: `${PATH}/plugins/:pluginId/versions/:number/bundle`, params: BundleParams, response: { kind: 'stream', contentTypes: [ORG_PLUGIN_BUNDLE_TYPE] }, ...person }),
} as const
