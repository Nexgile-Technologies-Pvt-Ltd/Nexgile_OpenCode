/** How the ready skills are measured with a real model (`scripts/ready-skills-measure.ts`), without one: what is run, what is counted, and when there is no number. */
import { describe, expect, test } from 'bun:test'
import { parse } from 'yaml'
import { BETTER_BY, measureSkill, pointsOf, settingsOf, wantedOf, type RunTests } from '../../../../scripts/ready-skills-measure.ts'
import { readReadySkill } from '../../../../scripts/ready-skills.ts'
import { wordsOf } from '../../../files/bytes.ts'
import { READY_SKILLS } from '../index.ts'

const minutes = readReadySkill('meeting-minutes')
const text = (files: Parameters<RunTests>[0], path: string) => wordsOf(files.get(path)!)
/** Runs nothing: `isRight` says how each case ends. */
const played = (isRight: (test: string, hasSkill: boolean, time: number) => boolean, seen: Array<{ hasSkill: boolean; language: string; tests: string[] }> = []): RunTests => async (files, runs) => {
  const hasSkill = files.has('skills/meeting-minutes/SKILL.md')
  const tests = [...files.keys()].filter((path) => path.startsWith('tests/')).map((path) => path.slice('tests/'.length, -'.yaml'.length))
  seen.push({ hasSkill, language: text(files, 'agents/helper.yaml').includes('Du hilfst') ? 'de' : 'en', tests })
  return { cost_usd: '0.0125', results: tests.flatMap((name) => Array.from({ length: runs }, (_, time) => ({ test: name, result: isRight(name, hasSkill, time) ? 'passed' as const : 'failed' as const, problem: null }))) }
}

describe('a skill is measured', () => {
  test('by its ten cases with it and without it, in German for those who write German', async () => {
    const seen: Array<{ hasSkill: boolean; language: string; tests: string[] }> = []
    const { counts, costUsd, missed } = await measureSkill(minutes, 3, played((name, hasSkill, time) => (hasSkill ? name !== 'two-numbers' || time > 0 : time === 0), seen))
    expect(counts).toEqual({ cases: 10, runs: 3, with: 29, without: 10 })
    expect(missed).toEqual([{ test: 'two-numbers', right: 2 }])
    expect(costUsd).toBeCloseTo(seen.length * 0.0125)
    const german = minutes.content.cases.filter((one) => one.in === 'de').map(({ id }) => id)
    expect(german.length).toBeGreaterThan(0)
    for (const hasSkill of [true, false]) {
      expect(seen.filter((one) => one.hasSkill === hasSkill).flatMap(({ tests }) => tests).sort()).toEqual(minutes.content.cases.map(({ id }) => id).sort())
      expect(seen.find((one) => one.hasSkill === hasSkill && one.language === 'de')?.tests.sort()).toEqual([...german].sort())
    }
  })

  test('and has no number when a case could not run, or when results are missing', async () => {
    const all = played(() => true)
    const away: RunTests = async (files, runs) => { const said = await all(files, runs); return { ...said, results: said.results.map((one, at) => (at === 1 ? { ...one, result: 'could_not_run', problem: { code: 'model_away', message: 'The model did not answer.' } } : one)) } }
    await expect(measureSkill(minutes, 1, away)).rejects.toThrow('could not run: The model did not answer.')
    const fewer: RunTests = async (files, runs) => { const said = await all(files, runs); return { ...said, results: said.results.slice(1) } }
    await expect(measureSkill(minutes, 1, fewer)).rejects.toThrow('results came')
  })

  test('in points of 100 over all runs', () => {
    expect(pointsOf({ cases: 10, runs: 1, with: 10, without: 6 })).toBe(40)
    expect(pointsOf({ cases: 10, runs: 3, with: 27, without: 24 })).toBeCloseTo(10)
    expect(BETTER_BY).toBe(15)
  })
})

describe('the call', () => {
  const env = { ANTHROPIC_API_KEY: 'a', ACME_KEY: 'b' }
  test('takes all skills, three runs, a small model and another one that judges', () => {
    expect(wantedOf([], env)).toEqual({ ids: READY_SKILLS.map(({ id }) => id), runs: 3, minutes: '10', most: null, again: false, dry: false, models: { model: 'claude-haiku-5-5', judge: 'claude-sonnet-5-6', service: null, key: 'ANTHROPIC_API_KEY' } })
    expect(wantedOf(['--only', 'complaints', '--only', 'onboarding', '--most', '2.5', '--runs', '1', '--dry'], env)).toMatchObject({ ids: ['complaints', 'onboarding'], most: 2.5, runs: 1, dry: true })
    // one on this machine asks for no key
    expect(wantedOf(['--service', 'http://127.0.0.1:11434/v1', '--model', 'small', '--judge', 'large'], {}).models).toEqual({ model: 'small', judge: 'large', service: 'http://127.0.0.1:11434/v1', key: null })
  })

  test('is refused with a reason, and never takes the key itself', () => {
    for (const [args, given, why] of [
      [['--only', 'magic'], env, 'no ready skill'], [['--runs', '0'], env, '--runs'], [['--minutes', 'x'], env, '--minutes'], [['--most', '-1'], env, '--most'], [['--service', 'http://127.0.0.1/v1'], env, '--model and --judge'], [[], {}, 'ANTHROPIC_API_KEY is not set'],
      [['--key', 'OTHER_KEY'], env, 'OTHER_KEY is not set'], [['--key', 'sk-abc'], env, 'never the key itself'], [['--model', 'claude-sonnet-5-6'], env, 'another one'], [['--what'], env, '--what'],
    ] as const) expect(() => wantedOf([...args], given)).toThrow(why)
  })

  test('names the key by its variable in the settings, and both models', () => {
    expect(parse(settingsOf({ model: 'small', judge: 'large', service: null, key: 'ANTHROPIC_API_KEY' }))).toEqual({ models: { connections: { mine: { kind: 'anthropic', key: { env: 'ANTHROPIC_API_KEY' } } }, roles: { main: { connection: 'mine', model: 'small' }, judge: { connection: 'mine', model: 'large' } } } })
    expect(parse(settingsOf({ model: 'small', judge: 'large', service: 'https://models.acme.test/v1', key: null }))).toMatchObject({ models: { connections: { mine: { kind: 'openai-compatible', address: 'https://models.acme.test/v1', key: 'none' } }, roles: { judge: { model: 'large', prices: { input: '0' } } } } })
  })
})
