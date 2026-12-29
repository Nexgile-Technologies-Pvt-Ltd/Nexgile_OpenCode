/**
 * SPJ-1: the Copy project dialog without React's state: the name it starts with, the key suggested from it, the parts
 * (every one ticked at first, always in the server's order), what is checked before sending, the body sent, what the
 * dialog says once the copy answered, the form as it renders, and the activity sentence of a copied project.
 */
import { describe, expect, test } from 'bun:test'
import { PROJECT_COPY_PARTS, type ProjectCopy } from '@nexgile/platform-client'
import { activityWords } from '../components/ActivityList'
import { CopyProjectFields, CopyResult } from '../components/CopyProjectDialog'
import { checkCopy, copiedOf, copyBody, copyDefaults, copyKey, copyName, copyOutcome, copyProblem, COPY_PART_KEYS, toggledParts, type CopyValues } from '../project-copy'
import { PROJECT_NAME_MAX } from '../project-form'
import { en, render, textOf } from './fixtures'

const named = (name: string) => en('specs.project.copy.defaultName', { name })
const SOURCE = { name: 'Nexgile Checkout', key: 'NC', description: 'Payments for the shop', visibility: 'organisation' as const }

function values(overrides: Partial<CopyValues> = {}): CopyValues {
  return { name: 'Checkout copy', key: 'CC', description: '', visibility: 'private', parts: [...PROJECT_COPY_PARTS], ...overrides }
}

function record(overrides: Partial<ProjectCopy> = {}): ProjectCopy {
  return {
    id: '00000000-0000-4000-8000-000000000c01',
    sourceProjectId: '00000000-0000-4000-8000-000000000c02',
    projectId: '00000000-0000-4000-8000-000000000c03',
    parts: ['product', 'labels', 'automations'],
    done: ['product', 'labels', 'automations'],
    status: 'done',
    failedPart: null,
    error: null,
    counts: [{ part: 'product', copied: 2, skipped: 0 }, { part: 'labels', copied: 8, skipped: 0 }, { part: 'automations', copied: 2, skipped: 0 }],
    createdBy: null,
    createdAt: '2026-12-19T10:00:00.000Z',
    updatedAt: '2026-12-19T10:00:01.000Z',
    ...overrides,
  }
}

describe('copyName', () => {
  test('the project name with "(copy)"', () => {
    expect(copyName('Nexgile Checkout', named)).toBe('Nexgile Checkout (copy)')
  })

  test('a long name is cut so the whole stays within 120 characters, never inside an emoji', () => {
    const long = copyName('x'.repeat(PROJECT_NAME_MAX), named)
    expect(long.length).toBe(PROJECT_NAME_MAX)
    expect(long.endsWith(' (copy)')).toBe(true)
    // the cut would fall between the two halves of the emoji: the emoji goes
    const emoji = copyName(`${'y'.repeat(112)}🚀${'z'.repeat(6)}`, named)
    expect(emoji.length).toBeLessThanOrEqual(PROJECT_NAME_MAX)
    expect(emoji).toBe(`${'y'.repeat(112)} (copy)`)
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(emoji)).toBe(false)
    // a name that fits keeps its emoji
    expect(copyName('Launch 🚀', named)).toBe('Launch 🚀 (copy)')
  })

  test('trailing spaces before the cut are dropped', () => {
    const name = `${'a'.repeat(110)}    ${'b'.repeat(6)}`
    expect(copyName(name, named)).toBe(`${'a'.repeat(110)} (copy)`)
  })
})

describe('copyDefaults', () => {
  test('every part ticked, the key the project\'s own with a number (following the name once it changes), the description and visibility kept', () => {
    const { values: v, keyField } = copyDefaults(SOURCE, named, false)
    expect(v).toEqual({ name: 'Nexgile Checkout (copy)', key: 'NC2', description: 'Payments for the shop', visibility: 'organisation', parts: [...PROJECT_COPY_PARTS] })
    expect(keyField).toEqual({ value: 'NC2', edited: false })
  })

  test('a personal space copies as private; no description gives an empty field', () => {
    const { values: v } = copyDefaults({ ...SOURCE, description: null }, named, true)
    expect(v.visibility).toBe('private')
    expect(v.description).toBe('')
  })

  test('the key does not come from the name: a name with no Latin letter still gets one', () => {
    expect(copyDefaults({ ...SOURCE, name: '日本語', key: 'JP' }, named, false).values.key).toBe('JP2')
  })
})

describe('copyKey', () => {
  test('a number added, or the number at its end counted up, within 6 characters', () => {
    expect(copyKey('NEX')).toBe('NEX2')
    expect(copyKey('NEX2')).toBe('NEX3')
    expect(copyKey('NEX9')).toBe('NEX10')
    expect(copyKey('ABCDEF')).toBe('ABCDE2')
    expect(copyKey('ABCD99')).toBe('ABC100')
    expect(copyKey('A99999')).toBe('')
    for (const key of ['NEX', 'NEX2', 'ABCDEF', 'ABCD99', 'A99999', 'AB']) {
      const next = copyKey(key)
      expect(next === '' || /^[A-Z][A-Z0-9]{1,5}$/.test(next)).toBe(true)
      expect(next).not.toBe(key)
    }
  })
})

