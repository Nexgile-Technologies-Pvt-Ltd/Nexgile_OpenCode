/**
 * Browse… on the card of a page's file field. On the desktop the main process shows the system's dialog. In the web app
 * the workspace's machine answered `browse` with "there is no file dialog", which the card did not show: the button did
 * nothing (#1116). The person's own chooser opens there, and the page gets the copy in the workspace.
 */
import { describe, expect, test } from 'bun:test'
import type { BrowserPageCardAnswer, OpenFileDialogOptions } from '@nexgile/shared/protocol'
import { browseForPage } from '../page-file-browse'

const card = { id: 'card-1', multiple: false, accept: ['.pdf', 'image/*'] }

function setup(picked: string[] = []) {
  const asked: Array<OpenFileDialogOptions | undefined> = []
  const answers: BrowserPageCardAnswer[] = []
  return {
    asked,
    answers,
    pickFiles: async (options?: OpenFileDialogOptions) => { asked.push(options); return picked },
    onAnswer: async (answer: BrowserPageCardAnswer) => { answers.push(answer); return { ok: true } },
  }
}

describe('browseForPage', () => {
  test('on the person\'s own computer the main process shows the system\'s dialog, in the chat\'s folder', async () => {
    const { asked, answers, pickFiles, onAnswer } = setup()
    await browseForPage(card, { ownComputer: true, projectFolder: '/work/st2', pickFiles, onAnswer })
    await browseForPage(card, { ownComputer: true, pickFiles, onAnswer })
    expect(asked).toEqual([])
    expect(answers).toEqual([
      { type: 'file', id: 'card-1', action: 'browse', defaultPath: '/work/st2' },
      { type: 'file', id: 'card-1', action: 'browse' },
    ])
  })

  test('in the web app the person\'s own chooser opens with what the field takes, and the page gets the copies', async () => {
    const { asked, answers, pickFiles, onAnswer } = setup(['/data/workspace/.nexgile/uploads/u1/shift.pdf'])
    expect(await browseForPage(card, { ownComputer: false, projectFolder: '/work/st2', pickFiles, onAnswer })).toEqual({ ok: true })
    expect(asked).toEqual([{ multiple: false, accept: ['.pdf', 'image/*'] }])
    expect(answers).toEqual([{ type: 'file', id: 'card-1', action: 'files', paths: ['/data/workspace/.nexgile/uploads/u1/shift.pdf'] }])
  })

  test('closing the chooser leaves the page\'s question open: an answer without files would cancel it', async () => {
    const { answers, pickFiles, onAnswer } = setup([])
    await browseForPage({ ...card, multiple: true }, { ownComputer: false, pickFiles, onAnswer })
    expect(answers).toEqual([])
  })
})
