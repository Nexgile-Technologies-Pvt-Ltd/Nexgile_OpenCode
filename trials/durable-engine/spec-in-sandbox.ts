/** Corner case: can `packages/agent-spec` be used inside Temporal's sandbox? Bundles it from the main checkout and checks a package's action in a workflow. */
import { bundleWorkflowCode, NativeConnection, Worker } from '@temporalio/worker'
import { mkdirSync, writeFileSync } from 'node:fs'
import { temporalDriver } from './temporal-driver'
const repo = process.env.REPO ?? '/home/user/Nexgile_OpenCode'
mkdirSync('dist/spec', { recursive: true })
writeFileSync('dist/spec/workflow.ts', `import { ActionSchema, readPart, compareDecimals } from '@nexgile/agent-spec/schema'
export async function spec(value: unknown) { const r = readPart(ActionSchema, value); return { ok: r.ok, problems: r.ok ? 0 : r.problems.map((p: any) => p.message).slice(0, 2), larger: compareDecimals('5000.10', '5000.09') } }`)
const { code } = await bundleWorkflowCode({ workflowsPath: `${process.cwd()}/dist/spec/workflow.ts`, webpackConfigHook: (c) => ({ ...c, resolve: { ...c.resolve, alias: { ...(c.resolve?.alias as object), '@nexgile/agent-spec/schema': `${repo}/packages/agent-spec/src/schema/index.ts`, zod: `${repo}/node_modules/zod` } } }) })
const connection = await NativeConnection.connect({ address: '127.0.0.1:7233' })
const worker = await Worker.create({ connection, taskQueue: 'spec', workflowBundle: { code } })
const driver = await temporalDriver('spec')
const id = `spec-${Date.now()}`
await worker.runUntil(async () => { await driver.start(id, 'spec', { id: 'x' }); console.log(JSON.stringify({ corner: 'agent-spec-in-the-sandbox', bundleKB: Math.round(code.length / 1024), answer: await driver.result(id, 10_000) })) })
process.exit(0)
