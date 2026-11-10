/**
 * PRJ-11: every icon the picker offers has a glyph, and anything else draws the
 * default project icon.
 */
import { describe, expect, it } from 'bun:test'
import { FolderKanban } from 'lucide-react'
import { PROJECT_ICON_IDS } from '@nexgile/shared/projects/icons'
import { PROJECT_ICONS, projectIconComponent } from '../ProjectIcon'

describe('projectIconComponent', () => {
  it('has a glyph for every icon id', () => {
    for (const id of PROJECT_ICON_IDS) {
      expect(PROJECT_ICONS[id]).toBeDefined()
      expect(projectIconComponent(id)).toBe(PROJECT_ICONS[id])
    }
    expect(Object.keys(PROJECT_ICONS).sort()).toEqual([...PROJECT_ICON_IDS].sort())
  })

  it('falls back to the default project icon', () => {
    expect(projectIconComponent(undefined)).toBe(FolderKanban)
    expect(projectIconComponent(null)).toBe(FolderKanban)
    expect(projectIconComponent('')).toBe(FolderKanban)
    expect(projectIconComponent('unicorn')).toBe(FolderKanban)
    expect(projectIconComponent('constructor')).toBe(FolderKanban)
  })
})
