/**
 * The rights that a call in a workspace needs (CTL-3, docs/cloud/roles.md#in-a-workspace).
 *
 * An organisation puts its own roles together from rights, and those of the group `cowork` count in a workspace. Work there needs both: the place
 * on the workspace's access list (`minRole`), and the rights that stand beside it in `CLOUD_CHANNELS`. Whoever has one of the built-in roles of the
 * organisation that may work in workspaces has every right, so for them the place alone decides, as before there were own roles.
 *
 * `callNeeds(channel, args)` is the one question. The gateway of platform-api asks it before a call reaches a runner, so a runner of an older
 * image is safe too; the runner's channel guard asks it again; the web app asks it for what it offers.
 *
 * Some calls do several things. What their arguments say decides for these (`MORE_BY_ARGUMENTS`, `OTHER_BY_ARGUMENTS`).
 *
 * Browser-safe: no Node imports.
 */
import { CLOUD_CHANNELS, cloudChannel, type CloudChannelEntry } from './cloud-availability'
import { EDITOR_COMMANDS_THAT_SHOW } from './editor-commands'

/** The same list as `COWORK_RIGHTS` of `@nexgile/platform-client`, which a test holds against this one: this package is part of the desktop app and may not import that one. */
export const CLOUD_RIGHTS = [
  'cowork.threads.start',
  'cowork.comment',
  'cowork.approve',
  'cowork.merge',
  'cowork.files.change',
  'cowork.terminal',
  'cowork.browser.use',
  'cowork.browser.sign_ins',
  'cowork.sources.use',
  'cowork.settings',
] as const
export type CloudRight = (typeof CLOUD_RIGHTS)[number]

/** A right, or several of which one is enough. */
export type CloudNeed = CloudRight | readonly CloudRight[]

const START = 'cowork.threads.start'
const COMMENT = 'cowork.comment'
const APPROVE = 'cowork.approve'
const MERGE = 'cowork.merge'
const FILES = 'cowork.files.change'
const SOURCES = 'cowork.sources.use'
const SETTINGS = 'cowork.settings'
const TERMINAL = 'cowork.terminal'

const fieldOf = (value: unknown, name: string): unknown => (typeof value === 'object' && value !== null && Object.hasOwn(value, name) ? (value as Record<string, unknown>)[name] : undefined)

/**
 * The permission modes in which nobody has approved anything ahead: the agent asks a person, or its reviewer decides (`guarded`, Auto). In every other one
 * ("Edit automatically", "Skip all approvals", and a name that this version does not know) the person who chooses it answers for all that comes.
 */
const ASKING_MODES: ReadonlySet<string> = new Set(['safe', 'explore', 'plan', 'ask', 'ask-to-edit', 'manual', 'default', 'guarded', 'auto'])
/** What choosing this permission mode needs beside the rest. */
export const permissionModeNeeds = (mode: unknown): readonly CloudNeed[] => (mode === undefined || mode === null || (typeof mode === 'string' && ASKING_MODES.has(mode)) ? [] : [APPROVE])

/** A chat's commands. One that is not here is work in the chat. */
const SESSION_COMMANDS: Readonly<Record<string, (command: unknown) => readonly CloudNeed[]>> = {
  // the page itself: what is shown, read or copied
  markRead: () => [],
  markUnread: () => [],
  setActiveViewing: () => [],
  showInFinder: () => [],
  copyPath: () => [],
  exportMarkdown: () => [],
  exportHtml: () => [],
  listCheckpoints: () => [],
  previewCheckpointRestore: () => [],
  // comments
  addAnnotation: () => [[COMMENT, START]],
  removeAnnotation: () => [[COMMENT, START]],
  updateAnnotation: () => [[COMMENT, START]],
  toggleReaction: () => [[COMMENT, START]],
  // the answers to what an agent asks
  setPermissionMode: (command) => [START, ...permissionModeNeeds(fieldOf(command, 'mode') ?? 'unknown')],
  planExitChoice: (command) => [START, ...(fieldOf(command, 'choice') === 'refine' ? [] : [APPROVE] as const)],
  setPendingPlanExecution: () => [START, APPROVE],
  respondHookConfirm: () => [APPROVE],
  // files
  saveUiPreviewToProject: () => [FILES],
  restoreCheckpoint: () => [FILES],
  editCheckpointMessage: () => [START, FILES],
  revertLatestTurn: () => [FILES],
  // what the chat may reach, and what stays for everybody
  answerSourceSignIn: (command) => (fieldOf(command, 'answer') === 'signed_in' ? [SOURCES] : [[START, SOURCES]]),
  setSources: (command) => (isEmpty(fieldOf(command, 'sourceSlugs')) ? [START] : [START, SOURCES]),
  skillProposalAction: (command) => (fieldOf(command, 'action') === 'save' || fieldOf(command, 'action') === 'turnOff' ? [SETTINGS] : [START]),
  editorCommand: (command) => {
    const kind = fieldOf(fieldOf(command, 'request'), 'kind')
    if (EDITOR_COMMANDS_THAT_SHOW.has(kind)) return []
    return kind === 'importApply' || kind === 'migrateApply' ? [SETTINGS] : [START]
  },
}
const isEmpty = (list: unknown): boolean => list === undefined || (Array.isArray(list) && list.length === 0)

