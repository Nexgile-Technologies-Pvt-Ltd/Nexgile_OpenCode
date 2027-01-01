/** CTL-3: which rights a call in a workspace needs, and where its arguments decide. */
import { describe, expect, it } from 'bun:test'
import { CLOUD_CHANNELS } from '../cloud-availability'
import { CHANNELS_BY_ARGUMENTS, CLOUD_RIGHTS, callNeeds, hasCloudRight, isTheirWorkspace, looksOnly, mayUseChannel, missingRights, permissionModeNeeds } from '../cloud-rights'

const [START, COMMENT, APPROVE, MERGE, FILES, TERMINAL, , , SOURCES, SETTINGS] = CLOUD_RIGHTS
/** Of all sets of rights, the smallest ones with which the call is allowed. */
const enough = (channel: string, args: unknown[]) => {
  const needs = callNeeds(channel, args)
  expect(missingRights(needs, CLOUD_RIGHTS)).toEqual([])
  return needs.map(need => (typeof need === 'string' ? need : [...need].sort().join('|')))
}
const command = (type: string, more: object = {}) => enough('sessions:command', ['s', { type, ...more }])

describe('rights of a call', () => {
  it('are those of the table when its arguments say nothing', () => {
    expect(enough('threads:stopThread', [])).toEqual([START])
    expect(enough('sessions:list', [])).toEqual([])
    expect(enough('no:such', [])).toEqual([])
    expect(enough('constructor', [])).toEqual([])
  })

  it('has a rule only for channels that are there, and each rule allows somebody with every right', () => {
    for (const channel of CHANNELS_BY_ARGUMENTS) {
      expect(CLOUD_CHANNELS[channel as keyof typeof CLOUD_CHANNELS]).toBeDefined()
      for (const args of [[], [null, null, null, null, null], ['a', 'b', 'c', 'd', 'e'], [1, { type: 'constructor' }, { a: 1 }, { action: '__proto__' }]]) enough(channel, args)
    }
  })

  it('a mode in which nothing is asked needs the right to approve, whatever its name is', () => {
    for (const mode of ['safe', 'explore', 'plan', 'ask', 'ask-to-edit', 'manual', 'default', 'guarded', 'auto', undefined, null]) expect(permissionModeNeeds(mode)).toEqual([])
    for (const mode of ['accept-edits', 'allow-all', 'something-new', 'Ask', '', 7, {}]) expect(permissionModeNeeds(mode)).toEqual([APPROVE])
  })

  it('a new chat: its mode and its sources', () => {
    expect(enough('sessions:create', ['w', {}])).toEqual([START])
    expect(enough('sessions:create', ['w', { permissionMode: 'allow-all' }])).toEqual([START, APPROVE])
    expect(enough('sessions:create', ['w', { permissionMode: 'ask', enabledSourceSlugs: [] }])).toEqual([START])
    expect(enough('sessions:create', ['w', { enabledSourceSlugs: ['wiki'] }])).toEqual([START, SOURCES])
    // somebody who hides the list in something else is asked too
    expect(enough('sessions:create', ['w', { enabledSourceSlugs: { 0: 'wiki' } }])).toEqual([START, SOURCES])
  })

  it('a goal of a workstream: a command that measures it runs without a question, and a source is asked in the person\'s name', () => {
    const [command, check, source, number] = ['command', 'check', 'source', 'map'].map(kind => ({ measure: { kind } }))
    for (const channel of ['threads:setGoal', 'threads:tryGoal']) {
      expect(enough(channel, ['w', 'p', { ...check, guards: [] }])).toEqual([START])
      expect(enough(channel, ['w', 'p', { ...number, guards: [check] }])).toEqual([START])
      expect(enough(channel, ['w', 'p', { ...number, guards: [command] }])).toEqual([START, TERMINAL])
      expect(enough(channel, ['w', 'p', command])).toEqual([START, TERMINAL])
      expect(enough(channel, ['w', 'p', { ...check, guards: [check, command] }])).toEqual([START, TERMINAL])
      expect(enough(channel, ['w', 'p', { ...source, guards: [check] }])).toEqual([START, SOURCES])
      expect(enough(channel, ['w', 'p', { ...command, guards: [source] }])).toEqual([START, TERMINAL, SOURCES])
      // One that nobody can read is asked for the most
      for (const goal of [undefined, null, 'x', {}, { measure: { kind: 'new' } }, { ...check, guards: [{}] }]) expect(enough(channel, ['w', 'p', goal])).toEqual([START, TERMINAL])
    }
    expect(enough('threads:actOnGoal', ['w', 'p', 'pause', 1])).toEqual([START])
    expect(enough('threads:getGoal', ['w', 'p'])).toEqual([])
  })

  it('a setup that is taken over: what making each kind by hand needs', () => {
    const take = (...ids: unknown[]) => enough('setupImport:take', ['w', null, ids.map(id => ({ id, print: 'x' }))])
    expect(take()).toEqual([SETTINGS])
    expect(take('person:claude:source:wiki')).toEqual([SETTINGS])
    expect(take('person:claude:hook:stop.1')).toEqual([SETTINGS, TERMINAL])
    expect(take('person:claude:permission:Bash(ls)')).toEqual([SETTINGS, APPROVE])
    expect(take('person:claude:command:fix')).toEqual([SETTINGS, FILES])
    expect(take('repository:claude:agent:x', 'person:codex:hook:y')).toEqual([SETTINGS, FILES, TERMINAL])
    // One that nobody can read is asked for all of it
    for (const id of ['person:claude:new:x', 'person', '', 7, null, 'person:claude:constructor:x']) expect(take(id).sort()).toEqual([SETTINGS, FILES, TERMINAL, APPROVE].sort())
  })

  it('a command of a chat', () => {
    for (const type of ['markRead', 'markUnread', 'copyPath', 'listCheckpoints']) expect(command(type)).toEqual([])
    expect(command('addAnnotation')).toEqual([[COMMENT, START].sort().join('|')])
    expect(command('setPermissionMode', { mode: 'ask' })).toEqual([START])
    expect(command('setPermissionMode', { mode: 'allow-all' })).toEqual([START, APPROVE])
    expect(command('setPermissionMode')).toEqual([START, APPROVE])
    expect(command('planExitChoice', { choice: 'refine' })).toEqual([START])
    expect(command('planExitChoice', { choice: 'accept' })).toEqual([START, APPROVE])
    expect(command('restoreCheckpoint')).toEqual([FILES])
    expect(command('setSources', { sourceSlugs: ['wiki'] })).toEqual([START, SOURCES])
    expect(command('setSources', { sourceSlugs: [] })).toEqual([START])
    expect(command('answerSourceSignIn', { answer: 'signed_in' })).toEqual([SOURCES])
    expect(command('answerSourceSignIn', { answer: 'without' })).toEqual([`${SOURCES}|${START}`])
    expect(command('skillProposalAction', { action: 'save' })).toEqual([SETTINGS])
    expect(command('editorCommand', { request: { kind: 'contextUsage' } })).toEqual([])
    expect(command('editorCommand', { request: { kind: 'importApply' } })).toEqual([SETTINGS])
    // a command that came later, or that is not there: work in the chat
    for (const type of ['somethingNew', 'constructor', '__proto__']) expect(command(type)).toEqual([START])
    expect(enough('sessions:command', [])).toEqual([START])
  })

  it('only somebody who may merge says that something merges; to stop it needs less', () => {
    // the right to merge is enough: no right to start work besides
    expect(enough('threads:prAction', ['w', 'p', 't', 'merge_it'])).toEqual([MERGE])
    expect(enough('threads:prAction', ['w', 'p', 't', 'fix_checks'])).not.toContain(MERGE)
    expect(enough('threads:setPrSwitch', ['w', 'p', 't', 'mergeWhenReady', true])).toEqual([MERGE])
    expect(enough('threads:setPrSwitch', ['w', 'p', 't', 'mergeWhenReady', 'yes'])).toEqual([MERGE])
    expect(enough('threads:setPrSwitch', ['w', 'p', 't', 'mergeWhenReady', false])).toEqual([[MERGE, START].sort().join('|')])
    expect(enough('threads:setPrSwitch', ['w', 'p', 't', 'watch', true])).not.toContain(MERGE)
    expect(enough('prWatch:setAutoMerge', ['w', 'pr', true])).toEqual([MERGE])
    expect(enough('prWatch:setAutoMerge', ['w', 'pr', false])).toEqual([[MERGE, START].sort().join('|')])
  })

  it('a card of the project chat', () => {
    const card = (action: string) => enough('threads:cardAction', ['w', 'p', 'c', { action }])
    expect(card('start_plan')).toEqual([START, APPROVE])
    expect(card('choose')).toEqual([APPROVE])
    expect(card('save')).toEqual([APPROVE, SETTINGS])
  })

  it('the mode of every new chat of a project or of the workspace', () => {
    expect(enough('projects:update', ['w', 'p', { sessionDefaults: { permissionMode: 'allow-all' } }])).toContain(APPROVE)
    expect(enough('projects:update', ['w', 'p', { name: 'x' }])).not.toContain(APPROVE)
    expect(enough('projects:create', ['w', { sessionDefaults: { permissionMode: 'accept-edits' } }])).toContain(APPROVE)
    expect(enough('workspaceSettings:update', ['w', 'permissionMode', 'allow-all'])).toContain(APPROVE)
    expect(enough('workspaceSettings:update', ['w', 'permissionMode', 'ask'])).not.toContain(APPROVE)
    expect(enough('workspaceSettings:update', ['w', 'name', 'allow-all'])).not.toContain(APPROVE)
  })
})

