/**
 * Everything that the web app keeps in the browser under a name of its own (END-5). A new name has to be put into one of these lists, so
 * that whoever adds it says what happens to it when the person leaves an organisation and stays signed in for the others:
 *
 * - the name has the organisation's id in it, or what is kept under it has (`WITH_ORG`): `left-organisation.ts` finds it by itself;
 * - it holds nothing of an organisation (`NOTHING_OF_IT`), with what it holds instead: a width, a yes or a no, ids;
 * - it is in this tab only and goes with it (`THIS_TAB`).
 *
 * Words, titles, names of files and contents belong into the first list, always.
 */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SHARED_APP_WORDS } from '../clear-browser-data'

const SOURCES = join(import.meta.dir, '../..')

const WITH_ORG = [
  'cowork-code-depth/', 'cowork-workspace/', 'nexgile.home.setup-hidden.', 'nexgile.specs.agentChat.answers.', 'nexgile.specs.agentTabs.', 'nexgile.specs.featureTools.',
  'nexgile.specs.firstSteps.', 'nexgile.specs.lastTool.', 'nexgile.specs.newChange.', 'nexgile.specs.pins.', 'nexgile.specs.recent.', 'nexgile.specs.ruleGrade.',
  'nexgile.markdownReview.comments:', 'nexgile.starters.dismissed.', 'nexgile.web.places.',
]

const NOTHING_OF_IT: Record<string, string> = {
  'craft-': 'the shared app’s own, by its `local-storage.ts`: a workspace’s have the organisation in the name (`placed`), the others are how the app looks',
  'craft-theme': 'light or dark',
  'nexgile.': 'a card that somebody put away (`put-away.ts`)',
  'nexgile.approve-left': 'ids of documents',
  'nexgile.companyMap.keys': 'yes or no',
  'nexgile.madeAt': 'a mark in the undo list of an open page, which is not kept',
  'nexgile.knowledge.adding.tab:': 'the name of a lock',
  'nexgile.knowledge.adding:': 'since when files were added, and how many: no names',
  'nexgile.settings.memberColumns': 'which columns',
  'nexgile.specs.agentChat.open': 'ids of answers',
  'nexgile.specs.agentDrawer': 'open or not, and a width',
  'nexgile.specs.closedAlerts:': 'ids of notices',
  'nexgile.specs.contents:': 'ids of what is folded',
  'nexgile.specs.documentFrame:': 'which parts are open, and widths',
  'nexgile.specs.evidence.code': 'which kind was chosen last',
  'nexgile.specs.evidence.paper': 'which kind was chosen last',
  'nexgile.specs.featureColumns.': 'which columns',
  'nexgile.specs.feedbackNext.': 'on or off',
  'nexgile.specs.historySeen:': 'ids of documents with a number',
  'nexgile.specs.knowledge:': 'ids of what is open',
  'nexgile.specs.letterKeys.': 'on or off',
  'nexgile.specs.menu.': 'folded or not',
  'nexgile.specs.mode.': 'reading or writing, by the id of a document',
  'nexgile.specs.offlinePerson': 'the id of a person',
  'nexgile.specs.rooms': 'widths and heights',
  'nexgile.specs.ruleCheckKeys': 'on or off',
  'nexgile.specs.sheetWidth': 'a width',
  'nexgile.specs.skills.tree:': 'which folders are open, by their keys',
  'nexgile.specs.suggest.unregistered.': 'ids of suggestions',
  'nexgile.specs.terms.reading.': 'on or off',
  'nexgile.specs.tip.': 'a tip that was read',
  'nexgile.specs.workFolds.': 'which groups are folded, by their keys',
  'nexgile.studio.buildersColumns': 'which columns',
  'nexgile.studio.useColumns': 'which columns',
  'nexgile.studio.codeTabMovesOn': 'on or off',
  'nexgile.studio.workflowForm': 'which form',
  'nexgile.web.chatLimit': 'an amount',
  'nexgile.web.colorTheme.v1': 'the name of a theme',
  'nexgile.web.crashReporting.v1': 'yes or no',
  'nexgile.web.input': 'the same, as an event',
  'nexgile.web.inputSettings.v1': 'which key sends',
  'nexgile.web.language': 'a language',
  'nexgile.web.legalUpdated.v1': 'a version',
  'nexgile.web.newerEnvironment.v1': 'ids of workspaces with a version',
  'nexgile.web.notifications-paused.v1': 'until when',
  'nexgile.web.notifications.v1': 'yes or no',
  'nexgile.web.owedSignOut': 'the id of a session that is still to end',
  'nexgile.web.person': 'the id of who was signed in last',
  'nexgile.web.pull-request.columns': 'one column or two',
  'nexgile.web.push.v1': 'the id of a person and a mark of the device',
  'nexgile.web.theme': 'the same, as an event',
  'nexgile.web.timezoneNotice.v1': 'ids of workspaces',
  'nexgile.webEditor.knows.': 'that somebody has read a notice',
  'nexgile.webEditor.width': 'a width',
}

