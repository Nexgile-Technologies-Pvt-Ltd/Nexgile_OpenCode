/**
 * What a browser keeps is written by the version of the app that was open that day, and by whoever else uses the address
 * (#1865). Whatever stands there, each of these readers answers as if nothing had been kept, and none throws: they are asked
 * while a page draws, and a page that falls over at a kept value falls over again at every reload.
 */
import { describe, expect, test } from 'bun:test'
import { readStored } from '../host/methods/stored-preference'
import { readDismissed } from '../legal/updated'
import { pendingLink } from '../shell/invite-token'
import { withKeptHash } from '../shell/kept-hash'
import { readKeptTyping } from '../shell/kept-typing'
import { cameBackFromReauth } from '../shell/reauth-back'
import { wayBackTo } from '../shell/way-back'
import { isKeptClosed, readKept as readDrawer } from '../specs/agent/chat/drawer-state'
import { readChatTabs } from '../specs/agent/chat/history'
import { roomOf } from '../specs/components/kept-room'
import { parseViewState } from '../specs/contents/view-state'
import { readChoice } from '../specs/editor/document-frame'
import { readRecent } from '../specs/home/recent'
import { togglesOf } from '../specs/knowledge/open-rows'
import { keptRun } from '../specs/items/cloud-run-model'
import { pinsIn } from '../specs/menu/menu-choices'
import { readKept as readNewChange } from '../specs/new-change/new-change'
import { keptBuild } from '../specs/plan/build-model'
import { readKept as readSample } from '../specs/rule-samples/model'
import { readStart } from '../specs/start/begun-start'
import { createUndoStack } from '../specs/suggestions/undo-stack'
import { seenUntil } from '../specs/versions/seen-history'
import { readFolds } from '../specs/views/model/by-phase'

const ID = '11111111-1111-4111-8111-111111111111'
const NOW = Date.parse('2026-12-29T12:00:00Z')
type Store = Storage

const READERS: Record<string, (store: Store) => unknown> = {
  'the closed line about legal documents': (s) => readDismissed(s),
  'an invitation that waits for a sign-in': (s) => pendingLink(s, NOW),
  'the place in the page of a link': (s) => withKeptHash('/orgs/a/specs/B', s, NOW),
  'words typed before a sign-in': (s) => readKeptTyping(ID, s),
  'the page before a fresh sign-in': (s) => cameBackFromReauth('/orgs/a/specs/B', s, NOW),
  'the way back from the settings': (s) => wayBackTo('a', s, NOW),
  "the agent's panel": (s) => [readDrawer(s), isKeptClosed(s)],
  'the open conversations': (s) => readChatTabs(s, 'k'),
  'the room of a part that loads': (s) => roomOf('alerts', 1440, s),
  'the view of the contents': (s) => parseViewState(s.getItem('k')),
  'the two panels of a document': (s) => readChoice(ID, s),
  'go on where you were': (s) => readRecent({ userId: ID, orgId: ID, projectId: ID }, s),
  'the open folders of Knowledge': (s) => togglesOf(s.getItem('k')),
  'the pinned tools': (s) => pinsIn(s.getItem('k')),
  'a begun change': (s) => readNewChange(ID, ID, s, NOW),
  'a build that waits for its workspace': (s) => keptBuild(s, ID, ID, NOW),
  'a run that waits for its workspace': (s) => keptRun(s, 'SHOP-1', ID, NOW),
  'an answer to a sample of a rule': (s) => readSample(ID, ID, s),
  'a begun project': (s) => readStart(ID, ID, s),
  'the decisions to undo': (s) => createUndoStack(s, 'k', () => NOW).entries(),
  'the versions somebody has seen': (s) => seenUntil(ID, ID, s),
  'the folded groups of Work': (s) => readFolds('work', 'phase', [], s),
}

const holding = (value: string | null): Store =>
  ({ getItem: () => value, setItem: () => undefined, removeItem: () => undefined, clear: () => undefined, key: () => null, length: value === null ? 0 : 1 })

/** Texts that are no JSON, JSON of every kind, and what looks nearly right. */
const ODD = ['', ' ', '{', 'undefined', 'null', 'true', '7', '-1e999', '"x"', '[]', '[null]', '[7, false, {}]', '[[]]', '[["a", "b"]]', '[["a", null]]', '{}', '{"a": null}', '\u0000',
  '{"at": "yesterday", "path": 7, "text": {}, "token": [], "open": "yes", "tree": 7, "panel": [], "tab": {}, "closed": {}, "toggled": 7, "here": 7, "fields": 7, "page": null}',
  `{"at": ${NOW}, "path": null, "hash": {}, "to": [], "files": [null], "fields": [null], "closed": "a", "opened": 7, "toggled": [null], "here": {"of": 7}, "places": [null], "already": [7]}`]

describe('what an older version of the app kept', () => {
  for (const [name, read] of Object.entries(READERS))
    test(name, () => {
      const nothing = JSON.stringify(plain(read(holding(null))))
      for (const odd of ODD) expect(`${odd} → ${JSON.stringify(plain(read(holding(odd))))}`).toBe(`${odd} → ${nothing}`)
    })

  test('a preference is given as it stands: who asks for it checks it', () => {
    for (const odd of ODD) expect(() => readStored({ storage: () => holding(odd) }, 'k')).not.toThrow()
  })
})

/** Sets as lists, so that they can be compared. */
function plain(value: unknown): unknown {
  if (value instanceof Set) return [...value]
  if (Array.isArray(value)) return value.map(plain)
  return value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, plain(one)])) : value ?? null
}
