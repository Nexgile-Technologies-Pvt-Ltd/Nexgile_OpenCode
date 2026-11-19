import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createArtifact, updateArtifact } from '../store'
import { artifactDraftState, discardArtifactDraft, draftConflict, mergeArtifactDraft, readArtifactDraft, saveArtifactDraft } from '../drafts'

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'artifact-drafts-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const DOC = '# Launch plan\n\nGoals paragraph.\n\nTimeline paragraph.\n'

async function makeDoc() {
  const { config } = await createArtifact(root, {
    type: 'doc',
    name: 'Launch plan doc',
    description: 'The plan',
    icon: 'doc',
    content: DOC,
    provenance: { sessionId: 's1', turnId: 't1', place: 'chat', createdBy: 'agent' },
    owner: { kind: 'user' },
  })
  return config.id
}

describe('artifact drafts', () => {
  it('saves, reads back and discards a draft', async () => {
    const id = await makeDoc()
    expect(await readArtifactDraft(root, id)).toBeNull()
    const draft = await saveArtifactDraft(root, id, { base: 1, content: `${DOC}More.\n` }, () => '2026-11-19T10:00:00.000Z')
    expect(await readArtifactDraft(root, id)).toEqual(draft)
    expect(await draftConflict(root, id, draft)).toBeNull()
    await discardArtifactDraft(root, id)
    expect(await readArtifactDraft(root, id)).toBeNull()
  })

  it('refuses a base that is not a version', async () => {
    const id = await makeDoc()
    await expect(saveArtifactDraft(root, id, { base: 2, content: 'x' })).rejects.toThrow('does not exist')
  })

  it('finds the conflict when the agent saved meanwhile, and merges both edits', async () => {
    const id = await makeDoc()
    const draft = await saveArtifactDraft(root, id, { base: 1, content: DOC.replace('Goals paragraph.', 'Goals, as the person wrote them.') })
    await updateArtifact(root, id, { base: 1, content: `${DOC}\n## Risks\n\nAdded by the agent.\n`, author: 'agent' })
    expect(await draftConflict(root, id, draft)).toEqual({ base: 1, current: 2 })
    const merged = await mergeArtifactDraft(root, id, draft)
    expect(merged.conflicts).toBe(0)
    expect(merged.current).toBe(2)
    expect(merged.text).toContain('Goals, as the person wrote them.')
    expect(merged.text).toContain('Added by the agent.')
  })

  it('gives the viewer the draft with its conflict, and drops a draft Save already wrote', async () => {
    const id = await makeDoc()
    await saveArtifactDraft(root, id, { base: 1, content: 'mine' })
    expect((await artifactDraftState(root, id))?.conflict).toBeNull()
    await updateArtifact(root, id, { base: 1, content: 'theirs', author: 'agent' })
    expect((await artifactDraftState(root, id))?.conflict).toEqual({ base: 1, current: 2 })
    await updateArtifact(root, id, { base: 2, content: 'mine', author: 'user' })
    expect(await artifactDraftState(root, id)).toBeNull()
    expect(await readArtifactDraft(root, id)).toBeNull()
  })
})