const THIS_TAB = [
  'cowork-active/', 'cowork-submit/', 'nexgile.browser.continueAnyway', 'nexgile.build-stories', 'nexgile.newBuild.reloaded', 'nexgile.run-in-cloud', 'nexgile.specs.agentChat.kept',
  'nexgile.specs.comment.draft.', 'nexgile.specs.decided', 'nexgile.specs.divided.', 'nexgile.studio.place-last', 'nexgile.studio.places', 'nexgile.studio.unsent.', 'nexgile.web.billingLeave',
  'nexgile.web.companySignInAt', 'nexgile.web.kept-hash', 'nexgile.web.lastRequestId', 'nexgile.web.pendingGuestInvitation', 'nexgile.web.pendingInvitation',
  'nexgile.web.pendingSetupStep', 'nexgile.web.pendingWayBack', 'nexgile.web.reauth-back', 'nexgile.web.signInCodeSent', 'nexgile.web.stopped', 'nexgile.web.typed.', 'nexgile.web.way-back',
  'nexgile.web.workspaceOpened:', 'nexgile.webEditor.open.',
]

/** The databases: who takes away what is in them is written in `left-organisation.ts`, or why nothing is. */
const DATABASES: Record<string, string> = {
  'nexgile-cowork': 'left-organisation.ts',
  'nexgile-spec-': 'left-organisation.ts',
  'nexgile-studio-drafts': 'left-organisation.ts',
  'nexgile-uploads': 'left-organisation.ts',
  'nexgile-worker': 'the language of the service worker',
}

const files = readdirSync(SOURCES, { recursive: true, encoding: 'utf8' }).filter((path) => /\.tsx?$/.test(path) && !path.includes('__tests__') && !path.includes('.test.'))
const sources = files.map((path) => ({ path, text: readFileSync(join(SOURCES, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*/g, '') }))

/** Each name as far as it is the same for everybody, with a file that has it. */
function namesLike(pattern: RegExp): Map<string, string> {
  const names = new Map<string, string>()
  for (const { path, text } of sources) for (const [, , name] of text.matchAll(pattern)) names.set(name!.replace(/\$\{.*/, ''), path)
  return names
}

test('every name under which something is kept stands in a list', () => {
  const names = namesLike(/(['`])((?:nexgile\.(?![\w-]+\/)|cowork-[a-z-]+\/|craft-)[^'`\n]*)\1/g)
  const listed = [...WITH_ORG, ...Object.keys(NOTHING_OF_IT), ...THIS_TAB]
  expect([...names].filter(([name]) => !listed.includes(name))).toEqual([])
  expect(listed.filter((name) => !names.has(name))).toEqual([])
  expect(listed.length).toBe(new Set(listed).size)
})

test('every database too', () => {
  const opened = sources.filter(({ text }) => /\b(?:indexedDB|databases|factory)\.open\(/.test(text)).map(({ path }) => path).sort()
  expect(opened).toEqual(['cloud/agents/direct-chat.ts', 'host/files/kept-uploads.ts', 'push/worker-language.ts', 'security/left-organisation.ts', 'studio/code/kept-drafts.ts'])
  const named = namesLike(/_(?:DATABASE|COPY_PREFIX) = (['`])(nexgile-[^'`\n]*)\1/g)
  expect([...named.keys()].sort()).toEqual(Object.keys(DATABASES).sort())
})

/** The part that the web app shares with the desktop app: a path or a chat alone says nothing of whose it is, because every workspace in the cloud has the same paths. */
test('what the shared app keeps of a file or a chat is named by the workspace too', () => {
  const root = join(SOURCES, '../../../packages')
  const shared = ['app-ui/src/renderer', 'ui/src'].flatMap((folder) =>
    readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' }).filter((path) => /\.tsx?$/.test(path) && !path.includes('__tests__')).map((path) => readFileSync(join(root, folder, path), 'utf8')))
  // the drafts of projects are one list, whose entries are named so (`withDraft`)
  for (const words of SHARED_APP_WORDS.filter((one) => one !== 'nexgile-project-drafts')) {
    const used = shared.flatMap((text) => text.split(words).slice(1).map((rest) => rest.slice(0, 9)))
    expect([words, used]).toEqual([words, ['${placed(']])
  }
})
