/**
 * What the web app keeps in a browser for longer than a tab lives (`localStorage`, IndexedDB), file by file: either it goes at the sign-out
 * (`../clear-browser-data.ts`), or it stands here with what it is. A computer is often used by several people, one after the other, and nothing
 * that somebody wrote or read may be found there by the next one. A new file that keeps something makes this test fail until somebody has thought about that.
 */
import { expect, test } from 'bun:test'
import { Glob } from 'bun'
import { resolve } from 'node:path'
import { SHARED_APP_KEY_PREFIX, SHARED_APP_WORDS } from '../clear-browser-data'

const SRC = resolve(import.meta.dir, '../..')
const KEEPS = /\blocalStorage\b|steadyStorage\('local'\)|\bsafeStorage\(\)|\bindexedDB\b/

/** It goes with the sign-out. */
const GOES = [
  'host/create-web-host.ts', 'host/files/kept-uploads.ts', 'specs/agent/chat/course.ts', 'specs/editor/offline-copies.ts', 'specs/home/recent.ts', 'specs/new-change/new-change.ts',
  'specs/rule-samples/model.ts', 'specs/rule-samples/useSample.ts', 'studio/code/kept-drafts.ts',
]

/** It stays, and holds no words of anybody: a choice of how something looks, or an id with a time. */
const STAYS: Readonly<Record<string, string>> = {
  'cloud/agents/PersonalComposer.tsx': 'that the cards to begin with were put away',
  'cloud/agents/chat-settings.ts': 'a limit in dollars',
  'cloud/agents/code-chat/code-chat.ts': 'quick or thorough',
  'cloud/pull-requests/OnePullRequest.tsx': 'one column or two',
  'cloud/web-editor/BesideEditor.tsx': 'a width',
  'cloud/web-editor/editor-store.ts': 'that the editor of a workspace is open',
  'company-map/graph/GraphView.tsx': 'whether the keys are shown',
  'home/setup-hidden.ts': 'that the steps were put away',
  'host/crash.ts': 'yes or no to reports',
  'host/page.ts': 'hands the storage on',
  'languages/app-language.ts': 'a language',
  'legal/UpdatedBanner.tsx': 'versions of legal documents',
  'notifications/paused.ts': 'until when messages pause',
  'notifications/runtime.ts': 'yes or no to messages',
  'pages/put-away.ts': 'that a card was put away',
  'push/runtime.ts': 'the number of this browser at the platform',
  'push/worker-language.ts': 'a language',
  'security/clear-browser-data.ts': 'clears it',
  'security/left-organisation.ts': 'clears what is of one organisation',
  'security/places.ts': 'the ids of the organisations that the person was in, to notice when one is gone',
  'settings/pages/people/asked.ts': 'which columns are shown',
  'shell/owed-sign-out.ts': 'the id of a session that is still to end',
  'shell/steady-storage.ts': 'hands the storage on',
  'shell/theme.ts': 'light or dark',
  'specs/agent/chat/AgentDrawer.tsx': 'the ids of the chats in the tabs',
  'specs/agent/chat/drawer-state.ts': 'open or not, and a width',
  'specs/agent/chat/open-parts.ts': 'which parts of an answer are open, by its id',
  'specs/approvals/left-to-approve.ts': 'ids of documents',
  'specs/components/kept-room.ts': 'the room of a list while it loads, by the key of a project',
  'specs/components/sheet-width.ts': 'a width',
  'specs/components/word-tips.ts': 'whether hints are shown',
  'specs/connections/evidence.ts': 'how a proof is printed',
  'specs/contents/view-state.ts': 'which branches are open, by ids',
  'specs/editor/closed-alerts.ts': 'which notices were closed, by ids',
  'specs/editor/document-frame.ts': 'which panels are open, and their widths',
  'specs/editor/modes.ts': 'editing, suggesting or reading, by the id of a document',
  'specs/knowledge/adding/lines.ts': 'how many files are on their way, and since when',
  'specs/knowledge/open-rows.ts': 'which rows are open, by ids',
  'specs/menu/menu-choices.ts': 'which tools stand in the menu',
  'specs/migration/RehearsalsSection.tsx': 'open or not',
  'specs/places/model.ts': 'the id of a place',
  'specs/rule-checks/keys.ts': 'whether the keys are on',
  'specs/skills/SkillTree.tsx': 'which branches are open',
  'specs/suggestions/controller.ts': 'suggestions that the server has not heard of yet: they go there within seconds, and would be lost',
  'specs/terms/useTermMeanings.ts': 'whether meanings are shown',
  'specs/versions/seen-history.ts': 'until when a history was seen, by the id of a document',
  'specs/views/model/by-phase.ts': 'which phases are open, by ids',
  'studio/canvas/WorkflowCanvas.tsx': 'whether the form is open',
  'studio/code/tab-moves.ts': 'what the key Tab does',
  'studio/report/asked.ts': 'which columns are shown',
  'cloud/agents/direct-chat.ts': 'the chats that are nowhere else. The page says so, and the sign-out offers to delete them (`shell/chats-here.ts`)',
}

