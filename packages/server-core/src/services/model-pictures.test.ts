import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lookAt3dModel } from './model-pictures'

const TETRAHEDRON = 'v 0 0 0\nv 40 0 0\nv 0 30 0\nv 0 0 20\nf 1 3 2\nf 1 2 4\nf 1 4 3\nf 2 3 4\n'
let root = ''
let chat = ''
let elsewhere = ''
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'model-pictures-host-')))
  chat = join(root, 'code')
  elsewhere = join(root, 'elsewhere')
  const upload = join(root, 'workspace', '.nexgile', 'uploads', '0193b000-0000-7000-8000-0000000000aa')
  for (const folder of [chat, join(chat, 'secrets'), join(chat, 'hidden'), elsewhere, upload]) mkdirSync(folder, { recursive: true })
  for (const file of [join(chat, 'part.obj'), join(chat, 'secrets', 'part.obj'), join(chat, 'hidden', 'part.obj'), join(elsewhere, 'part.obj'), join(upload, 'part.obj')]) writeFileSync(file, TETRAHEDRON)
  writeFileSync(join(chat, '.nexgileignore'), 'hidden/\n')
  symlinkSync(join(elsewhere, 'part.obj'), join(chat, 'link.obj'))
  symlinkSync(join(chat, 'hidden', 'part.obj'), join(chat, 'other-name.obj'))
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

const look = (path: string, more: Partial<Parameters<typeof lookAt3dModel>[1]> = {}) => lookAt3dModel({ path, sides: ['front'] }, { folders: [chat], workspaceRootPath: join(root, 'workspace'), ...more })

describe('look_at_3d_model on a host', () => {
  it('shows a model of the chat’s folder, by its path from there or whole, and one that was uploaded', async () => {
    for (const path of ['part.obj', join(chat, 'part.obj'), join(root, 'workspace', '.nexgile', 'uploads', '0193b000-0000-7000-8000-0000000000aa', 'part.obj')]) {
      const answer = await look(path)
      expect(answer).toMatchObject({ ok: true, text: expect.stringContaining('4 triangles, 40 × 20 × 30') })
      expect(answer.ok && answer.images).toHaveLength(1)
    }
  })

  it('refuses what lies elsewhere, what may hold secrets and what the ignore files name, also through a link', async () => {
    for (const path of [join(elsewhere, 'part.obj'), '../elsewhere/part.obj', 'link.obj', 'secrets/part.obj', 'hidden/part.obj', 'other-name.obj']) {
      const answer = await look(path)
      expect(answer.ok ? `${path} was shown` : answer.error).toContain('You may not read this file')
    }
    expect((await look(join(elsewhere, 'part.obj'), { folders: [chat, elsewhere] })).ok).toBe(true)
  })

  it('gives a model that sees no pictures the numbers, and says so', async () => {
    expect(await look('part.obj', { seesImages: false })).toEqual({ ok: true, text: expect.stringMatching(/^part\.obj: 4 triangles, .*\nYour model cannot see pictures/) })
  })
})
