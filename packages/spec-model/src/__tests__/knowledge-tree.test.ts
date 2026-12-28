import { describe, expect, test } from 'bun:test'
import { KNOWLEDGE_TREE_LEVELS, KnowledgeTree, type TreeFolder } from '../knowledge-tree.ts'

/** `a/b/c*2`: folders c in b in a; `*` a page of its own, a number the leaves in it. */
function tree(...paths: string[]): KnowledgeTree {
  const nodes = new Map<string, TreeFolder>()
  for (const path of paths) {
    let parentId: string | null = null
    for (const part of path.split('/')) {
      const [, id, page, leaves] = /^([a-z]+)(\*?)(\d*)$/.exec(part)!
      const node: TreeFolder = nodes.get(id!) ?? { id: id!, parentId, hasPage: false, leaves: 0 }
      nodes.set(id!, { ...node, hasPage: node.hasPage || page === '*', leaves: node.leaves + Number(leaves || 0) })
      parentId = id!
    }
  }
  return new KnowledgeTree(nodes.values())
}

describe('levels', () => {
  const t = tree('a/b/c*3', 'a/d', 'e*')
  test('are counted from the top', () => {
    expect([null, 'a', 'b', 'c', 'e', 'gone'].map((id) => t.level(id))).toEqual([0, 1, 2, 3, 1, 0])
    expect(t.path('c').map((f) => f.id)).toEqual(['a', 'b', 'c'])
    expect(t.below('a').map((f) => f.id)).toEqual(['a', 'b', 'd', 'c'])
    expect(t.below('gone')).toEqual([])
    expect(t.foldersIn(null).map((f) => f.id)).toEqual(['a', 'e'])
    expect(t.all().map((f) => f.id).sort()).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  test('pages in a page take one, files in a folder without text do not', () => {
    expect(['a', 'b', 'c', 'e'].map((id) => t.height(id))).toEqual([4, 3, 2, 1])
    expect(tree('a7').height('a')).toBe(1)
    expect(tree('a*7').height('a')).toBe(2)
    expect(tree('a*').height('a')).toBe(1)
  })
})

describe('where something may go', () => {
  test('not into itself, and not into what is below it', () => {
    const t = tree('a/b/c', 'd')
    expect(['a', 'b', 'c'].map((into) => t.refusesFolder('a', into))).toEqual(['cycle', 'cycle', 'cycle'])
    expect([null, 'd'].map((into) => t.refusesFolder('a', into))).toEqual([null, null])
    expect(t.refusesFolder('c', 'a')).toBeNull()
  })

  test('five levels, and no sixth', () => {
    const t = tree('a/b/c/d/e', 'x*1', 'y1', 'z/w')
    expect(KNOWLEDGE_TREE_LEVELS).toBe(5)
    expect(['c', 'd', 'e'].map((into) => t.refusesFolder('x', into))).toEqual([null, 'too_deep', 'too_deep'])
    expect(['c', 'd', 'e'].map((into) => t.refusesFolder('y', into))).toEqual([null, null, 'too_deep'])
    expect(['c', 'd'].map((into) => t.refusesFolder('z', into))).toEqual([null, 'too_deep'])
    expect([null, 'd', 'e'].map((into) => t.refusesNewFolder(into))).toEqual([null, null, 'too_deep'])
  })

  test('a folder without text takes files on the fifth level, a page there holds nothing', () => {
    expect(tree('a/b/c/d/e').refusesLeaf('e')).toBeNull()
    expect(tree('a/b/c/d/e*').refusesLeaf('e')).toBe('too_deep')
    expect(tree('a/b/c/d*').refusesLeaf('d')).toBeNull()
    expect(tree('a').refusesLeaf(null)).toBeNull()
  })

  test('a page on the fifth level gets none below it', () => {
    const t = tree('a/b/c/d')
    expect([null, 'a', 'b', 'c', 'd'].map((at) => t.refusesFirstBelow(at))).toEqual([null, null, null, null, 'too_deep'])
  })

  test('a ring in the data ends, instead of running for ever', () => {
    const t = new KnowledgeTree([
      { id: 'a', parentId: 'b', hasPage: false, leaves: 0 },
      { id: 'b', parentId: 'a', hasPage: false, leaves: 0 },
      { id: 'c', parentId: 'gone', hasPage: false, leaves: 0 },
    ])
    expect(t.level('a')).toBe(2)
    expect(t.below('a').map((f) => f.id)).toEqual(['a', 'b'])
    expect(t.foldersIn(null).map((f) => f.id)).toEqual(['c'])
  })
})