describe('what somebody has', () => {
  it('one of several is enough where the table says so, and all of the others are needed', () => {
    expect(missingRights([[COMMENT, START]], [COMMENT])).toEqual([])
    expect(missingRights([[COMMENT, START]], [])).toEqual([[COMMENT, START]])
    expect(missingRights([START, APPROVE], [START])).toEqual([APPROVE])
  })

  it('a channel whose arguments decide is there, and one whose right is missing is not', () => {
    expect(mayUseChannel('sessions:command', [])).toBe(true)
    expect(mayUseChannel('threads:stopThread', [])).toBe(false)
    expect(mayUseChannel('threads:stopThread', [START])).toBe(true)
    // to turn it off again, to merge, to answer: some calls of these need something else than the channel usually does
    for (const channel of ['threads:cardAction', 'threads:prAction', 'threads:setPrSwitch', 'prWatch:setAutoMerge']) expect([channel, mayUseChannel(channel, [])]).toEqual([channel, true])
  })

  it('a channel whose arguments only ask for more is not there without what every call of it needs', () => {
    for (const channel of ['sessions:create', 'projects:create', 'projects:update', 'workspaceSettings:update']) {
      const usual = callNeeds(channel).flat()
      expect([channel, usual.length]).not.toEqual([channel, 0])
      expect([channel, mayUseChannel(channel, CLOUD_RIGHTS.filter(right => !usual.includes(right)))]).toEqual([channel, false])
      expect([channel, mayUseChannel(channel, usual)]).toEqual([channel, true])
    }
  })

  it('the place alone decides when no rights are named', () => {
    expect(hasCloudRight({ role: 'editor' }, MERGE)).toBe(true)
    expect(hasCloudRight({ role: 'editor', rights: [START] }, MERGE)).toBe(false)
    expect(hasCloudRight({ role: 'viewer' }, START)).toBe(false)
    expect(hasCloudRight({ role: 'viewer', rights: [START] }, START)).toBe(false)
    expect([looksOnly({ role: 'viewer' }), looksOnly({ role: 'editor', rights: [] }), isTheirWorkspace({ role: 'owner' }), isTheirWorkspace({ role: 'editor' })]).toEqual([true, false, true, false])
  })
})
