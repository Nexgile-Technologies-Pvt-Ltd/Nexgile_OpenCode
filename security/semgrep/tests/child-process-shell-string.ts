import { exec, execFile, execSync, spawn } from 'node:child_process'
import * as cp from 'child_process'

declare const request: { query: Record<string, string> }
const branch = request.query.branch

// ruleid: child-process-shell-string
exec(`git log ${branch}`)

// ruleid: child-process-shell-string
execSync('git log ' + branch)

// ruleid: child-process-shell-string
cp.exec(`git checkout ${branch}`, () => {})

// ruleid: child-process-shell-string
spawn(`git log ${branch}`, { shell: true })

// ruleid: child-process-shell-string
spawn('git', ['log', branch], { shell: true })

// ruleid: child-process-shell-string
execFile('sh', ['-c', `git log ${branch}`])

// ruleid: child-process-shell-string
cp.spawn('/bin/bash', ['-c', 'git log ' + branch])

// ok: child-process-shell-string
exec('git --version')

// ok: child-process-shell-string
execFile('git', ['log', branch])

// ok: child-process-shell-string
spawn('git', ['log', '--', branch], { cwd: '/tmp' })

// ok: child-process-shell-string
spawn('sh', ['-c', 'git --version'])

// ok: child-process-shell-string
const match = /x/.exec(branch)
