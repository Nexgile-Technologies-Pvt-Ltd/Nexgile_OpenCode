/** #1865: which event of a project says that what a page offers to choose from is not all there is any more. */
import { describe, expect, test } from 'bun:test'
import { changesDocuments, changesPeople, changesPhases, changesSpecs } from '../use-choices'

const event = (verb: string, objectType: string) => ({ verb, objectType })

describe('what changes a list to choose from', () => {
  test('people: who came, who left, and another role on the project or a part of it', () => {
    expect(changesPeople(event('specs.member.added', 'member'))).toBe(true)
    expect(changesPeople(event('specs.member.access_changed', 'member'))).toBe(true)
    expect(changesPeople(event('specs.work_item.updated', 'work_item'))).toBe(false)
  })

  test('phases: a new one and a new name, and not the approval of a phase of a spec', () => {
    expect(changesPhases(event('specs.phase.created', 'phase'))).toBe(true)
    expect(changesPhases(event('specs.phase.updated', 'phase'))).toBe(true)
    expect(changesPhases(event('specs.phase.approved', 'approval'))).toBe(false)
  })

  test('specs: a new one, one that is gone and a new name, and not the texts of one', () => {
    for (const verb of ['created', 'updated', 'deleted']) expect(changesSpecs(event(`specs.spec.${verb}`, 'spec'))).toBe(true)
    expect(changesSpecs(event('specs.document.changed', 'document'))).toBe(false)
  })

  test('features: a new one, a new name or place, one that is retired, and not each word that somebody writes', () => {
    expect(changesDocuments(event('specs.feature_retirement.retired', 'document'))).toBe(true)
    for (const verb of ['created', 'renamed', 'moved', 'deleted']) expect(changesDocuments(event(`specs.project_document.${verb}`, 'document'))).toBe(true)
    expect(changesDocuments(event('specs.document.changed', 'document'))).toBe(false)
  })
})
