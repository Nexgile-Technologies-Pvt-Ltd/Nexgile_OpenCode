import { afterEach, describe, expect, it } from 'bun:test'
import { toast } from '@/lib/host-toast'
import { isSaid, showToast } from '../page'

const shown = () => toast.getToasts().map(entry => ('title' in entry ? entry.title : undefined))
const nextTask = () => new Promise(resolve => setTimeout(resolve, 5))

afterEach(() => {
  // sonner tells the page of a dismissal in the next frame; this process may have no page
  const frame = globalThis.requestAnimationFrame
  globalThis.requestAnimationFrame = () => 0
  for (const { id } of toast.getToasts()) toast.dismiss(id)
  globalThis.requestAnimationFrame = frame
})

describe('a notice the screen may say itself', () => {
  it('is left out when the screen showed the same words, so one refusal is one message', async () => {
    showToast({ id: 'refused', kind: 'error', message: 'Only the owner can change this.', unlessSaid: true })
    toast.error('Only the owner can change this.')
    await nextTask()
    expect(shown()).toEqual(['Only the owner can change this.'])
  })

  it("is left out when the screen's own words are around it, or it stands under a title", async () => {
    const refused = 'You can only view this workspace, so that change was not made.'
    showToast({ id: 'refused', kind: 'error', message: refused, unlessSaid: true })
    toast.error(`Couldn't remove the file: ${refused}`)
    await nextTask()
    expect(shown()).toEqual([`Couldn't remove the file: ${refused}`])
    expect(isSaid(refused, [{ id: 1, title: 'Not saved', description: refused }], 'refused')).toBe(true)
    expect(isSaid(refused, [{ id: 1, title: 'Not saved' }], 'refused')).toBe(false)
    // Its own notice of the press before does not count: the next refusal shows it again
    expect(isSaid(refused, [{ id: 'refused', title: refused }], 'refused')).toBe(false)
  })

  it('is shown when the screen said nothing, or something else', async () => {
    showToast({ id: 'refused', kind: 'error', message: 'Only the owner can change this.', unlessSaid: true })
    await nextTask()
    expect(shown()).toEqual(['Only the owner can change this.'])
    toast.error('Saved nothing.')
    showToast({ id: 'other', kind: 'error', message: 'You can only view this workspace.', unlessSaid: true })
    await nextTask()
    expect(shown()).toContain('You can only view this workspace.')
  })

  it('any other notice is shown at once', () => {
    showToast({ message: 'Copied.' })
    expect(shown()).toEqual(['Copied.'])
  })
})
