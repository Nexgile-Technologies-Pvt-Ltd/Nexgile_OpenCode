/** The folder a new workspace gets from its name (Add workspace, Create new). */
import { describe, expect, test } from 'bun:test'
import { slugify } from '@/lib/slugify'
import { folderFor } from '../AddWorkspaceStep_CreateNew'

const taken = (...slugs: string[]) => async (slug: string) => ({ exists: slugs.includes(slug), path: `/workspaces/${slug}` })

describe('slugify', () => {
  test('keeps letters that have an accent as plain ones', () => {
    expect(slugify('My Project')).toBe('my-project')
    expect(slugify('Prüfung Öl & Straße')).toBe('prufung-ol-strasse')
    expect(slugify('__Año  nuevo__')).toBe('ano-nuevo')
  })

  test('makes a folder name every system can take, or none', () => {
    expect(slugify(`${'a'.repeat(49)} ${'b'.repeat(300)}`)).toBe('a'.repeat(49))
    expect(slugify('望店 🎁')).toBe('')
  })
})

describe('folderFor', () => {
  test('is the name, and says when there is one already', async () => {
    expect(await folderFor('Preis Prüfung', taken())).toEqual({ slug: 'preis-prufung', path: '/workspaces/preis-prufung', exists: false })
    expect((await folderFor('Preis Prüfung', taken('preis-prufung'))).exists).toBe(true)
  })

  test('is a free one for a name without Latin letters', async () => {
    expect(await folderFor('望店 🎁', taken())).toEqual({ slug: 'workspace', path: '/workspaces/workspace', exists: false })
    expect(await folderFor('Магазин', taken('workspace', 'workspace-2'))).toEqual({ slug: 'workspace-3', path: '/workspaces/workspace-3', exists: false })
  })
})