describe('toggledParts', () => {
  test('keeps the server order whatever order the boxes are ticked in, each part once', () => {
    expect(toggledParts([], 'automations', true)).toEqual(['automations'])
    expect(toggledParts(['automations'], 'product', true)).toEqual(['product', 'automations'])
    expect(toggledParts(['product', 'automations'], 'product', true)).toEqual(['product', 'automations'])
    expect(toggledParts(['product', 'automations'], 'product', false)).toEqual(['automations'])
    expect(toggledParts(['labels'], 'labels', false)).toEqual([])
  })
})

describe('checkCopy', () => {
  test('the New project checks, then at least one part', () => {
    expect(checkCopy(values())).toEqual([])
    expect(checkCopy(values({ parts: [] }))).toEqual([{ field: 'parts', key: 'specs.project.copy.partsRequired' }])
    expect(checkCopy(values({ name: '  ', key: '', parts: [] })).map(f => f.field)).toEqual(['name', 'key', 'parts'])
    expect(checkCopy(values({ key: '1AB' }))[0]).toEqual({ field: 'key', key: 'specs.project.errors.invalidKey' })
    expect(checkCopy(values({ name: 'x'.repeat(PROJECT_NAME_MAX + 1) }))[0]?.key).toBe('specs.project.form.nameTooLong')
    expect(checkCopy(values({ description: 'bell\u0007' }))[0]?.field).toBe('description')
  })
})

describe('copyBody', () => {
  test('trimmed name and description (none: null), the parts in the server order', () => {
    expect(copyBody(values({ name: '  Checkout copy ', description: '   ', parts: ['automations', 'product'] }))).toEqual({
      name: 'Checkout copy',
      key: 'CC',
      description: null,
      visibility: 'private',
      parts: ['product', 'automations'],
    })
    expect(copyBody(values({ description: ' Payments\n' })).description).toBe('Payments')
  })
})

describe('copyOutcome', () => {
  test('done, with the automations left out counted', () => {
    expect(copyOutcome(record())).toEqual({ status: 'done', part: null, reasonKey: null, skipped: 0 })
    expect(copyOutcome(record({ counts: [{ part: 'automations', copied: 1, skipped: 2 }] })).skipped).toBe(2)
  })

  test('a copy that stopped names its part and the sentence of its code (an unknown code: the generic one)', () => {
    expect(copyOutcome(record({ status: 'failed', failedPart: 'product', error: 'limit_reached', done: [] }))).toEqual({ status: 'failed', part: 'product', reasonKey: 'specs.project.errors.limitReached', skipped: 0 })
    expect(copyOutcome(record({ status: 'failed', failedPart: 'design', error: 'internal' })).reasonKey).toBe('specs.project.errors.unexpected')
    expect(copyOutcome(record({ status: 'failed', failedPart: 'design', error: null })).reasonKey).toBe('specs.project.errors.unexpected')
    // #1287: no room for the files of the documents, before the copy or while it ran
    expect(copyOutcome(record({ status: 'failed', failedPart: 'design', error: 'quota_exceeded' })).reasonKey).toBe('specs.project.copy.noRoom')
    expect([copyProblem({ status: 402, code: 'quota_exceeded' }), copyProblem({ status: 422, code: 'limit_reached' })].map((p) => p.key)).toEqual(['specs.project.copy.noRoom', 'specs.project.errors.limitReached'])
    // a code that is an Object property name is not a sentence
    expect(copyOutcome(record({ status: 'failed', failedPart: 'design', error: 'constructor' })).reasonKey).toBe('specs.project.errors.unexpected')
  })
})

describe('copiedOf', () => {
  test('how many of a part the copy has; none of a part that was not chosen or where the copy stopped', () => {
    const copy = record({ counts: [{ part: 'features', copied: 7, skipped: 1 }, { part: 'labels', copied: 8, skipped: 0 }] })
    expect(copiedOf(copy, 'features')).toBe(7)
    expect(copiedOf(copy, 'labels')).toBe(8)
    expect(copiedOf(copy, 'product')).toBe(0)
  })
})

