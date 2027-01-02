/** The template at E2B is made of the same as the image of the own boxes (infra/agent-runtime/box/Dockerfile). */
import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BOX_FILES, type BoxFiles, TEMPLATE_BASE, TEMPLATE_NODE, templateCommands, templateDockerfile, templateSteps } from '../index.ts'

const FOLDER = join(import.meta.dir, '../../../../../infra/agent-runtime/box')
const files = Object.fromEntries(BOX_FILES.map((name) => [name, readFileSync(join(FOLDER, name), 'utf8')])) as BoxFiles
const box = readFileSync(join(FOLDER, 'Dockerfile'), 'utf8')
const commands = templateCommands(files)

describe('the template of the sealed box', () => {
  test('stands on the base of the box, and has the same Node.js', () => {
    expect(box).toContain(`FROM ${TEMPLATE_BASE} AS python`)
    expect(box).toMatch(new RegExp(`^FROM node:${TEMPLATE_NODE.version.split('.')[0]}-trixie-slim@`, 'm'))
    expect(TEMPLATE_NODE.sha256).toMatch(/^[0-9a-f]{64}$/)
  })

  test('installs and takes away what the image of the box does', () => {
    const [install, clean, fonts] = commands.slice(1, 4) as [string, string, string]
    expect(box).toContain(install.replace(' -r /box/packages.txt && rm /box/packages.txt', ' -r packages.txt;'))
    for (const one of clean.split(' && ')) expect(box).toContain(one)
    expect(box).toContain(fonts)
  })

  // the commands run in the machine of the box, which is a Linux
  test.skipIf(process.platform === 'win32')('brings the files of the box in whole, whatever stands in them', () => {
    const folder = mkdtempSync(join(tmpdir(), 'box-files-'))
    try {
      const strange: BoxFiles = { 'packages.txt': `a==1 \\\n    --hash=sha256:${'0'.repeat(64)}\n`, 'inside.py': `print('a "b" $HOME \`id\` \\n ü 漢')\n`.repeat(400), 'outside.py': files['outside.py'] }
      for (const [at, name] of [[0, 'packages.txt'], [5, 'inside.py'], [5, 'outside.py']] as const) {
        const done = spawnSync('/bin/sh', ['-c', templateCommands(strange)[at]!.replaceAll('/box', folder)], { encoding: 'utf8' })
        expect([done.status, readFileSync(join(folder, name), 'utf8') === strange[name]]).toEqual([0, true])
      }
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  test('is done by root, in the same order as a Dockerfile, and a line of it is a line', () => {
    expect(templateSteps(files)).toEqual(commands.map((command) => ({ type: 'RUN', args: [command, 'root'] })))
    expect(commands.filter((command) => command.includes('\n'))).toEqual([])
    expect(templateDockerfile(files).trimEnd().split('\n')).toEqual([`FROM ${TEMPLATE_BASE}`, 'USER root', ...commands.map((command) => `RUN ${command}`)])
  })
})