test('what stays in a browser after the sign-out holds no words of anybody', async () => {
  const found: string[] = []
  for (const path of [...new Glob('**/*.{ts,tsx}').scanSync(SRC)].map((one) => one.replaceAll('\\', '/')).filter((one) => !one.includes('__tests__/')).sort()) {
    // what a comment says about it keeps nothing
    const code = (await Bun.file(resolve(SRC, path)).text()).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '')
    if (KEEPS.test(code)) found.push(path)
  }
  expect(found).toEqual([...GOES, ...Object.keys(STAYS)].sort())
}, 60_000)

/** The same for the part that the web app shares with the desktop app: what it keeps under `craft-` goes, and so do the words that it keeps under other names. */
const SHARED_STAYS: Readonly<Record<string, string>> = {
  'app-ui/src/renderer/atoms/artifact-panel.ts': 'how artifacts open',
  'app-ui/src/renderer/atoms/browser-dock.ts': 'tabs of a browser by the session of the tab, and it is the tab that keeps them',
  'app-ui/src/renderer/atoms/layout.ts': 'which side things are on',
  'app-ui/src/renderer/atoms/session-details.ts': 'open or not',
  'app-ui/src/renderer/atoms/status-bar.ts': 'shown or not',
  'app-ui/src/renderer/atoms/terminal-dock.ts': 'a height',
  'app-ui/src/renderer/components/RtkUpdateDialog.tsx': 'a version',
  'app-ui/src/renderer/components/app-shell/SidePaneEdge.tsx': 'a width',
  'app-ui/src/renderer/components/editor-commands/BtwPane.tsx': 'a width',
  'app-ui/src/renderer/components/hooks-panel/HookMigrationReport.tsx': 'which notes were put away, by the place of a file',
  'app-ui/src/renderer/components/projects/workspace/ProjectPanelSash.tsx': 'a width',
  'ui/src/components/chat/PlanExitChoices.tsx': 'an answer to a plan or a document: its name comes from the three places that show it, and goes (`SHARED_APP_WORDS`)',
}

test('so it is with the part that is shared with the desktop app', async () => {
  const root = resolve(SRC, '../../../packages')
  const found: string[] = []
  for (const path of [...new Glob('{app-ui,ui}/src/**/*.{ts,tsx}').scanSync(root)].map((one) => one.replaceAll('\\', '/')).filter((one) => !/__tests__|\/playground\//.test(one)).sort()) {
    const text = await Bun.file(resolve(root, path)).text()
    if (!/localStorage\b[^\n]*\.setItem\(|atomWithStorage[^\n]*\(/.test(text)) continue
    const names = [...text.matchAll(/['"`]((?:craft|nexgile)[-:.][^'"`$]*)/g)].map((one) => one[1]!)
    if (!names.some((name) => name.startsWith(SHARED_APP_KEY_PREFIX) || SHARED_APP_WORDS.some((words) => name.startsWith(words)))) found.push(path)
  }
  expect(found).toEqual(Object.keys(SHARED_STAYS).sort())
}, 60_000)
