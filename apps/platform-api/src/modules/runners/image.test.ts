/**
 * The `runner_image` setting (PLT-07 step 5): its schema, the stable canary choice and the settings registry's
 * parsing (src/modules/settings/settings.ts). Storing it, the script and the reconciler's use of it are in
 * test/runner-housekeeping.integration.ts.
 */
import { createHash } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { parseSettingValue, SettingValueError } from '../settings/settings.ts'
import { canaryBucket, imageChoice, pinnedByDigest, RunnerImageSetting } from './image.ts'

const A = 'registry.example.com/nexgile/cloud-runner@sha256:' + 'a'.repeat(64)
const B = 'registry.example.com/nexgile/cloud-runner@sha256:' + 'b'.repeat(64)
/** 100 fixed workspace ids, so the counts below never change between runs. */
const IDS = Array.from({ length: 100 }, (_, i) => {
  const h = createHash('sha256').update(`plt07-canary-${i}`).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-7${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
})

function problems(text: string, env = 'development'): string[] {
  try {
    parseSettingValue('runner_image', text, env)
    return []
  } catch (e) {
    if (e instanceof SettingValueError) return e.problems
    throw e
  }
}

describe('RunnerImageSetting', () => {
  test('a missing canaryPercent, a canary share without a canary image and bad references are refused, naming the field', () => {
    expect(problems('{"image":"x"}')).toEqual([expect.stringMatching(/^canaryPercent: /)])
    expect(problems('{"image":"x","canaryPercent":10}')).toEqual(['canaryImage: is required when canaryPercent is above 0'])
    expect(problems('{"image":"x","canaryImage":"y","canaryPercent":101}')).toEqual([expect.stringMatching(/^canaryPercent: /)])
    expect(problems('{"image":"x","canaryImage":"y","canaryPercent":2.5}')).toEqual([expect.stringMatching(/^canaryPercent: /)])
    expect(problems('{"image":"-x","canaryPercent":0}')).toEqual([expect.stringMatching(/^image: must be an image reference/)])
    expect(problems('{"image":"\\"; rm -rf / #","canaryPercent":0}')).toEqual([expect.stringMatching(/^image: /)])
    expect(problems(`{"image":"${'a'.repeat(201)}","canaryPercent":0}`)).toEqual([expect.stringMatching(/^image: /)])
    expect(problems('{"image":"x","canaryPercent":0,"extra":1}')).toEqual([expect.stringMatching(/^\(value\): /)])
    expect(problems('{"image":')).toEqual(['the value is not valid JSON'])
    expect(problems('[]')).toEqual([expect.stringMatching(/^\(value\): /)])
  })

  test('valid values; digests are required in staging and production, tags are fine in development and test', () => {
    expect(RunnerImageSetting.parse({ image: 'nexgile/runner-stub:dev', canaryPercent: 0 })).toEqual({ image: 'nexgile/runner-stub:dev', canaryPercent: 0 })
    expect(problems(JSON.stringify({ image: A, canaryImage: B, canaryPercent: 10 }), 'production')).toEqual([])
    expect(problems(JSON.stringify({ image: 'nexgile/cloud-runner:dev', canaryPercent: 0 }), 'test')).toEqual([])
    expect(problems(JSON.stringify({ image: 'nexgile/cloud-runner:dev', canaryPercent: 0 }), 'staging')).toEqual(['images must be pinned by digest (…@sha256:<64 hex>) in staging'])
    expect(problems(JSON.stringify({ image: A, canaryImage: 'nexgile/cloud-runner:next', canaryPercent: 5 }), 'production')).toEqual(['images must be pinned by digest (…@sha256:<64 hex>) in production'])
    expect(pinnedByDigest({ image: A, canaryPercent: 0 })).toBe(true)
  })
})

describe('imageChoice', () => {
  test('no setting: RUNNER_IMAGE; canaryPercent 0 or 100: everyone gets image or canaryImage', () => {
    expect(imageChoice(null, IDS[0]!, 'fallback:1')).toEqual({ image: 'fallback:1', canary: false })
    expect(IDS.every((id) => imageChoice({ image: A, canaryImage: B, canaryPercent: 0 }, id, 'f').image === A)).toBe(true)
    expect(IDS.every((id) => imageChoice({ image: A, canaryImage: B, canaryPercent: 100 }, id, 'f').image === B)).toBe(true)
  })

  test('canaryPercent 10: between 5 and 15 of 100 workspaces get the canary, the same ones every time', () => {
    const setting = { image: A, canaryImage: B, canaryPercent: 10 }
    const canary = IDS.filter((id) => imageChoice(setting, id, 'f').image === B)
    expect(canary.length).toBeGreaterThanOrEqual(5)
    expect(canary.length).toBeLessThanOrEqual(15)
    for (let round = 0; round < 3; round++) expect(IDS.filter((id) => imageChoice(setting, id, 'f').image === B)).toEqual(canary)
    // Raising the share keeps the workspaces that already had the canary.
    const wider = IDS.filter((id) => imageChoice({ ...setting, canaryPercent: 50 }, id, 'f').image === B)
    expect(canary.every((id) => wider.includes(id))).toBe(true)
  })

  test('the bucket is sha256(workspaceId + ":" + canaryImage) modulo 100, so a new canary image picks other workspaces', () => {
    const id = IDS[7]!
    const expected = Number(BigInt(`0x${createHash('sha256').update(`${id}:${B}`).digest('hex')}`) % 100n)
    expect(canaryBucket(id, B)).toBe(expected)
    const other = `${B.slice(0, -1)}c`
    const a = IDS.filter((x) => canaryBucket(x, B) < 10)
    const b = IDS.filter((x) => canaryBucket(x, other) < 10)
    expect(a).not.toEqual(b)
  })
})
