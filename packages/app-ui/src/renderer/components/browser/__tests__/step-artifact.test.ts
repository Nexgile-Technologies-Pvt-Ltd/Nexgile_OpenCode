/**
 * WEB-08: a step's file in the web app. The runner answers `openStepArtifact` with the file's place in the workspace's
 * folder, which the panel opens with WEB-09's `openFile`; the desktop answers nothing, and a place outside the folder
 * is never opened.
 */
import { describe, expect, test } from 'bun:test'
import { stepArtifactFile } from '../step-artifact'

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
