/**
 * ART-42 (#275), found by the ART-59 eval (#296) and ART-51 (#284): the design rules reach the
 * agent. create_artifact and update_artifact of a `design` end their result with the design check
 * (safe area, text size, contrast, fonts, alt text), the same findings the viewer lists under the
 * canvas, with one fix pass; before this the agent never saw them, and a real model left a design
 * with 8 of them.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getSessionToolRegistry, type SessionToolContext } from '@nexgile/session-tools-core'
import { ArtifactService, type ArtifactWorkspace } from '../service'
import { buildArtifactToolCallbacks, designCheck } from '../tool-callbacks'

const registry = getSessionToolRegistry()
let turnId = 'msg-1'

/** A 1440×900 hero frame whose kicker is 12 px, pale and in the margin. */
const LOUD = JSON.stringify({
  title: 'Header options',
  frames: [{
    id: 'option-a',
    name: 'A — Editorial',
    width: 1440,
    height: 900,
    background: '#F7F1E7',
    elements: [
      { id: 'kicker', type: 'text', x: 10, y: 20, w: 400, h: 30, text: 'MEET THE FALL HARVEST', fontSize: 12, color: '#C9B9A6' },
      { id: 'headline', type: 'text', x: 120, y: 200, w: 900, h: 300, text: 'Roasted on Alberta Street', fontSize: 72, color: '#1E2420' },
    ],
  }],
}, null, 2)

const QUIET = LOUD
  .replace('"x": 10,', '"x": 120,').replace('"y": 20,', '"y": 120,')
  .replace('"fontSize": 12,', '"fontSize": 18,').replace('"color": "#C9B9A6"', '"color": "#5A4632"')

let workspace: ArtifactWorkspace
let service: ArtifactService
let ctx: SessionToolContext

beforeEach(() => {
  turnId = 'msg-1'
  workspace = { id: 'ws-1', rootPath: mkdtempSync(join(tmpdir(), 'artifact-design-')) }
  service = new ArtifactService()
  const artifacts = buildArtifactToolCallbacks({
    workspace,
    facts: () => ({ sessionId: 'chat-1', turnId }),
    workingDirectory: () => undefined,
    isAttended: () => true,
    confirm: async () => true,
    service,
    quickstart: async () => 'guide',
    renderCheck: { enabled: () => false },
  })
  ctx = { artifacts } as unknown as SessionToolContext
})

afterEach(() => {
  rmSync(workspace.rootPath, { recursive: true, force: true })
})

async function call(tool: string, args: Record<string, unknown>) {
  const result = await registry.get(tool)!.handler!(ctx, args as never)
  const text = result.content.map((c) => ('text' in c ? c.text : '')).join('')
  return { isError: !!result.isError, text }
}

