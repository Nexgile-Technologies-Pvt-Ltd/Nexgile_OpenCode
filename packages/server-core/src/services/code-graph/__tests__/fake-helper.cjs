/**
 * Stands in for the CodeGraph helper in tests: the same protocol, no engine. What it does comes from `plan.json` in the
 * indexed folder: `{ "code": "memory" }` fails, `{ "files": 1000 }` has so many, `{ "hang": true }` never ends, `{ "slowMs": 200 }` takes its time,
 * `{ "kill": true, "rssMb": 300 }` is killed by the system while it holds 300 MB.
 */
const fs = require('node:fs')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const send = message => fs.writeSync(1, `${JSON.stringify(message)}\n`)
const mode = process.argv[2]

if (mode === 'build') {
  const request = JSON.parse(process.argv[3])
  const planFile = path.join(request.root, 'plan.json')
  const plan = fs.existsSync(planFile) ? JSON.parse(fs.readFileSync(planFile, 'utf8')) : {}
  fs.appendFileSync(path.join(request.root, 'builds.log'), `${JSON.stringify({ force: request.force, commit: request.commit, maxRssMb: request.maxRssMb, env: request.env, endings: request.endings, secret: process.env.ANTHROPIC_API_KEY ?? null, gitHooks: process.env.GIT_CONFIG_VALUE_0 })}\n`)
  send({ type: 'started', mode: 'full' })
  send({ type: 'progress', phase: 'parsing', current: 3, total: 10, ...(plan.rssMb ? { rssMb: plan.rssMb } : {}) })
  if (plan.hang) setInterval(() => {}, 1000)
  else if (plan.kill) process.kill(process.pid, 'SIGKILL')
  else if (plan.abort) process.abort()
  else if (plan.code) {
    send({ type: 'failed', code: plan.code, ...(plan.files ? { files: plan.files } : {}) })
    process.exit(1)
  } else {
    setTimeout(() => {
      const file = `graph-${Date.now()}-${process.pid}.db`
      fs.mkdirSync(request.store, { recursive: true })
      fs.writeFileSync(path.join(request.store, file), 'graph')
      const manifest = { engineId: request.engineId, root: request.root, commit: request.commit ?? null, file, bytes: 5, files: plan.files ?? 10, symbols: 20, links: 30, builtAt: Date.now(), checkedAt: Date.now() }
      fs.writeFileSync(path.join(request.store, 'graph.json'), JSON.stringify(manifest))
      // As the helper does: once the new graph is named, and Windows leaves one that a reader still has open
      for (const old of fs.readdirSync(request.store)) {
        if (!old.startsWith('graph-') || old === file) continue
        try { fs.rmSync(path.join(request.store, old)) } catch { /* by a later build */ }
      }
      send({ type: 'done', mode: 'full', changed: true, manifest, durationMs: 1, peakRssMb: 1 })
    }, plan.slowMs ?? 0)
  }
} else {
  send({ type: 'ready', pid: process.pid })
  // Kept open as the helper does, by SQLite: Windows then refuses to delete the file
  const open = new Map()
  let text = ''
  process.stdin.on('data', chunk => {
    text += chunk
    for (let end = text.indexOf('\n'); end >= 0; end = text.indexOf('\n')) {
      const request = JSON.parse(text.slice(0, end))
      text = text.slice(end + 1)
      if (request.args.query === 'crash') process.exit(3)
      if (request.args.query === 'hang') continue
      if (!open.has(request.database) && fs.existsSync(request.database)) open.set(request.database, new DatabaseSync(request.database, { readOnly: true }))
      send({ type: 'answer', id: request.id, ok: true, text: request.tool === 'files' ? '["src/app.ts"]' : `${process.pid} ${request.tool} ${path.basename(request.view)} ${JSON.stringify(request.args)}` })
    }
  })
  process.stdin.on('end', () => process.exit(0))
}
