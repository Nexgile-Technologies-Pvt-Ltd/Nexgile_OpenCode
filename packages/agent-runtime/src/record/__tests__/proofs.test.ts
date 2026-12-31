/** What proves the rules of the ready sets for laws (SAF-8) is really written into the record, under these names. */
import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { PROOFS } from '@nexgile/agent-spec/content-rules'
import { EVENT_FORMS } from '../index.ts'

const ROOT = join(import.meta.dir, '../../../../..')
/** The events of an area have no list of their own: here is who writes them. */
const WRITTEN_IN = {
  'stop.set': 'packages/agent-runtime/src/stops/switches.ts', 'release.activated': 'packages/agent-runtime/src/releases/releases.ts', 'case.forgotten': 'packages/agent-runtime/src/record/deletion.ts',
  'request.received': 'packages/agent-runtime/src/person-requests/desk.ts', 'request.answered': 'packages/agent-runtime/src/person-requests/desk.ts',
  'role.given': 'apps/agent-runtime/src/routes/people.ts', 'role.taken': 'apps/agent-runtime/src/routes/people.ts',
  'setting.changed': 'packages/agent-runtime/src/area-settings/desk.ts', 'settings_file.changed': 'apps/agent-runtime/src/area-proofs.ts',
  'key.created': 'apps/agent-runtime/src/routes/access-keys.ts', 'key.revoked': 'apps/agent-runtime/src/routes/access-keys.ts', 'encryption_key.changed': 'apps/agent-runtime/src/keys-part.ts',
  'connection.secret_stored': 'packages/agent-runtime/src/secrets/kept.ts', 'connection.old_secret_ended': 'packages/agent-runtime/src/secrets/kept.ts', 'connection.secret_removed': 'packages/agent-runtime/src/secrets/kept.ts',
  'model_connection.key_stored': 'packages/agent-runtime/src/secrets/model-keys.ts', 'model_connection.key_removed': 'packages/agent-runtime/src/secrets/model-keys.ts',
  'channel.secret_stored': 'apps/agent-runtime/src/saved-channels.ts', 'channel.secret_removed': 'apps/agent-runtime/src/saved-channels.ts',
  'event_address.secret_made': 'packages/agent-runtime/src/event-addresses/desk.ts', 'event_address.old_secret_ended': 'packages/agent-runtime/src/event-addresses/desk.ts',
  'memory.service_key_stored': 'packages/agent-runtime/src/agent-memory/service/keys.ts', 'memory.service_key_removed': 'packages/agent-runtime/src/agent-memory/service/keys.ts',
  'webhook.secret_renewed': 'packages/agent-runtime/src/programs/desk.ts', 'alert.secret_stored': 'apps/agent-runtime/src/saved-alerts.ts', 'alert.secrets_removed': 'apps/agent-runtime/src/area-settings/alerts.ts',
  'request.received': 'packages/agent-runtime/src/person-requests/desk.ts', 'request.answered': 'packages/agent-runtime/src/person-requests/desk.ts',
}

test('every event that proves a rule of a set for a law is one that a run or an area really writes', async () => {
  const ofAreas: string[] = Object.values(PROOFS).flat().filter((type) => !Object.hasOwn(EVENT_FORMS, type))
  expect(ofAreas.toSorted()).toEqual(Object.keys(WRITTEN_IN).toSorted())
  for (const [type, file] of Object.entries(WRITTEN_IN)) expect([type, (await Bun.file(join(ROOT, file)).text()).includes(`'${type}'`)]).toEqual([type, true])
})
