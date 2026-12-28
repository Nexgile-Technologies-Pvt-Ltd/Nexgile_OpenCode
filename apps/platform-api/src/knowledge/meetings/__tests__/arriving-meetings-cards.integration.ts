/**
 * From the end of a meeting to the cards that wait at home (KNW-6 with KNW-4, #1945), at Teams, Zoom and Google Meet: with the real reading of
 * a meeting and a scripted agent, and a clock that goes on minute by minute.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { MeetingPoints, ProjectWaitList } from '@nexgile/platform-client'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { scriptedJobs, type ScriptedJobs } from '../../../../test/helpers/scripted-jobs.ts'
import { MEETINGS_FINISHED_SUBSCRIBER, meetingsEnv, startMeetings } from '../../../specs/meetings/env.ts'
import { readArrived } from '../../../specs/meetings/service.ts'
import { A, P, project, w } from '../../__tests__/sync-world.ts'
import { call, choose, closeMeetingsWorld, connect, fakes, held, KINDS, look, mia, MINUTE, mine, nothingThere, ok, openMeetingsWorld, pass, PLACES, signedIn } from './meetings-world.ts'

setDefaultTimeout(120_000)
let agent: ScriptedJobs
beforeAll(async () => {
  await openMeetingsWorld('km-cards')
  await shareAiConnection(w, P.owner, A)
  agent = await scriptedJobs(w, startMeetings, { subscribers: [MEETINGS_FINISHED_SUBSCRIBER] })
  look.haveRead = (asked) => readArrived(meetingsEnv(agent.deps), asked)
}, 120_000)
afterAll(async () => {
  await agent?.close()
  await closeMeetingsWorld()
}, 60_000)
beforeEach(nothingThere)

const DECIDED = { what: 'page', text: 'The team approves refunds up to 1,000 euros.', short: 'refunds up to 1,000 by the team', title: 'Refunds', folder: ['Shop'], quote: 'Up to 1,000 the team decides.' }

describe('the cards', () => {
  for (const kind of KINDS) {
    test(`${kind}: they wait at home within 15 minutes after the meeting`, async () => {
      const connection = await connect(kind)
      expect(await signedIn(P.editor, connection)).toBe('ok')
      ok(await choose(P.editor, { kind: 'words', connectionId: connection.id, words: 'weekly', isPrivate: false, everyoneKnows: true, outsideKnow: false }), 201)
      await pass(1)
      agent.script = () => `\`\`\`json\n${JSON.stringify({ points: [{ ...DECIDED, page: null }], back: [] })}\n\`\`\``
      const meeting = held(fakes[PLACES[kind]], 'Weekly')
      const waits = async (who: typeof P.editor) => ProjectWaitList.parse(ok(await call(who, 'GET', `/spec-projects/${project}/waits`))).items.filter((i) => i.kind === 'meeting')
      let minutes = 0
      while ((await waits(P.editor)).length === 0 && minutes < 20) {
        await pass(1)
        await agent.settle()
        minutes = (w.clock.now - meeting.endedAt.getTime()) / MINUTE
      }
      expect(minutes).toBeLessThan(15)
      // they wait for the person who brought the meeting, and stand at the file for everybody who may read it
      expect(await waits(mia)).toEqual([])
      const { fileId } = (await mine(P.editor)).recent[0]!
      const seen = MeetingPoints.parse(ok(await call(P.editor, 'GET', `/spec-projects/${project}/meetings/${fileId}`)))
      expect(seen.reading).toMatchObject({ state: 'done', startedBy: { id: P.editor.userId } })
      expect(seen.points).toMatchObject([{ short: DECIDED.short, speaker: 'Mia Member', second: 21 }])
      expect(MeetingPoints.parse(ok(await call(mia, 'GET', `/spec-projects/${project}/meetings/${fileId}`)))).toMatchObject({ mayTake: true, points: [{ short: DECIDED.short }] })
      console.log(`[knw-6] ${kind}: ${minutes} minutes from the end of the meeting to its cards`)
    })
  }
})
