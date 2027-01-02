/** CTL-7 in a chat: whose account counts, the card for whoever has to sign in, and that the chat goes on by itself, for the right person. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SourceSignInCard } from '@nexgile/core/types'
import type { SendMessageOptions } from '@nexgile/shared/protocol'
import { askForOwnSignIn, ownSignInRuleOf, type OwnSignIn, type OwnSignInRule, type OwnSignInsHost, type OwnSignInWait } from '@nexgile/shared/sources/own-sign-ins'
import { loadSession } from '@nexgile/shared/sessions'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import type { ManagedSession } from './session-manager/managed-session'
import { setThreadSessionTools } from './session-manager/project-tools'
import { beginTurnSignIns, endTurnSignIns, sourcePersonOf, sourceTurnOf, turnSignInsNote, waitsForSignIn } from './session-manager/own-sign-ins'
import { nobodySince, setWorksFor, throughService } from './session-manager/turn-persons'

const TICKETS: OwnSignInRule = { id: 's1', slug: 'tickets', name: 'Tickets', mode: 'own', isKey: false, address: 'https://tickets.test/mcp' }
const WIKI: OwnSignInRule = { id: 's2', slug: 'wiki', name: 'Wiki', mode: 'both', isKey: true, address: 'https://wiki.test/api' }
const source = (slug: string) => ({ config: { slug } }) as never

describe('sources that each person signs in to themselves', () => {
  let root: string
  let sm: SessionManager
  let managed: ManagedSession
  let events: Array<{ type: string; sessionId: string; message?: { sourceSignIn?: SourceSignInCard } }>
  let said: Array<[string, string, SendMessageOptions]>
  let signIns: Map<string, OwnSignIn>
  let waits: OwnSignInWait[]
  let looks: number
  let there: Parameters<OwnSignInsHost['onThere']>[0]
  let changed: Parameters<OwnSignInsHost['onChanged']>[0]
  let stopped: string[]

  const host: OwnSignInsHost = {
    ruleOf: ({ config }) => [TICKETS, WIKI].find(rule => rule.slug === config.slug) ?? null,
    signInsOf: async () => signIns,
    call: async () => new Response(),
    pageOf: rule => `https://app.nexgile.test/account/connected-apps?source=${rule.id}`,
    waitFor: wait => { if (!waits.some(one => JSON.stringify(one) === JSON.stringify(wait))) waits.push(wait) },
    stopWaiting: (sessionId, one) => { waits = waits.filter(wait => wait.sessionId !== sessionId || (one !== undefined && (wait.person !== one.person || wait.sourceId !== one.sourceId))) },
    lookNow: () => { looks++ },
    sourcesChanged: () => {},
    onThere: listener => { there = listener; return () => { stopped.push('there') } },
    onChanged: listener => { changed = listener; return () => { stopped.push('changed') } },
  }
  const cards = (of = managed) => of.messages.flatMap(message => message.sourceSignIn ?? [])
  const needed = (state: 'needed' | 'ended' = 'needed', rule = TICKETS, of = managed, person = 'olivia') => sourceTurnOf.call(sm, of).signInNeeded({ rule, person, state })
  const chat = (id: string, more: Partial<ManagedSession> = {}) => {
    const made = createManagedSession({ id, name: id }, { id: 'ws', name: 'WS', rootPath: root, createdAt: 1 } as never, { messagesLoaded: true })
    Object.assign(made, more)
    sm.sessions.set(id, made)
    return made
  }
  const writes = (id: string, name: string) => { managed.messages.push({ id: `m-${managed.messages.length}`, role: 'user', content: 'Go', timestamp: 2, author: { id, name } }) }
  /** What was begun is done, and written down. */
  const tick = async () => {
    await new Promise(resolve => setTimeout(resolve, 5))
    for (const id of sm.sessions.keys()) await sm.flushSession(id)
    await new Promise(resolve => setTimeout(resolve, 0))
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'own-sign-ins-'))
    sm = new SessionManager()
    events = []
    said = []
    waits = []
    stopped = []
    looks = 0
    signIns = new Map()
    sm.setEventSink(((_channel: string, _to: unknown, event: never) => { events.push(event) }) as never)
    // a turn that begins and ends at once
    sm.sendMessage = (async (id: string, text: string, _a: unknown, _s: unknown, options: SendMessageOptions) => {
      said.push([id, text, options])
      beginTurnSignIns.call(sm, sm.sessions.get(id)!)
    }) as never
    sm.setOwnSignInsHost(host)
    managed = chat('chat', { turnPersons: new Set(['olivia']) })
    managed.messages.push({ id: 'm1', role: 'user', content: 'Make a ticket', timestamp: 1, author: { id: 'olivia', name: 'Olivia Owner' } })
  })
  afterEach(() => {
    sm.setOwnSignInsHost(null)
    sm.cleanup()
    rmSync(root, { recursive: true, force: true })
  })

  it('without a host (the desktop, or a workspace that has it switched off) there are no such sources', async () => {
    expect(ownSignInRuleOf(source('tickets'))).toBe(TICKETS)
    sm.setOwnSignInsHost(null)
    expect(stopped).toEqual(['there', 'changed'])
    expect(ownSignInRuleOf(source('tickets'))).toBeNull()
    expect(await askForOwnSignIn('chat', source('tickets'))).toBeNull()
    expect([needed(), cards()]).toEqual([expect.stringContaining('Account, Connected apps'), []])
  })

  it('asks for the person of the turn, for nobody when it is unclear, and for the work itself when nobody waits for it', () => {
    expect(sourcePersonOf(sm, managed)).toEqual({ kind: 'person', id: 'olivia' })
    managed.turnPersons!.add('eddie')
    expect(sourcePersonOf(sm, managed)).toEqual({ kind: 'several' })
    managed.turnPersons = new Set([throughService('olivia')])
    expect(sourcePersonOf(sm, managed)).toEqual({ kind: 'person', id: 'olivia' })
    managed.turnPersons = new Set([null])
    expect(sourcePersonOf(sm, managed)).toEqual({ kind: 'nobody' })
    managed.work = { kind: 'cloud_run', askedBy: 'run:7' }
    expect(sourcePersonOf(sm, managed)).toEqual({ kind: 'work', name: 'run:7' })
    // a person who writes into the run asks themselves
    managed.turnPersons = new Set(['eddie'])
    expect(sourcePersonOf(sm, managed)).toEqual({ kind: 'person', id: 'eddie' })
    const scheduled = chat('scheduled', { triggeredBy: { automationId: 'a1' } })
    expect(sourcePersonOf(sm, scheduled)).toEqual({ kind: 'work', name: 'automation:a1' })
    const helper = chat('helper', { parentSessionId: 'scheduled' })
    expect(sourcePersonOf(sm, helper)).toEqual({ kind: 'work', name: 'automation:a1' })
    const thread = chat('thread')
    setWorksFor(thread, nobodySince('schedule'))
    expect(sourcePersonOf(sm, thread)).toEqual({ kind: 'work', name: 'schedule' })
  })

  it('tells the agent with the turn what waits for a sign-in, and forgets it with the next turn', () => {
    const turn = sourceTurnOf.call(sm, managed, true)
    turn.found!(TICKETS, { state: 'needed', person: 'olivia' })
    turn.found!(WIKI, { state: 'signed_in', person: 'olivia', signIn: '1' })
    expect(turnSignInsNote(managed)).toContain('- Tickets (source "tickets"): the person who asked has not signed in there yet')
    expect(turnSignInsNote(managed)).not.toContain('Wiki')
    sourceTurnOf.call(sm, managed, true)
    expect(turnSignInsNote(managed)).toBeNull()
  })

  it('shows one card, however many calls wait for it, and another word when the sign-in has ended', () => {
    expect(needed()).toContain('Stop here, and say in one sentence what waits for it.')
    needed()
    needed()
    expect(cards()).toEqual([{ source: { id: 's1', slug: 'tickets', name: 'Tickets' }, isAgain: false, isKey: false, person: { id: 'olivia', name: 'Olivia Owner' }, url: 'https://app.nexgile.test/account/connected-apps?source=s1', status: 'waiting' }])
    expect(managed.messages.at(-1)!.content).toBe('Waits for Olivia Owner to sign in to Tickets')
    expect(waits).toEqual([{ sessionId: 'chat', person: 'olivia', sourceId: 's1' }])
    needed('ended')
    expect(cards().map(card => card.isAgain)).toEqual([true])
    needed('needed', WIKI)
    needed('needed', TICKETS, managed, 'eddie')
    expect(cards().map(card => [card.source.slug, card.person.id, card.isKey])).toEqual([['tickets', 'olivia', false], ['wiki', 'olivia', true], ['tickets', 'eddie', false]])
    expect(events.filter(event => event.type === 'source_sign_in')).toHaveLength(4)
    expect(waitsForSignIn(managed)).toBe('Waits for somebody to sign in to Tickets and Wiki with their own account.')
  })

  it('puts the card below what the agent said of it, once, and leaves one of an earlier turn where it is', () => {
    const say = (content: string) => { managed.messages.push({ id: content, role: 'assistant', content, timestamp: 3 }) }
    const order = () => managed.messages.map(message => message.sourceSignIn?.source.name ?? message.content)
    needed()
    needed('needed', WIKI)
    say('I need Tickets')
    say('and the Wiki')
    events = []
    endTurnSignIns.call(sm, managed)
    expect(order()).toEqual(['Make a ticket', 'I need Tickets', 'and the Wiki', 'Tickets', 'Wiki'])
    expect(events.map(event => event.message?.sourceSignIn?.source.name)).toEqual(['Tickets', 'Wiki'])
    const times = managed.messages.slice(3).map(message => message.timestamp)
    expect(times[0]! < times[1]! && times[0]! > 3).toBe(true)
    endTurnSignIns.call(sm, managed)
    writes('eddie', 'Eddie Editor')
    say('Something else')
    endTurnSignIns.call(sm, managed)
    expect([order().slice(3), events.length]).toEqual([['Tickets', 'Wiki', 'Go', 'Something else'], 2])
  })

  it('goes on once they signed in, with no words of a person in between', async () => {
    needed()
    await there(waits[0]!, 'signed_in')
    await tick()
    expect(cards().map(card => card.status)).toEqual(['signed_in'])
    expect([waits, waitsForSignIn(managed)]).toEqual([[], undefined])
    expect(said).toEqual([['chat', expect.stringContaining('The person signed in to Tickets with their own account.'), { hidden: true }]])
    // heard twice: nothing more happens
    await there({ sessionId: 'chat', person: 'olivia', sourceId: 's1' }, 'signed_in')
    await tick()
    expect(said).toHaveLength(1)
  })

  it('goes on when nobody signs in there themselves any more', async () => {
    needed()
    await there(waits[0]!, 'over')
    await tick()
    expect([cards()[0]!.status, said[0]![1]]).toEqual(['over', expect.stringContaining('Nobody signs in to Tickets with their own account any more.')])
  })

  it('goes on for the person whom it waited for when somebody else wrote meanwhile, and keeps that a service asked for them', async () => {
    needed()
    managed.turnPersons = new Set(['eddie'])
    await there(waits[0]!, 'signed_in')
    await tick()
    managed.turnPersons = new Set([throughService('olivia')])
    needed('needed', WIKI)
    managed.turnPersons = new Set(['eddie'])
    await there(waits[0]!, 'signed_in')
    await tick()
    // after a restart nobody knows how they asked: their rights count, and their name does not
    managed.signInFor = undefined
    needed('ended', TICKETS)
    managed.signInFor = undefined
    await there(waits[0]!, 'signed_in')
    await tick()
    expect(said.map(([, , options]) => options)).toEqual([{ hidden: true, actsFor: ['olivia'] }, { hidden: true, actsFor: [throughService('olivia')] }, { hidden: true, actsFor: [throughService('olivia')] }])
  })

  it('a turn that still runs ends first, and words of a person or a stop come before it', async () => {
    managed.isProcessing = true
    needed()
    await there(waits[0]!, 'signed_in')
    await tick()
    expect(said).toEqual([])
    managed.isProcessing = false
    endTurnSignIns.call(sm, managed)
    await tick()
    expect(said).toHaveLength(1)
    // what a person wrote meanwhile is answered first
    managed.isProcessing = true
    needed()
    await there(waits[0]!, 'signed_in')
    managed.isProcessing = false
    managed.messageQueue.push({ message: 'Another thing' } as never)
    endTurnSignIns.call(sm, managed)
    await tick()
    expect([said.length, cards().at(-1)!.status]).toEqual([1, 'waiting'])
    managed.messageQueue.length = 0
    endTurnSignIns.call(sm, managed)
    await tick()
    expect([said.length, cards().at(-1)!.status]).toEqual([2, 'signed_in'])
    // and after a stop nothing begins by itself
    managed.isProcessing = true
    needed()
    await there(waits[0]!, 'signed_in')
    managed.isProcessing = false
    managed.stopRequested = true
    endTurnSignIns.call(sm, managed)
    await tick()
    expect([said.length, cards().at(-1)!.status, managed.signInNotice, waits]).toEqual([2, 'signed_in', undefined, []])
  })

  it('a kill before the turn begins loses nothing: the card still waits, and it is said again; one that cannot begin is not tried for ever', async () => {
    const { sendMessage } = sm
    sm.sendMessage = (async () => {}) as never
    needed()
    await there(waits[0]!, 'signed_in')
    await there(waits[0]!, 'signed_in')
    expect([cards()[0]!.status, waits.length]).toEqual(['waiting', 1])
    // the next runner knows nothing of it
    managed.signInNotice = undefined
    sm.sendMessage = sendMessage
    await there(waits[0]!, 'signed_in')
    await tick()
    expect([cards()[0]!.status, waits, said.length]).toEqual(['signed_in', [], 1])
    sm.sendMessage = (async () => { throw new Error('no model') }) as never
    needed('needed', WIKI)
    await there(waits[0]!, 'signed_in')
    await tick()
    expect([cards()[1]!.status, waits, managed.signInNotice]).toEqual(['signed_in', [], undefined])
  })

  it('it is looked for until the disk says that the card is settled, so a kill in between does not leave one that waits for ever', async () => {
    needed()
    await sm.flushSession('chat')
    const onDisk = () => loadSession(root, 'chat')!.messages.flatMap(message => message.sourceSignIn?.status ?? [])
    let atTheEnd: string[] | undefined
    const { stopWaiting } = host
    host.stopWaiting = (...all) => { atTheEnd ??= onDisk(); stopWaiting(...all) }
    try {
      await there(waits[0]!, 'signed_in')
      expect([cards()[0]!.status, onDisk(), waits.length]).toEqual(['signed_in', ['waiting'], 1])
      // said once more meanwhile: nothing begins again, and it does not end sooner either
      await there(waits[0]!, 'signed_in')
      expect([said.length, onDisk(), waits.length]).toEqual([1, ['waiting'], 1])
      await tick()
      expect([atTheEnd, waits]).toEqual([['signed_in'], []])
      // the agent asks once more while the first one is written down: the new card is looked for
      needed('ended')
      beginTurnSignIns.call(sm, managed)
      sourceTurnOf.call(sm, managed, true).found!(TICKETS, { state: 'signed_in', person: 'olivia', signIn: '2' })
      needed('ended')
      await tick()
      expect([cards().at(-1)!.status, waits.length]).toEqual(['waiting', 1])
    } finally {
      host.stopWaiting = stopWaiting
    }
  })

  it('two sign-ins at once: each card is settled', async () => {
    needed()
    needed('needed', WIKI)
    const both = [...waits]
    await Promise.all(both.map(wait => there(wait, 'signed_in')))
    await tick()
    expect([cards().map(card => card.status), waits]).toEqual([['signed_in', 'signed_in'], []])
  })

  it('a chat that was put away does not go on, and one that is gone waits for nothing', async () => {
    needed()
    managed.isArchived = true
    await there(waits[0]!, 'signed_in')
    await tick()
    expect([said, cards()[0]!.status]).toEqual([[], 'signed_in'])
    waits = [{ sessionId: 'gone', person: 'olivia', sourceId: 's1' }, { sessionId: 'gone', person: 'olivia', sourceId: 's2' }]
    await there(waits[0]!, 'signed_in')
    expect(waits).toEqual([])
  })

  it('their next message goes on with what waited: the card is settled, and nothing else begins', async () => {
    needed()
    sourceTurnOf.call(sm, managed, true).found!(TICKETS, { state: 'signed_in', person: 'olivia', signIn: '1' })
    await tick()
    expect([cards()[0]!.status, waits, said]).toEqual(['signed_in', [], []])
  })

  it('a server that is made in the middle of a turn settles no card: the agent has its tools with the next turn', () => {
    needed()
    sourceTurnOf.call(sm, managed).found!(TICKETS, { state: 'signed_in', person: 'olivia', signIn: '1' })
    expect([cards()[0]!.status, waits.length]).toEqual(['waiting', 1])
  })

  it('goes on without it when they say so, and does not ask again until they write', async () => {
    needed()
    const { id } = managed.messages.at(-1)!
    await expect(sm.answerSourceSignIn('chat', id, 'without', 'eddie')).rejects.toThrow('Only the person whom this waits for can answer it.')
    await expect(sm.answerSourceSignIn('chat', id, 'without', undefined)).rejects.toThrow('Only the person')
    await expect(sm.answerSourceSignIn('chat', 'm1', 'without', 'olivia')).rejects.toThrow('This card is not there any more.')
    await expect(sm.answerSourceSignIn('gone', id, 'without', 'olivia')).rejects.toThrow('This card is not there any more.')
    expect((await sm.answerSourceSignIn('chat', id, 'without', 'olivia')).status).toBe('without')
    expect((await sm.answerSourceSignIn('chat', id, 'without', 'olivia')).status).toBe('without')
    await tick()
    expect(said.map(([, text]) => text)).toEqual([expect.stringContaining('The person wants to go on without Tickets.')])
    expect(waits).toEqual([])
    expect(needed()).toContain('do not ask for it again')
    writes('eddie', 'Eddie Editor')
    expect(needed()).toContain('do not ask for it again')
    expect(cards()).toHaveLength(1)
    writes('olivia', 'Olivia Owner')
    expect(needed()).toContain('They see a card')
    expect(cards().map(card => card.status)).toEqual(['without', 'waiting'])
  })

  it('"I signed in" looks at once, also when nothing waits for it any more, and settles nothing by itself', async () => {
    needed()
    waits = []
    const card = await sm.answerSourceSignIn('chat', managed.messages.at(-1)!.id, 'signed_in', 'olivia')
    expect([card.status, looks, waits]).toEqual(['waiting', 1, [{ sessionId: 'chat', person: 'olivia', sourceId: 's1' }]])
  })

  it('a hidden helper shows its card in the chat that people see, which then goes on', async () => {
    const helper = chat('helper', { hidden: true, parentSessionId: 'chat', turnPersons: new Set(['olivia']) })
    const deeper = chat('deeper', { hidden: true, parentSessionId: 'helper', turnPersons: new Set(['olivia']) })
    needed('needed', TICKETS, deeper)
    expect([cards().length, cards(helper), cards(deeper), waits.map(wait => wait.sessionId)]).toEqual([1, [], [], ['chat']])
    const orphan = chat('orphan', { hidden: true, parentSessionId: 'gone', turnPersons: new Set(['olivia']) })
    needed('needed', TICKETS, orphan)
    expect(cards(orphan)).toHaveLength(1)
  })

  it('work that nobody waits for asks the person whom the platform names, and goes on as what it is', async () => {
    const run = chat('run', { turnPersons: new Set([null]) })
    run.work = { kind: 'cloud_run', askedBy: 'run:7' }
    needed('needed', TICKETS, run)
    expect(cards(run)).toMatchObject([{ person: { id: 'olivia', name: '' }, isUnattended: true }])
    // the look for the sign-in at the beginning of a turn says how the owner is called
    const night = chat('night', { turnPersons: new Set([null]), ownSignIns: new Map([[TICKETS.id, [TICKETS, { state: 'needed', person: 'olivia', name: 'Olivia Owner' }]]]) })
    night.work = { kind: 'cloud_run', askedBy: 'run:8' }
    needed('needed', TICKETS, night)
    expect([cards(night)[0]!.person, night.messages.at(-1)!.content]).toEqual([{ id: 'olivia', name: 'Olivia Owner' }, 'Waits for Olivia Owner to sign in to Tickets'])
    waits.pop()
    expect(run.messages.at(-1)!.content).toBe('Waits for somebody to sign in to Tickets')
    await there(waits[0]!, 'signed_in')
    await tick()
    expect(said).toEqual([['run', expect.anything(), { hidden: true }]])
  })

  it('a project takes up its own threads', async () => {
    const taken: string[] = []
    const stop = sm.onNotice((workspaceId, sessionId, text, options) => { taken.push(`${workspaceId}/${sessionId} ${text.includes('signed in to Tickets')} ${JSON.stringify(options)}`); return true })
    needed()
    await there(waits[0]!, 'signed_in')
    expect([taken, said]).toEqual([['ws/chat true {"hidden":true}'], []])
    await tick()
    stop()
    needed('needed', WIKI)
    await there(waits[0]!, 'signed_in')
    await tick()
    expect([taken.length, said.length]).toEqual([1, 1])
  })

  it('an agent that asks for a sign-in hears what holds', async () => {
    signIns.set('s1', { state: 'needed', person: 'olivia' })
    expect(await askForOwnSignIn('chat', source('tickets'))).toContain('They see a card in this chat')
    expect(cards()).toHaveLength(1)
    expect(await askForOwnSignIn('chat', source('other'))).toBeNull()
    expect(await askForOwnSignIn('gone', source('tickets'))).toContain('Account, Connected apps')
    expect(await askForOwnSignIn('chat', source('wiki'))).toContain('did not answer')
    signIns.set('s2', { state: 'nobody' })
    expect(await askForOwnSignIn('chat', source('wiki'))).toContain('nobody who works in this workspace now asked for this')
    managed.turnPersons!.add('eddie')
    expect(await askForOwnSignIn('chat', source('tickets'))).toContain('More than one person wrote')
  })

  it('an agent that asks for a sign-in that is there already goes on after its turn', async () => {
    managed.isProcessing = true
    signIns.set('s1', { state: 'signed_in', person: 'olivia', signIn: '1' })
    expect(await askForOwnSignIn('chat', source('tickets'))).toContain('Its tools are there with your next turn')
    expect(cards()).toEqual([])
    managed.isProcessing = false
    endTurnSignIns.call(sm, managed)
    await tick()
    expect(said).toHaveLength(1)
    // the turn that went on because of it does not go on for ever when the source has no tools
    managed.isProcessing = true
    expect(await askForOwnSignIn('chat', source('tickets'))).toContain('it still does not offer its tools')
    managed.isProcessing = false
    endTurnSignIns.call(sm, managed)
    await tick()
    expect(said).toHaveLength(1)
  })

  it('the turn that is followed by another one at once does not count as the end of the work, and one that waits for a sign-in does', async () => {
    const ends: unknown[] = []
    sm.onSessionComplete(({ backgroundWorkRunning, waitsFor }) => { ends.push([backgroundWorkRunning, waitsFor]) })
    const turn = async (how: 'complete' | 'interrupted', during: () => unknown) => {
      sm.setProcessing(managed, true)
      await during()
      if (how === 'interrupted') managed.stopRequested = true
      await sm.onProcessingStopped('chat', how)
      managed.stopRequested = false
      await tick()
    }
    signIns.set('s1', { state: 'signed_in', person: 'olivia', signIn: '1' })
    await turn('complete', () => askForOwnSignIn('chat', source('tickets')))
    await turn('complete', () => {})
    await turn('interrupted', () => askForOwnSignIn('chat', source('tickets')))
    signIns.clear()
    await turn('complete', () => needed())
    expect(ends).toEqual([[1, undefined], [0, undefined], [0, undefined], [0, expect.stringContaining('to sign in to Tickets')]])
  })

  it('a chat that was begun without the source has it from the next turn on, once its person is signed in, and one of a project that switched it off does not', async () => {
    const turned = () => events.flatMap(event => (event.type === 'sources_changed' ? [[event.sessionId, (event as { enabledSourceSlugs?: string[] }).enabledSourceSlugs]] : []))
    // signed in already when the agent asks
    managed.enabledSourceSlugs = ['wiki']
    managed.isProcessing = true
    signIns.set('s1', { state: 'signed_in', person: 'olivia', signIn: '1' })
    await askForOwnSignIn('chat', source('tickets'))
    await askForOwnSignIn('chat', source('tickets'))
    expect([managed.enabledSourceSlugs, turned()]).toEqual([['wiki', 'tickets'], [['chat', ['wiki', 'tickets']]]])
    managed.isProcessing = false
    endTurnSignIns.call(sm, managed)
    await tick()
    expect(loadSession(root, 'chat')?.enabledSourceSlugs).toEqual(['wiki', 'tickets'])

    // signed in later, and a source whose sign-in is for everybody since a moment ago
    for (const how of ['signed_in', 'over'] as const) {
      const later = chat(`later-${how}`)
      needed('needed', TICKETS, later)
      expect(later.enabledSourceSlugs ?? []).toEqual([])
      await there(waits.find(wait => wait.sessionId === later.id)!, how)
      expect(later.enabledSourceSlugs).toEqual(['tickets'])
    }

    const without = chat('without', { projectId: 'p1' })
    setThreadSessionTools('without', { sources: { switches: { tickets: false } } })
    needed('needed', TICKETS, without)
    await there(waits.find(wait => wait.sessionId === 'without')!, 'signed_in')
    setThreadSessionTools('without', undefined)
    expect(without.enabledSourceSlugs ?? []).toEqual([])
  })

  it('asks the platform once more before everybody is asked for one sign-in', async () => {
    signIns.set('s1', { state: 'needed', person: 'olivia' })
    const { ruleOf } = host
    let asked = 0
    let isChosen = false
    Object.assign(host, { ruleOf: (of: never) => (isChosen ? ruleOf(of) : null), hearNow: async () => { asked++; isChosen = asked === 2 } })
    try {
      expect(await askForOwnSignIn('chat', source('tickets'))).toBeNull()
      // an administrator chose it a moment ago, and no heartbeat said so yet
      expect(await askForOwnSignIn('chat', source('tickets'))).toContain('They see a card in this chat')
      expect(cards()).toHaveLength(1)
      // and not once it is known
      await askForOwnSignIn('chat', source('tickets'))
      expect(asked).toBe(2)
    } finally {
      Object.assign(host, { ruleOf, hearNow: undefined })
    }
  })

  it('a card for the sign-in that everybody uses is taken back when each person has their own, and the chat goes on by itself', async () => {
    for (const slug of ['tickets', 'wiki', 'other']) {
      mkdirSync(join(root, 'sources', slug), { recursive: true })
      writeFileSync(join(root, 'sources', slug, 'config.json'), JSON.stringify({ id: slug, slug, name: slug, enabled: true, provider: slug, type: 'mcp', mcp: { transport: 'http', url: `https://${slug}.test/mcp`, authType: 'oauth' } }))
    }
    const waits = (id: string, slug: string) => {
      const made = chat(id, { turnPersons: new Set(['olivia']), pendingAuthRequestId: `r-${id}`, pendingAuthRequest: { type: 'oauth', requestId: `r-${id}`, sessionId: id, sourceSlug: slug, sourceName: slug } as never })
      made.messages.push({ id: `a-${id}`, role: 'auth-request', content: 'Sign in', timestamp: 3, authRequestId: `r-${id}`, authSourceSlug: slug, authStatus: 'pending' })
      return () => [made.messages.at(-1)!.authStatus, made.pendingAuthRequestId]
    }
    const [tickets, wiki, other] = [waits('asks', 'tickets'), waits('reads', 'wiki'), waits('beside', 'other')]
    changed(new Set(['tickets', 'wiki', 'other']))
    await tick()
    expect(tickets()).toEqual(['cancelled', undefined])
    // who has none of their own reads there with the one for everybody, and the third is a source as ever
    expect([wiki(), other()]).toEqual([['pending', 'r-reads'], ['pending', 'r-beside']])
    expect(said.map(([id, , options]) => [id, options])).toEqual([['asks', { hidden: true }]])
    expect(said[0]![1]).toStartWith('An administrator chose that everybody signs in to Tickets with their own account')
    // heard twice, it goes on once
    changed(new Set(['tickets']))
    await tick()
    expect(said).toHaveLength(1)
  })

  it('another choice connects anew only the chats that have the source in use', async () => {
    const again: string[] = []
    sm.reloadSessionSources = async session => { again.push(session.id); if (session.id === 'broken') throw new Error('no') }
    chat('broken', { agent: {} as never, enabledSourceSlugs: ['tickets'] })
    chat('uses', { agent: {} as never, enabledSourceSlugs: ['wiki', 'tickets'] })
    chat('other', { agent: {} as never, enabledSourceSlugs: ['wiki'] })
    chat('idle', { agent: null, enabledSourceSlugs: ['tickets'] })
    changed(new Set(['tickets']))
    await tick()
    expect(again).toEqual(['broken', 'uses'])
    for (const session of sm.sessions.values()) session.agent = null
  })
})
