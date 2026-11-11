import { describe, expect, it } from 'bun:test'
import {
  filterProjectTools,
  isProjectToolOn,
  projectToolsAreOpen,
  setProjectToolSwitch,
  setProjectToolsOnlySwitchedOn,
  skillSwitchKey,
  type ProjectTools,
} from '../tools.ts'

describe('project tools (PRJ-08)', () => {
  it('starts with every source and skill on', () => {
    expect(isProjectToolOn(undefined, 'sources', 'github')).toBe(true)
    expect(isProjectToolOn({}, 'skills', 'commit')).toBe(true)
    expect(projectToolsAreOpen(undefined)).toBe(true)
  })

  it('turns one source off for the project, leaving the others on', () => {
    const tools = setProjectToolSwitch(undefined, 'sources', 'slack', false)
    expect(isProjectToolOn(tools, 'sources', 'slack')).toBe(false)
    expect(isProjectToolOn(tools, 'sources', 'github')).toBe(true)
    // Skills are a separate list
    expect(isProjectToolOn(tools, 'skills', 'slack')).toBe(true)
    expect(projectToolsAreOpen(tools)).toBe(false)
    const items = [{ slug: 'github' }, { slug: 'slack' }, { slug: 'linear' }]
    expect(filterProjectTools(tools, 'sources', items, i => i.slug).map(i => i.slug)).toEqual(['github', 'linear'])
  })

  it('with "Only the ones I switched on", keeps what was on and turns new ones off', () => {
    let tools: ProjectTools | undefined = setProjectToolSwitch(undefined, 'skills', 'review', false)
    tools = setProjectToolsOnlySwitchedOn(tools, 'skills', true, ['commit', 'review'])
    expect(isProjectToolOn(tools, 'skills', 'commit')).toBe(true)
    expect(isProjectToolOn(tools, 'skills', 'review')).toBe(false)
    // A skill added later is off for the project
    expect(isProjectToolOn(tools, 'skills', 'weekly-report')).toBe(false)
    // …until it is switched on
    tools = setProjectToolSwitch(tools, 'skills', 'weekly-report', true)
    expect(isProjectToolOn(tools, 'skills', 'weekly-report')).toBe(true)
    // Sources are not affected
    expect(isProjectToolOn(tools, 'sources', 'anything')).toBe(true)
  })

  it('turning "Only the ones I switched on" off brings new ones back on, keeping switched-off ones off', () => {
    let tools = setProjectToolsOnlySwitchedOn(undefined, 'sources', true, ['github'])
    tools = setProjectToolSwitch(tools, 'sources', 'github', false)
    tools = setProjectToolsOnlySwitchedOn(tools, 'sources', false)
    expect(isProjectToolOn(tools, 'sources', 'new-source')).toBe(true)
    expect(isProjectToolOn(tools, 'sources', 'github')).toBe(false)
  })

  it('switches a skill by its slug, whatever plugin or workspace qualifies it', () => {
    expect(skillSwitchKey('release-helper:draft-notes')).toBe('draft-notes')
    expect(skillSwitchKey('commit')).toBe('commit')
    const tools = setProjectToolSwitch(undefined, 'skills', 'draft-notes', false)
    expect(isProjectToolOn(tools, 'skills', 'release-helper:draft-notes')).toBe(false)
    expect(isProjectToolOn(tools, 'skills', 'my-workspace:draft-notes')).toBe(false)
  })
})
