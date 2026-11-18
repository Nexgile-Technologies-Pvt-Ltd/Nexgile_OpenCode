/**
 * The starter Content labels are the Nexgile teal: new workspaces get them in teal, and a workspace
 * whose starter labels still have the old purple is moved to teal when its labels load. A color the
 * person picked is never changed.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { getDefaultLabelConfig, loadLabelConfig, saveLabelConfig } from '../storage.ts'
import { flattenLabels } from '../tree.ts'

let workspaceRoot: string

beforeEach(() => {
  workspaceRoot = mkdtempSync(join(tmpdir(), 'labels-starter-colors-'))
})

afterEach(() => {
  rmSync(workspaceRoot, { recursive: true, force: true })
})

const colorOf = (labels: ReturnType<typeof flattenLabels>, id: string) => labels.find(label => label.id === id)?.color

describe('starter label colors', () => {
  it('seeds the Content family in teal and Code in blue', () => {
    const labels = flattenLabels(getDefaultLabelConfig().labels)
    expect(colorOf(labels, 'code')).toEqual({ light: '#1D4ED8', dark: '#93C5FD' })
    expect(colorOf(labels, 'content')).toEqual({ light: '#14B8A6', dark: '#2DD4BF' })
    expect(colorOf(labels, 'writing')).toEqual({ light: '#0F766E', dark: '#5EEAD4' })
    expect(colorOf(labels, 'research')).toEqual({ light: '#10B981', dark: '#34D399' })
    expect(colorOf(labels, 'design')).toEqual({ light: '#22C55E', dark: '#4ADE80' })
  })

  it('moves starter labels still in the old purple to teal, and keeps a color the person picked', () => {
    saveLabelConfig(workspaceRoot, {
      version: 1,
      labels: [{ id: 'code', name: 'Code', color: { light: '#4F46E5', dark: '#818CF8' } }, {
        id: 'content',
        name: 'Content',
        color: { light: '#8b5cf6', dark: '#a78bfa' },
        children: [
          { id: 'writing', name: 'Writing', color: { light: '#7C3AED', dark: '#C4B5FD' } },
          { id: 'research', name: 'Research', color: { light: '#EF4444', dark: '#F87171' } },
          { id: 'design', name: 'Design', color: { light: '#D946EF', dark: '#E879F9' } },
        ],
      }, { id: 'mine', name: 'Mine', color: { light: '#8B5CF6', dark: '#A78BFA' } }],
    })

    const labels = flattenLabels(loadLabelConfig(workspaceRoot).labels)
    expect(colorOf(labels, 'code')).toEqual({ light: '#1D4ED8', dark: '#93C5FD' })
    expect(colorOf(labels, 'content')).toEqual({ light: '#14B8A6', dark: '#2DD4BF' })
    expect(colorOf(labels, 'writing')).toEqual({ light: '#0F766E', dark: '#5EEAD4' })
    expect(colorOf(labels, 'design')).toEqual({ light: '#22C55E', dark: '#4ADE80' })
    // Picked by the person: kept
    expect(colorOf(labels, 'research')).toEqual({ light: '#EF4444', dark: '#F87171' })
    // The old purple on a label of their own is their choice too
    expect(colorOf(labels, 'mine')).toEqual({ light: '#8B5CF6', dark: '#A78BFA' })
    // Written back, so it happens once
    expect(readFileSync(join(workspaceRoot, 'labels', 'config.json'), 'utf-8')).toContain('#14B8A6')
  })
})
