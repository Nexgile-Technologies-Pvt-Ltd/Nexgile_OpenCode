import { expect, test } from 'bun:test'
import { allowedSites, filesOfMirror, webSettingsProblem } from '../index.ts'
import { plainNames } from '../sites.ts'

const sites = ['customs.example.test', '*.post.example.test']

test.each([
  [{ sites }, null],
  [{ sites, search: 'brave', country: 'DE', language: 'de', never: ['old.post.example.test'], hide: ['name'], browser: true, forms: ['customs.example.test'] }, null],
  [{ sites: ['*'], search: 'openai', model: 'made-up' }, null],
  [{}, /"sites"/],
  [{ sites: [] }, /Name at least one site/],
  [{ sites: ['https://customs.example.test/hours'] }, /Write only the name of the site: "customs\.example\.test"/],
  [{ sites: ['10.0.0.1'] }, /no number of a machine/],
  [{ sites: ['localhost'] }, /A site is a name/],
  [{ sites: ['*'] }, /"search": Without a search, name the sites/],
  [{ sites: ['*', 'customs.example.test'], search: 'brave' }, /"\*" is every site/],
  [{ sites: ['*'], search: 'brave', browser: true }, /"browser": A browser opens only sites with a name/],
  [{ sites, search: 'anthropic' }, /"model": Here a model searches/],
  [{ sites, search: 'brave', model: 'x' }, /"model": Only the search of a provider/],
  [{ sites, url: 'https://search.example.com' }, /"url": This is the address of the search/],
  [{ sites, search: 'brave', url: 'http://search.example.com' }, /"url": This address is not encrypted/],
  [{ sites, search: 'other' }, /"search"/],
  [{ sites, never: ['elsewhere.example.test'] }, /"never\.0": This site is not allowed anyway/],
  [{ sites, inside: ['elsewhere.example.test'] }, /"inside\.0": Name this site in "sites" too/],
  [{ sites, browser: true, forms: ['elsewhere.example.test'] }, /"forms\.0"/],
  [{ sites, forms: ['customs.example.test'] }, /"forms": Only a browser/],
  [{ sites, country: 'de' }, /"country": Write the two letters/],
  [{ sites, sign_in: 'bearer' }, /sign_in/],
  // for an agent with a workbench
  [{ sites, programs: true, packages: { npm: { address: 'https://registry.npmjs.org' } } }, null],
  [{ sites: [], packages: { npm: { address: 'https://npm.example.test/all/', only: ['left-pad', '@acme/tools'], hosts: ['files.example.test'], login: { name: 'robot' } } } }, null],
  [{ sites: [], programs: true, packages: { npm: { address: 'https://registry.npmjs.org' } } }, /Name at least one site/],
  [{ sites: ['*'], search: 'brave', programs: true }, /"programs": Commands reach only sites with a name/],
  [{ sites, programs: false }, /Write "programs: true", or leave it out/],
  [{ sites, packages: {} }, /Name at least one of "npm", "pypi", "maven"/],
  [{ sites, packages: { cargo: { address: 'https://crates.example.test' } } }, /cargo/],
  [{ sites, packages: { npm: { address: 'http://registry.npmjs.org' } } }, /"packages\.npm\.address": Write the whole address with "https:\/\/"/],
  [{ sites, packages: { npm: { address: 'https://robot:word@npm.example.test' } } }, /A name and a password stand in "login" and in the vault/],
  [{ sites, packages: { npm: { address: 'https://npm.example.test/?token=word' } } }, /"packages\.npm\.address"/],
  [{ sites, packages: { npm: { address: 'https://npm.example.test', only: ['left pad; rm -rf /'] } } }, /"packages\.npm\.only\.0"/],
  [{ sites, packages: { npm: { address: 'https://npm.example.test', only: [] } } }, /"packages\.npm\.only"/],
  [{ sites, packages: { npm: { address: 'https://npm.example.test', hosts: ['*.example.test'] } } }, /"packages\.npm\.hosts\.0": Name each host/],
  [{ sites, packages: { npm: { address: 'https://npm.example.test', hosts: ['10.0.0.1'] } } }, /no number of a machine/],
])('%j', (settings, problem) => {
  const said = webSettingsProblem(settings)
  if (problem === null) expect(said).toBeNull()
  else expect(said).toMatch(problem)
})

test('what area and package allow together', () => {
  expect(allowedSites({ sites, never: [] }, ['*.example.test']).sites).toEqual(sites)
  expect(allowedSites({ sites: ['*'], never: ['a.example.test'] }, null)).toMatchObject({ sites: null, never: ['a.example.test'] })
  const some = allowedSites({ sites: ['*'], never: ['a.example.test'] }, ['*.example.test'])
  expect([some.sites, some.has('b.example.test'), some.has('a.example.test'), some.has('example.test'), some.has('b.example.com')]).toEqual([['*.example.test'], true, false, false, false])
  expect(allowedSites({ sites }, []).sites).toEqual([])
  expect(plainNames(['*.a.test', 'a.test', 'b.a.test', 'ba.test'])).toEqual(['a.test', 'ba.test'])
})

test('a mirror sends for its files only where the settings or the usual place say', () => {
  expect(filesOfMirror({ address: 'https://pypi.org/simple' })).toEqual(['files.pythonhosted.org'])
  expect(filesOfMirror({ address: 'https://registry.npmjs.org' })).toEqual([])
  expect(filesOfMirror({ address: 'https://pypi.org.example.test/simple' })).toEqual([])
  expect(filesOfMirror({ address: 'https://pypi.org/simple', hosts: ['files.example.test'] })).toEqual(['files.example.test'])
})