/** What a card of the project chat asks a person: to let work begin, to take a decision, or to keep something for everybody. */
const CARD_ACTIONS: Readonly<Record<string, readonly CloudNeed[]>> = {
  start_plan: [START, APPROVE],
  choose: [APPROVE],
  save: [APPROVE, SETTINGS],
  remove: [APPROVE],
  update_setup: [APPROVE, SETTINGS],
}

/**
 * AUT-7: how a goal is measured: a command runs in the workspace without a question, and a source is asked in the person's name. Whether they may ask for a number
 * of the company map is no right of the workspace: the platform looks at it each time.
 */
const goalNeeds = ([, , goal]: readonly unknown[]): readonly CloudNeed[] => {
  const guards = fieldOf(goal, 'guards')
  const kinds = [goal, ...(Array.isArray(guards) ? guards : [])].map((one) => fieldOf(fieldOf(one, 'measure'), 'kind'))
  return [...(kinds.some((kind) => kind !== 'check' && kind !== 'source' && kind !== 'map') ? [TERMINAL] as const : []), ...(kinds.includes('source') ? [SOURCES] as const : [])]
}

/** WIS-6: a proposal of a look back is written with the right that writing it by hand needs. */
const LOOK_BACK_NEEDS: Readonly<Record<string, readonly CloudNeed[]>> = {
  workstream: [SETTINGS],
  memory: [SETTINGS],
  skill: [SETTINGS],
  service: [SETTINGS],
  folder: [FILES],
  rule: [FILES],
  packages: [FILES],
  // a line beside the person's own box
  ask: [],
}
const lookBackNeeds = (target: unknown, usual: readonly CloudNeed[]): readonly CloudNeed[] => (typeof target === 'string' && Object.hasOwn(LOOK_BACK_NEEDS, target) ? LOOK_BACK_NEEDS[target]! : usual)

