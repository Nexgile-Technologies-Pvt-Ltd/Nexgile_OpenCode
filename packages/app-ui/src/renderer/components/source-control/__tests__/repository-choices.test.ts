/**
 * Which repository the Source Control pane shows when the chat's folder is above the repositories,
 * as in a cloud workspace, where each is in `<owner>/<name>`.
 */

import { describe, expect, it } from 'bun:test'
import { choiceName, repositoryChoices, shownFolder } from '../use-source-control'

const ROOT = '/data/workspace'
const WEB = `${ROOT}/acme/web`
const API = `${ROOT}/globex/web`

describe('the repositories the pane can show', () => {
  it('takes the repositories below a folder in its place, each once', () => {
    expect(repositoryChoices([ROOT, WEB, '/data/other'], { [ROOT]: [WEB, API] })).toEqual([WEB, API, '/data/other'])
    // No repository below it: the folder stays, and the pane offers to initialize it
    expect(repositoryChoices([ROOT], { [ROOT]: [] })).toEqual([ROOT])
    expect(repositoryChoices([ROOT], {})).toEqual([ROOT])
  })

  it('shows the only repository at once, asks which of several, and keeps the picked one', () => {
    expect(shownFolder([ROOT], { [ROOT]: [WEB] }, null)).toBe(WEB)
    expect(shownFolder([ROOT], { [ROOT]: [WEB, API] }, null)).toBe(ROOT)
    expect(shownFolder([ROOT], { [ROOT]: [WEB, API] }, API)).toBe(API)
    // Picked in another chat's folder: not a choice here
    expect(shownFolder([ROOT], { [ROOT]: [WEB, API] }, '/elsewhere')).toBe(ROOT)
    expect(shownFolder([], {}, null)).toBeUndefined()
  })

  it('names two repositories of the same name apart', () => {
    expect([WEB, API].map(folder => choiceName(folder, [ROOT]))).toEqual(['acme/web', 'globex/web'])
    expect(choiceName(ROOT, [ROOT])).toBe('workspace')
    expect(choiceName('C:\\code\\acme\\web', ['C:\\code'])).toBe('acme/web')
    // A folder beside it whose name only starts the same is not above it
    expect(choiceName('/data/workspace-two/web', [ROOT])).toBe('web')
  })
})