describe('the design check reaches the agent (ART-42)', () => {
  it('names each rule broken on create, and asks for one fix pass', async () => {
    const v1 = JSON.parse((await call('create_artifact', { type: 'design', name: 'Header options', description: 'Three headers.', icon: 'design', content: LOUD })).text)
    expect(v1.version).toBe(1)
    expect(v1.check).toStartWith('Design check of version 1: 1 frame, ')
    expect(v1.check).toContain('Safe area: text outside the 45 px margin on "A — Editorial" (1440×900): "MEET THE FALL HARVEST"')
    expect(v1.check).toContain('Text size: under 14 px on "A — Editorial" (1440×900): "MEET THE FALL HARVEST" at 12 px')
    expect(v1.check).toContain('Contrast: under WCAG AA on "A — Editorial" (1440×900): "MEET THE FALL HARVEST"')
    expect(v1.check).toContain('Fix them in your next update of this design, in one pass')
  })

  it('the fix pass in the same turn is checked again, folded into the same version, and what is left is only reported', async () => {
    const v1 = JSON.parse((await call('create_artifact', { type: 'design', name: 'Header options', description: 'Three headers.', icon: 'design', content: LOUD })).text)
    // A whole-content update that still leaves the size too small: reported, no second pass
    const halfFixed = LOUD.replace('"x": 10,', '"x": 120,').replace('"y": 20,', '"y": 120,').replace('"color": "#C9B9A6"', '"color": "#5A4632"')
    const v2 = JSON.parse((await call('update_artifact', { id: v1.id, base: 1, content: halfFixed, changeNote: 'Moved the kicker in' })).text)
    // One message makes one version: the fix pass replaces version 1
    expect(v2.version).toBe(1)
    expect(v2.versionNote).toContain('the person gets version 1 for this message')
    expect(v2.check).toStartWith('Design check of version 1: 1 frame, 1 finding.')
    expect(v2.check).toContain('"MEET THE FALL HARVEST" at 12 px')
    expect(v2.check).toContain('These findings stay on this fix pass')
    // A later turn's frame edit that fixes it: no findings, and a version of its own
    turnId = 'msg-2'
    const v3 = JSON.parse((await call('update_artifact', { id: v1.id, base: 1, content: QUIET, changeNote: 'Larger kicker' })).text)
    expect(v3.version).toBe(2)
    expect(v3.check).toBe('Design check of version 2: 1 frame (1440×900), no findings. Do not check the design further unless the person asks.')
  })

  it('contrast left by the fix pass gets one more pass, and what the last pass leaves is kept for the card', async () => {
    const v1 = JSON.parse((await call('create_artifact', { type: 'design', name: 'Header options', description: 'Three headers.', icon: 'design', content: LOUD })).text)
    expect(v1.check).toContain('Contrast: under WCAG AA')
    // The fix pass fixes the margin and the size, not the pale colour
    const sizeOnly = LOUD.replace('"x": 10,', '"x": 120,').replace('"y": 20,', '"y": 120,').replace('"fontSize": 12,', '"fontSize": 18,')
    const fix = JSON.parse((await call('update_artifact', { id: v1.id, base: 1, content: sizeOnly, changeNote: 'Bigger kicker' })).text)
    expect(fix.version).toBe(1)
    expect(fix.check).toContain('This version was your fix pass, and it still has contrast the person would see.')
    expect(fix.check).toContain('Fix only that finding in one more update of this artifact: it is your last pass')
    // The last pass still leaves it: reported, and kept on the version for the card
    const last = JSON.parse((await call('update_artifact', { id: v1.id, base: 1, content: sizeOnly.replace('"text": "MEET THE FALL HARVEST"', '"text": "MEET THE HARVEST"'), changeNote: 'Shorter kicker' })).text)
    expect(last.version).toBe(1)
    expect(last.check).toContain("These findings stay on this fix pass")
    expect(last.check).toContain("shown on the design's card")
    const saved = await service.getVersion(workspace, v1.id, 1)
    if ('error' in saved) throw new Error('unreadable')
    expect(saved.version.passes).toBe(2)
    expect(saved.version.check?.left?.map((finding) => finding.kind)).toEqual(['contrast'])
    expect(saved.version.check?.ok).toBe(false)
    // A clean version has nothing left
    turnId = 'msg-2'
    await call('update_artifact', { id: v1.id, base: 1, content: QUIET, changeNote: 'Darker kicker' })
    const clean = await service.getVersion(workspace, v1.id, 2)
    if ('error' in clean) throw new Error('unreadable')
    expect(clean.version.check?.left).toBeUndefined()
  })


  it('frame edits by id get the check too', async () => {
    const v1 = JSON.parse((await call('create_artifact', { type: 'design', name: 'Header options', description: 'Three headers.', icon: 'design', content: QUIET })).text)
    expect(v1.check).toContain('no findings')
    turnId = 'msg-2'
    const frame = JSON.parse(QUIET).frames[0]
    frame.elements[0].fontSize = 11
    const v2 = JSON.parse((await call('update_artifact', {
      id: v1.id, base: 1, changeNote: 'Smaller kicker',
      edits: [{ old: 'frames.option-a', new: JSON.stringify(frame) }],
    })).text)
    expect(v2.version).toBe(2)
    expect(v2.check).toContain('"MEET THE FALL HARVEST" at 11 px')
  })

  it('is nothing for other types or content that does not compile', () => {
    expect(designCheck('slides', 1, LOUD)).toBeNull()
    expect(designCheck('design', 1, 'not json')).toBeNull()
  })
})
