/** What the walks with the machines share: an image that nobody has to fetch, and an environment that is built ahead. */
import { asOwner } from '../support/workspace.ts'
import { expect, type TestOrg } from '../support/fixtures.ts'

/** Packs the runner's own Python, without a shell or anything else, and writes it out. The first line of the file `names` is the program. */
export const PYTHON_ALONE = `{ command -v python3 | xargs realpath; python3 -c 'import sys, sysconfig; print(sysconfig.get_path("stdlib"))'; } > names
ldd "$(head -1 names)" $(find "$(tail -1 names)/lib-dynload" -name '*.so') | grep -oE '/[^ ]+\\.so[^ ]*' | sort -u >> names
tar -chf - --exclude=test --exclude=__pycache__ --exclude=site-packages -T names 2> /dev/null`

/** A script that makes an image of it, so that nothing has to be fetched. Its container serves the folder that it starts in. */
export const imageScript = (image: string): string => `set -e
cd "$(mktemp -d "$HOME/.cache/image.XXXX")"
${PYTHON_ALONE} | docker import -c "ENTRYPOINT [\\"$(head -1 names)\\"]" - ${image}
`

/** An environment for the repository, as soon as its first version is good. */
export const builtAhead = (org: TestOrg, repositoryId: string): Promise<string> => asOwner(org, async (client) => {
  const params = { orgId: org.id }
  const { environment } = await client.call('environments.create', { params, body: { repositoryId } })
  const of = { ...params, environmentId: environment.id }
  // the number of the version that is good, or why the first one is not
  const made = async () => (await client.call('environments.get', { params: of })).environment.used?.number ?? (await client.call('environments.builds.get', { params: { ...of, number: 1 } })).build.failure
  await expect.poll(made, { timeout: 300_000, intervals: [500] }).not.toBeNull()
  expect(await made()).toBe(1)
  return environment.id
})
