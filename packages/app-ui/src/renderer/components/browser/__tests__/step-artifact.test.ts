/**
 * WEB-08: a step's file in the web app. The runner answers `openStepArtifact` with the file's place in the workspace's
 * folder, which the panel opens with WEB-09's `openFile`; the desktop answers nothing, and a place outside the folder
 * is never opened.
 */
import { describe, expect, test } from 'bun:test'
import { savedFiles, stepArtifactFile } from '../step-artifact'

describe('a step\'s file', () => {
  test('the runner\'s answer: the file in the workspace\'s folder', () => {
    expect(stepArtifactFile({ path: 'sessions/s1/browser-steps/recording.gif' }, '/workspace')).toBe('/workspace/sessions/s1/browser-steps/recording.gif')
    expect(stepArtifactFile({ path: 'shot.png' }, '/workspace/')).toBe('/workspace/shot.png')
  })

  test('the desktop answers nothing: nothing more to open', () => {
    expect(stepArtifactFile(undefined, '/workspace')).toBeNull()
    expect(stepArtifactFile(null, '/workspace')).toBeNull()
  })

  test('never a place outside the workspace\'s folder, nor without one', () => {
    for (const path of ['/etc/passwd', '../secrets.txt', 'a/../../b', 'a//b', '']) expect(stepArtifactFile({ path }, '/workspace')).toBeNull()
    expect(stepArtifactFile({ path: 'shot.png' }, undefined)).toBeNull()
    expect(stepArtifactFile({ path: 42 }, '/workspace')).toBeNull()
  })
})

describe('the files a page gave to the person', () => {
  test('its downloads and the pages saved as a PDF, by name; not the pictures and recordings of the steps', () => {
    const step = (id: string, artifact?: { kind: 'download' | 'pdf' | 'screenshot' | 'recording'; path: string }) =>
      ({ id, index: 1, label: id, status: 'note' as const, startedAt: 0, ...(artifact ? { artifact } : {}) })
    expect(savedFiles([
      step('a'),
      step('b', { kind: 'download', path: '/data/downloads/tariffs.csv' }),
      step('c', { kind: 'screenshot', path: '/data/shot.png' }),
      step('d', { kind: 'recording', path: '/data/r.gif' }),
      step('e', { kind: 'pdf', path: 'C:\\downloads\\Coral tariffs.pdf' }),
    ])).toEqual([
      { stepId: 'b', name: 'tariffs.csv', path: '/data/downloads/tariffs.csv', kind: 'download' },
      { stepId: 'e', name: 'Coral tariffs.pdf', path: 'C:\\downloads\\Coral tariffs.pdf', kind: 'pdf' },
    ])
  })
})
