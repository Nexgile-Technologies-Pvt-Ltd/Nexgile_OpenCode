/** `--made-up` (RDY-4): the same check without an account and without a question, on the free program or on our copy of a service that is only in the cloud. */
import type { CloudKind } from '../../../packages/agent-runtime/src/company-checks/index.ts'
import type { StoreName } from '../../../packages/agent-runtime/src/connectors/company-index/index.ts'
import { isApp, type SystemName } from '../../../packages/agent-runtime/src/connectors/sql/settings.ts'
import { databasePlan, proofWithSetup } from '../../../packages/agent-runtime/src/connectors/sql/proof/index.ts'
import { indexPlan, modelPlan, Proof, type ProofKind, type TextDoor, textPlan } from '../../../packages/agent-runtime/src/proof/index.ts'
import type { Kind } from '../../../packages/agent-runtime/src/proof/__tests__/to-prove/models.ts'
import { CannotSignIn } from '../cannot-sign-in.ts'
import type { ModelKind } from './models.ts'
import type { Prepared } from './prepared.ts'

const ONLY_IN_THE_CLOUD = new Set(['snowflake', 'databricks', 'bigquery', 'redshift', 'dynamodb', 'salesforce', 'sap', 'servicenow', 'dynamics'])
const NOTHING = { place: { id: 'made-up', name: 'made-up' }, says: [] }
/** Of the kinds of a connection, those that the made-up vendors have. */
const MODEL_OF: Readonly<Record<ModelKind, Kind>> = { 'openai-compatible': 'responses', anthropic: 'anthropic', 'azure-openai': 'azure', 'amazon-bedrock': 'bedrock', 'google-vertex': 'vertex' }
/** Our copy takes every question, and nobody waits for 200 of them. */
const MOST_CALLS = 30

export async function prepareMadeUp(kind: ProofKind, system: string, isProgram: boolean): Promise<Prepared> {
  if (isProgram && (kind === 'model' || kind === 'cloud-check' || ONLY_IN_THE_CLOUD.has(system))) throw new CannotSignIn('This one is no program that runs on a machine. "--made-up" checks our copy of it.')
  switch (kind) {
    case 'database': {
      const { doorOfDatabase, openDatabaseToProve } = await import('../../../packages/agent-runtime/src/proof/__tests__/to-prove/databases.ts')
      needsPostgres(['postgresql', 'snowflake', 'databricks', 'bigquery', 'redshift'].includes(system))
      const database = await openDatabaseToProve(system as SystemName)
      const { door, close } = doorOfDatabase(database)
      const { object } = database
      return {
        system, title: door.title, with: database.with, ...NOTHING, makes: !isApp(system), close: async () => { close(); await database.close() },
        begin: (more) => (object === undefined ? proofWithSetup({ door, setup: database.setup, ...more }) : new Proof(databasePlan({ door, place: { name: object, isMade: false } }), more)),
      }
    }
    case 'index': {
      const program = isProgram ? await startIndex(system) : null
      const { openIndexToProve } = await import('../../../packages/agent-runtime/src/proof/__tests__/to-prove/indexes.ts')
      const use = system.startsWith('neptune') ? 'read' : 'write'
      const { door, size, with: how, close } = await openIndexToProve(system as StoreName, use).catch(async (error: Error) => {
        await program?.stop()
        throw new CannotSignIn(error.message)
      })
      return {
        system, title: door.title, with: how, ...NOTHING, makes: use === 'write', close: async () => { await close(); await program?.stop() },
        begin: (more) => { const proof: Proof = new Proof(indexPlan({ door, size, makes: (name) => proof.makes(name), isGone: (name) => proof.isGone(name) }), more); return proof },
      }
    }
    case 'model': {
      const { goodModel, modelToProve } = await import('../../../packages/agent-runtime/src/proof/__tests__/to-prove/models.ts')
      const { startVendors } = await import('../../../packages/agent-runtime/src/testing/vendors.ts')
      const vendors = await startVendors()
      vendors.otherwise = goodModel
      const door = await modelToProve(vendors, MODEL_OF[system as ModelKind], { today: new Date().toISOString().slice(0, 10) })
      return { system, title: door.title, with: 'made_up', ...NOTHING, makes: false, begin: (more) => new Proof(modelPlan({ door, mayCost: true, mostCalls: MOST_CALLS }), more), close: () => vendors.close() }
    }
    case 'cloud-check': {
      const { textsToProve } = await import('../../../packages/agent-runtime/src/proof/__tests__/to-prove/cloud-checks.ts')
      const { startContentVendors } = await import('../../../packages/agent-runtime/src/testing/content-vendors.ts')
      const vendors = startContentVendors()
      const door: TextDoor = textsToProve(vendors, system as CloudKind)
      return { system, title: door.title, with: 'made_up', ...NOTHING, makes: false, begin: (more) => new Proof(textPlan({ door }), more), close: () => vendors.close() }
    }
  }
}

/** The place is read when the list of programs is loaded, so it stands there before. */
async function startIndex(store: string): Promise<{ stop(): Promise<void> }> {
  const { NAMES, startProgram } = await import('../../test-agent-indexes.ts')
  if (!NAMES.includes(store)) throw new CannotSignIn('This one is no program that runs on a machine. "--made-up" checks our copy of it.')
  const { place, stop } = await startProgram(store)
  process.env.NEXGILE_INDEX_PROGRAMS = place
  return { stop }
}

function needsPostgres(is: boolean): void {
  if (is && !process.env.TEST_DATABASE_URL) throw new CannotSignIn('Name a PostgreSQL of this machine in TEST_DATABASE_URL: it is checked itself, and the made-up warehouses keep their rows in it.')
}
