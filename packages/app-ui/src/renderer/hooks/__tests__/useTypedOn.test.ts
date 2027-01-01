import { describe, expect, it } from 'bun:test'
import ts from 'typescript'
import { lateCalls, lateCallsOfTheApp } from '../../lib/__tests__/late-calls'
import { unlessTypedOn } from '../useTypedOn'

describe('a field whose words were saved (#2490)', () => {
  it('is empty again, unless the person typed on', () => {
    const answer = unlessTypedOn('Tools', '')
    expect([answer('Tools'), answer('Tools and more'), answer('')]).toEqual(['', 'Tools and more', ''])
  })
  it('works for what an editor holds, too', () => {
    const sent = { name: 'a' }
    const answer = unlessTypedOn<{ name: string } | null>(sent, null)
    const newer = { name: 'a' }
    expect([answer(sent), answer(newer)]).toEqual([null, newer])
  })
})

/** What closes or empties a field: `setName('')`, `onClose()`, `onOpenChange(false)`. */
const closes = (call: ts.CallExpression): boolean => {
  if (!ts.isIdentifier(call.expression)) return false
  const [name, given] = [call.expression.text, call.arguments.map(one => one.getText()).join()]
  return (/^set[A-Z]/.test(name) && given === "''") || (name === 'onClose' && given === '') || (name === 'onOpenChange' && given === 'false')
}
/** It asks first: the answer of `useSameOpening` or `useUnchangedSince`, by its name `is…OfThen` or `isThisOne`. */
const ASKS = /\b(?:is|are)(?:ThisOne|\w+OfThen)\(\)/
const isUnasked = (call: ts.CallExpression): boolean => {
  if (!closes(call)) return false
  for (let node: ts.Node = call; node.parent && !ts.isFunctionLike(node); node = node.parent) {
    if (ts.isIfStatement(node.parent) && node.parent.thenStatement === node && ASKS.test(node.parent.expression.getText())) return false
    // `if (!isThisOne()) return` further up in the same block
    if (ts.isBlock(node.parent) && node.parent.statements.some(one => one.end <= node.pos + 1 && ts.isIfStatement(one) && /^!/.test(one.expression.getText()) && ASKS.test(one.expression.getText()))) return false
  }
  return true
}

/** Where a late answer may close or empty it all the same, with the reason. */
const RIGHT: Record<string, string> = {
  'components/RtkUpdateDialog.tsx: onOpenChange(false)': 'nothing is typed in it',
  'components/app-shell/SendResourceToWorkspaceDialog.tsx: onOpenChange(false)': 'nothing is typed in it',
  'components/app-shell/SendToWorkspaceDialog.tsx: onOpenChange(false)': 'nothing is typed in it',
  'components/artifacts/ArtifactShare.tsx: onClose()': 'nothing is typed in it, and it cannot be closed while it sends',
  'components/bring-setup/SetupDialogs.tsx: onClose()': 'the one that shows a text to read: nothing is typed in it',
  'components/chat-to-computer/BringChatDialog.tsx: onClose()': 'the last step, which opens the chat: nothing is typed in it',
  "components/files/FileViewer.tsx: setContent('')": 'a file that is read, not written',
  'components/hooks-panel/HookReviewDialog.tsx: onOpenChange(false)': 'nothing is typed in it',
  'components/local-folders/ShareFoldersDialog.tsx: onClose()': 'nothing is typed in it',
  "components/markdown-review/MarkdownReview.tsx: setFileError('')": 'a message, not words of the person',
  "components/mcp/McpServerError.tsx: setCodeValue('')": 'the code of a sign-in that has ended',
  'components/mcp/ProjectMcpReviewDialog.tsx: onClose()': 'nothing is typed in it',
  'components/mcp/SkillMcpServers.tsx: onClose()': 'nothing is typed in it',
  'components/pages/PageSourceAuthBanner.tsx: onClose()': 'its field is off while it saves, and it cannot be closed then',
  "components/specs/SpecPreviewPanel.tsx: setReadError('')": 'a message, not words of the person',
  'components/workspace/RemoveWorkspaceDialog.tsx: onClose()': 'nothing is typed in it, and it cannot be closed while it removes',
  "pages/settings/WorkspaceSettingsPage.tsx: setWorkingDirectory('')": 'the folder is chosen, not typed',
}

describe('the whole app', () => {
  it('finds a field that is emptied, and a dialog that is closed, by an answer that comes late', () => {
    expect(lateCalls('a.ts', "const a = async () => { await save(); setName('') }", isUnasked)).toHaveLength(1)
    expect(lateCalls('a.ts', 'const a = async () => { await save(); onOpenChange(false) }', isUnasked)).toHaveLength(1)
    expect(lateCalls('a.ts', 'const a = async () => { if (await save() && isNameOfThen()) onClose() }', isUnasked)).toHaveLength(0)
    expect(lateCalls('a.ts', 'const a = async () => { await save(); if (!isThisOne()) return; onClose() }', isUnasked)).toHaveLength(0)
    expect(lateCalls('a.ts', "const a = async () => { await save(); setName(unlessTypedOn(name, '')) }", isUnasked)).toHaveLength(0)
  })

  it('asks first whether the person typed on or has another dialog open by then', async () => {
    const found = await lateCallsOfTheApp(/\bset[A-Z]\w*\(''\)|\bonClose\(\)|\bonOpenChange\(false\)/, isUnasked)
    expect(found.filter(one => RIGHT[one] === undefined)).toEqual([])
    expect([...new Set(found)].toSorted()).toEqual(Object.keys(RIGHT).toSorted())
  })
})
