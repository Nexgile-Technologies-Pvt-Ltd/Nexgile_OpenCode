/** Every kind of setting that needs a system outside, or something that a person connected, is made, read, changed and deleted by a token (CLI-10), against PostgreSQL. */
import { afterAll, expect, test } from 'bun:test'
import { eachKind } from './each-kind.ts'
import { closeOutside, KEYS, OUTSIDE, outsideDeps } from './outside.ts'
import { change, create, everything, openSettingsWorld, read, remove, w } from './settings-world.ts'

openSettingsWorld({ deps: outsideDeps })
eachKind(OUTSIDE)
afterAll(closeOutside)

test('the tag of a connection stays while the platform only looks whether its credential still works, and is another one after somebody gave another credential (CLI-11)', async () => {
  const who = await everything()
  const git = await create(who, 'git-connections', { provider: 'gitlab', baseUrl: 'https://gitlab.test', label: 'Looked at each day', access: { token: KEYS.gitlab } })
  const wiki = await create(who, 'knowledge-connections', { kind: 'figma', name: 'Looked at each day', credential: { token: KEYS.figma } })
  await w.t.admin`update git_token_credentials set validated_at = validated_at + interval '1 day' where installation_id = ${git.id}`
  await w.t.admin`update knowledge_connections set last_checked_at = last_checked_at + interval '1 day' where id = ${wiki.id}`
  expect([(await read(who, 'git-connections', git.id)).etag, (await read(who, 'knowledge-connections', wiki.id)).etag]).toEqual([git.etag, wiki.etag])
  const other = [await change(who, 'git-connections', git.id, { access: { token: KEYS.next } }), await change(who, 'knowledge-connections', wiki.id, { credential: { token: KEYS.figma } })]
  expect(other.map((o) => o.value)).toEqual([git.value, wiki.value])
  expect(other.map((o) => o.etag)).not.toContain(git.etag)
  expect(other.map((o) => o.etag)).not.toContain(wiki.etag)
  expect([(await remove(who, 'git-connections', git.id)).status, (await remove(who, 'knowledge-connections', wiki.id)).status]).toEqual([204, 204])
})