/** The channels whose arguments ask for more than the channel does: what it usually needs is needed by every call. */
/** What a kind of setup is made with by hand (CLI-9): `<scope>:<tool>:<kind>:<name>` is what names an item, and the runner takes over nothing under another kind. */
const SETUP_KIND_NEEDS: Readonly<Record<string, readonly CloudNeed[]>> = {
  instructions: [FILES], command: [FILES], agent: [], skill: [], source: [], memory: [FILES], hook: [TERMINAL], permission: [APPROVE], key: [],
}
function setupNeeds(choices: unknown): readonly CloudNeed[] {
  if (!Array.isArray(choices)) return []
  const needs = new Set<CloudNeed>()
  for (const choice of choices) {
    const id = fieldOf(choice, 'id')
    const [scope, , kind = ''] = typeof id === 'string' ? id.split(':', 3) : []
    // A kind that is not known here needs all of them
    for (const need of Object.hasOwn(SETUP_KIND_NEEDS, kind) ? SETUP_KIND_NEEDS[kind]! : [FILES, TERMINAL, APPROVE] as const) needs.add(need)
    if (scope !== 'person') needs.add(FILES)
  }
  return [...needs]
}
const MORE_BY_ARGUMENTS: Readonly<Record<string, (args: readonly unknown[]) => readonly CloudNeed[]>> = {
  'sessions:create': ([, options]) => [...permissionModeNeeds(fieldOf(options, 'permissionMode')), ...(isEmpty(fieldOf(options, 'enabledSourceSlugs')) ? [] : [SOURCES] as const)],
  // the mode that every new chat begins in
  'projects:create': ([, input]) => permissionModeNeeds(fieldOf(fieldOf(input, 'sessionDefaults'), 'permissionMode')),
  'projects:update': ([, , patch]) => permissionModeNeeds(fieldOf(fieldOf(patch, 'sessionDefaults'), 'permissionMode')),
  'setupImport:take': ([, , choices]) => setupNeeds(choices),
  'threads:setGoal': goalNeeds,
  'threads:tryGoal': goalNeeds,
  'workspaceSettings:update': ([, key, value]) => (key === 'permissionMode' ? permissionModeNeeds(value) : []),
}
/** The channels of which some calls need something else: whoever lacks what the channel usually needs may still make those. */
const OTHER_BY_ARGUMENTS: Readonly<Record<string, (args: readonly unknown[], usual: readonly CloudNeed[]) => readonly CloudNeed[]>> = {
  'sessions:command': ([, command], usual) => {
    const type = fieldOf(command, 'type')
    return typeof type === 'string' && Object.hasOwn(SESSION_COMMANDS, type) ? SESSION_COMMANDS[type]!(command) : usual
  },
  'lookBack:answer': ([, , target], usual) => lookBackNeeds(target, usual),
  'lookBack:undo': ([, target], usual) => lookBackNeeds(target, usual),
  'threads:cardAction': ([, , , action], usual) => {
    const name = fieldOf(action, 'action')
    return typeof name === 'string' && Object.hasOwn(CARD_ACTIONS, name) ? CARD_ACTIONS[name]! : usual
  },
  // somebody whose role is to merge needs no right to start work for it
  'threads:prAction': ([, , , action], usual) => (action === 'merge_it' ? [MERGE] : usual),
  // to turn it off again merges nothing
  'threads:setPrSwitch': ([, , , name, on], usual) => (name !== 'mergeWhenReady' ? usual : on === false ? [[START, MERGE]] : [MERGE]),
  'threads:stackAction': ([, , , action], usual) => (action === 'merge' ? [MERGE] : action === 'stop_merging' ? [[START, MERGE]] : usual),
  'prWatch:setAutoMerge': ([, , on], usual) => (on === false ? [[START, MERGE]] : usual),
}
/** The channels whose arguments decide; a test names each. */
export const CHANNELS_BY_ARGUMENTS: readonly string[] = [...Object.keys(OTHER_BY_ARGUMENTS), ...Object.keys(MORE_BY_ARGUMENTS)]

/** What a call needs beside the place in the workspace: all of these. Without `args`: what the channel usually needs. */
export function callNeeds(channel: string, args?: readonly unknown[], table: Readonly<Record<string, CloudChannelEntry>> = CLOUD_CHANNELS): readonly CloudNeed[] {
  const usual = cloudChannel(channel, table)?.rights ?? []
  if (args === undefined) return usual
  if (Object.hasOwn(OTHER_BY_ARGUMENTS, channel)) return OTHER_BY_ARGUMENTS[channel]!(args, usual)
  return Object.hasOwn(MORE_BY_ARGUMENTS, channel) ? [...usual, ...MORE_BY_ARGUMENTS[channel]!(args)] : usual
}

/** What of `needs` somebody with these rights does not have; empty: they may. */
export const missingRights = (needs: readonly CloudNeed[], rights: readonly string[]): readonly CloudNeed[] =>
  needs.filter((need) => (typeof need === 'string' ? !rights.includes(need) : !need.some((one) => rights.includes(one))))

/**
 * Whether a channel is there at all for somebody with these rights: what a call without its arguments can say. A channel of which some
 * calls need something else is there for everybody, so the page asks again for the call it means.
 */
export const mayUseChannel = (channel: string, rights: readonly string[], table: Readonly<Record<string, CloudChannelEntry>> = CLOUD_CHANNELS): boolean =>
  Object.hasOwn(OTHER_BY_ARGUMENTS, channel) || missingRights(callNeeds(channel, undefined, table), rights).length === 0

/** Somebody at a workspace, as its runner and the page know them. `rights` is absent when their place there alone decides. */
export interface AtWorkspace {
  role: 'owner' | 'editor' | 'viewer' | 'platform'
  rights?: readonly string[]
}
/** They see the workspace and do no work in it. */
export const looksOnly = (who: AtWorkspace): boolean => who.role === 'viewer'
/** The workspace is theirs. */
export const isTheirWorkspace = (who: AtWorkspace): boolean => who.role === 'owner'
/** They work there, and with this right. */
export const hasCloudRight = (who: AtWorkspace, right: CloudRight): boolean => !looksOnly(who) && (who.rights === undefined || who.rights.includes(right))