describe('CopyProjectFields', () => {
  const base = {
    keyField: { value: 'CC', edited: false },
    keyCheck: null,
    personal: false,
    faults: [],
    problem: null,
    busy: false,
    onName: () => {},
    onKey: () => {},
    onChange: () => {},
  }

  test('the name, key, description, visibility and every part with its hint, all ticked, and what is never copied', () => {
    const html = render(<CopyProjectFields {...base} values={values()} />)
    const text = textOf(html)
    for (const part of PROJECT_COPY_PARTS) {
      expect(text).toContain(en(COPY_PART_KEYS[part].label))
      expect(text).toContain(en(COPY_PART_KEYS[part].hint))
    }
    expect(html.match(/type="checkbox"/g)).toHaveLength(PROJECT_COPY_PARTS.length)
    expect(html.match(/checked=""/g)?.length).toBeGreaterThanOrEqual(PROJECT_COPY_PARTS.length)
    for (const words of [en('specs.project.form.name'), en('specs.project.form.key'), en('specs.project.form.description'), en('specs.project.form.visibility'), en('specs.project.copy.partsLegend'), en('specs.project.copy.neverCopied'), en('specs.project.form.keySuggested')]) {
      expect(text).toContain(words)
    }
    expect(html).toContain('<legend')
  })

  test('a personal space shows no visibility (the copy stays private)', () => {
    const text = textOf(render(<CopyProjectFields {...base} personal values={values()} />))
    expect(text).not.toContain(en('specs.project.form.visibility'))
  })

  test('errors under their fields: no part, a taken key (checked or answered), a refused name', () => {
    const noParts = render(<CopyProjectFields {...base} values={values({ parts: [] })} faults={[{ field: 'parts', key: 'specs.project.copy.partsRequired' }]} />)
    expect(noParts).toContain('data-copy-parts-error')
    expect(textOf(noParts)).toContain(en('specs.project.copy.partsRequired'))
    expect(noParts).toMatch(/<fieldset[^>]*aria-invalid="true"/)

    const checked = render(<CopyProjectFields {...base} values={values()} keyCheck={{ key: 'CC', state: 'taken' }} />)
    expect(textOf(checked)).toContain(en('specs.project.errors.keyTaken'))
    expect(checked).toContain('data-key-check="taken"')
    // an answer for an older key says nothing
    const stale = render(<CopyProjectFields {...base} values={values()} keyCheck={{ key: 'CX', state: 'taken' }} />)
    expect(textOf(stale)).not.toContain(en('specs.project.errors.keyTaken'))

    const answered = render(<CopyProjectFields {...base} values={values()} problem={{ key: 'specs.project.errors.keyTaken', field: 'key' }} />)
    expect(answered).toMatch(/data-project-key-input=""[^>]*|aria-invalid="true"/)
    expect(textOf(answered)).toContain(en('specs.project.errors.keyTaken'))
  })

  test('while copying, every field and box is disabled', () => {
    const html = render(<CopyProjectFields {...base} busy values={values()} />)
    expect(html).toMatch(/<fieldset[^>]*disabled=""/)
    expect(html).toMatch(/<input[^>]*name="name"[^>]*disabled=""|<input[^>]*disabled=""[^>]*name="name"/)
  })
})

describe('CopyResult', () => {
  test('a copy that stopped: which part, why, and what was copied before it', () => {
    const text = textOf(render(<CopyResult projectKey="NCC" copy={record({ status: 'failed', failedPart: 'design', error: 'limit_reached', done: ['product', 'steering'] })} />))
    expect(text).toContain(en('specs.project.copy.stopped', { key: 'NCC', part: en('specs.project.copy.parts.design') }))
    expect(text).toContain(en('specs.project.errors.limitReached'))
    expect(text).toContain(en('specs.project.copy.copiedParts', { parts: 'Product documents and Steering documents' }))
  })

  test('a copy that stopped at its first part copied nothing', () => {
    const text = textOf(render(<CopyResult projectKey="NCC" copy={record({ status: 'failed', failedPart: 'product', error: 'limit_reached', done: [] })} />))
    expect(text).toContain(en('specs.project.copy.nothingCopied'))
  })

  test('a copy that left automations out says how many', () => {
    const html = render(<CopyResult projectKey="NCC" copy={record({ counts: [{ part: 'automations', copied: 1, skipped: 2 }] })} />)
    expect(textOf(html)).toContain(en('specs.project.copy.ready', { key: 'NCC' }))
    expect(textOf(html)).toContain(en('specs.project.copy.skipped', { count: 2 }))
    expect(en('specs.project.copy.skipped', { count: 1 })).toContain('1 automation was')
  })
})

describe('activity', () => {
  test('a copied project says so without naming the project it came from', () => {
    const entry = { id: '1', verb: 'specs.project.copied', objectType: 'spec_project', objectId: 'p', source: 'person' as const, sourceRef: null, chainDepth: 0, actorUserId: 'u', data: { source_project_id: 'x', parts: ['labels'], status: 'done' }, at: '2026-12-19T10:00:00.000Z' }
    const words = activityWords(entry, { person: () => 'Alice', spec: () => null }, key => en(key))
    expect(en(words.key, words.values)).toBe('Alice made the project as a copy of another project')
  })
})
