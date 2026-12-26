/**
 * `#docs` library documentation lookup (issue #57, KR-62): installed copies first
 * (node_modules, Python virtualenv, NuGet's folder), then npm, PyPI and NuGet (a local fake registry here).
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseDocsSpec, resolveDocsContext } from './docs'

let base: string
let jsProject: string
let pyProject: string
let shop: string
let nugetFolder: string | undefined
let server: Server
let registry: string
const requested: string[] = []

beforeAll(async () => {
  base = mkdtempSync(join(tmpdir(), 'docs-context-'))

  // A JS project with widget-kit installed at the workspace root (found by walking up).
  jsProject = join(base, 'web', 'packages', 'app')
  mkdirSync(jsProject, { recursive: true })
  writeFileSync(join(jsProject, 'package.json'), '{"name":"app"}')
  const kit = join(base, 'web', 'node_modules', 'widget-kit')
  mkdirSync(kit, { recursive: true })
  writeFileSync(join(kit, 'package.json'), JSON.stringify({ name: 'widget-kit', version: '2.3.1', description: 'Widgets for apps', homepage: 'https://widget-kit.dev' }))
  writeFileSync(join(kit, 'README.md'), '# widget-kit\n\nCall `mountWidget(el)` to start.\n')
  const scoped = join(base, 'web', 'node_modules', '@acme', 'ui')
  mkdirSync(scoped, { recursive: true })
  writeFileSync(join(scoped, 'package.json'), JSON.stringify({ name: '@acme/ui', version: '1.0.0' }))
  writeFileSync(join(scoped, 'readme.markdown'), 'Acme UI buttons.\n')

  // A Python project with a virtualenv.
  pyProject = join(base, 'py')
  const site = join(pyProject, '.venv', 'lib', 'python3.12', 'site-packages', 'Spring_Tools-1.4.0.dist-info')
  mkdirSync(site, { recursive: true })
  writeFileSync(join(pyProject, 'pyproject.toml'), '[project]\nname = "py"\n')
  writeFileSync(join(site, 'METADATA'), [
    'Metadata-Version: 2.1',
    'Name: spring-tools',
    'Version: 1.4.0',
    'Summary: Tools for springs',
    'Project-URL: Documentation, https://spring-tools.example/docs',
    '',
    '# spring-tools',
    '',
    'Use `stretch()` to extend a spring.',
  ].join('\n'))

  // A .NET shop with central versions, a test project for the browser beside it, and two packages in NuGet's folder
  shop = join(base, 'shop')
  const write = (path: string, text: string) => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, text) }
  write(join(shop, 'Shop.slnx'), '<Solution />')
  write(join(shop, 'package.json'), '{"name":"shop","devDependencies":{"left-pad":"^1.0.0"}}')
  write(join(shop, 'Directory.Packages.props'), `\uFEFF<Project><PropertyGroup><PollyVersion>8.5.0</PollyVersion></PropertyGroup><ItemGroup>
    <PackageVersion Include="Polly" Version="$(PollyVersion)" /><PackageVersion Include="Shop.Mail" Version="[1.2.0,2.0.0)" /><PackageVersion Include="requests" Version="3.*" />
  </ItemGroup></Project>`)
  write(join(shop, 'src', 'Shop.Api', 'Shop.Api.csproj'), `<Project Sdk="Microsoft.NET.Sdk.Web"><ItemGroup>
    <PackageReference Include="Polly" /><PackageReference Include="Old.Style"><Version>4.1.0</Version><PrivateAssets>all</PrivateAssets></PackageReference>
  </ItemGroup></Project>`)
  write(join(shop, 'src', 'Shop.Old', 'packages.config'), '<packages><package id="Dapper" version="1.50.2" targetFramework="net48" /></packages>')
  nugetFolder = process.env.NUGET_PACKAGES
  process.env.NUGET_PACKAGES = join(base, 'nuget')
  const nuspec = (id: string, about: string) => `<?xml version="1.0"?><package><metadata><id>${id}</id>${about}</metadata></package>`
  write(join(base, 'nuget', 'shop.mail', '1.2.0', 'shop.mail.nuspec'), nuspec('Shop.Mail', '<readme>docs/Readme.md</readme><description>Mails of the &lt;b&gt; shop</description><projectUrl>https://mail.shop.test</projectUrl>'))
  write(join(base, 'nuget', 'shop.mail', '1.2.0', 'docs', 'Readme.md'), 'Call `mailer.Send(order)`.')
  write(join(base, 'nuget', 'shop.mail', '9.0.0', 'shop.mail.nuspec'), nuspec('Shop.Mail', '<description>of another project</description>'))
  write(join(base, 'nuget', 'polly', '7.2.4', 'polly.nuspec'), nuspec('Polly', '<description>of another project</description>'))

  server = createServer((req, res) => {
    requested.push(req.url ?? '')
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    if (req.url === '/npm/left-pad') {
      return json(200, {
        name: 'left-pad', 'dist-tags': { latest: '1.3.0' }, readme: '# left-pad\n\nPads strings on the left.', description: 'String left pad',
        versions: { '1.0.0': { description: 'older' }, '1.1.0': { description: 'old', readme: '# left-pad 1.1' }, '1.3.0': { description: 'String left pad' } },
      })
    }
    if (req.url === '/npm/@acme%2Fwidgets') {
      return json(200, { name: '@acme/widgets', 'dist-tags': { latest: '0.2.0' }, readme: 'Acme widgets readme', versions: { '0.2.0': {} } })
    }
    if (req.url === '/pypi/pypi/requests/json') {
      return json(200, { info: { name: 'requests', version: '2.32.3', summary: 'HTTP for Humans.', description: '# Requests\n\n`requests.get(url)`', project_urls: { Documentation: 'https://requests.readthedocs.io' } } })
    }
    if (req.url === '/pypi/pypi/requests/2.31.0/json') {
      return json(200, { info: { name: 'requests', version: '2.31.0', summary: 'HTTP for Humans.', description: 'Requests 2.31 docs' } })
    }
    if (req.url?.startsWith('/npm/broken')) return json(500, {})
    // Other libraries that only share the name
    if (req.url === '/pypi/pypi/polly/json') return json(200, { info: { name: 'polly', version: '0.6.4', summary: 'hreflang entries', description: 'rel-alternate-hreflang' } })
    const nugetPackage = /^\/nuget\/(polly|dapper|requests)\/(?:index\.json|([\d.]+)\/(readme|[a-z]+\.nuspec))$/.exec(req.url ?? '')
    if (nugetPackage) {
      const [, id, version, file] = nugetPackage
      if (!version) return json(200, { versions: id === 'dapper' ? ['1.50.2', '2.1.35'] : ['3.0.0', '3.4.0', '8.5.0', '8.9.1', '9.0.0-rc.1'] })
      if (file === 'readme' && id !== 'polly') return json(404, {})
      res.end(file === 'readme' ? `# Polly ${version}\n\nRetry and circuit breaker.` : nuspec(id === 'polly' ? 'Polly' : id!, `<description>${id} ${version} for .NET</description>`))
      return
    }
    return json(404, {})
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  registry = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(() => {
  server?.close()
  if (nugetFolder === undefined) delete process.env.NUGET_PACKAGES
  else process.env.NUGET_PACKAGES = nugetFolder
  rmSync(base, { recursive: true, force: true })
})

const opts = () => ({ npmRegistry: `${registry}/npm`, pypiUrl: `${registry}/pypi`, nugetUrl: `${registry}/nuget` })

describe('parseDocsSpec', () => {
  it('reads names, versions, scopes and ecosystem prefixes', () => {
    expect(parseDocsSpec('react')).toEqual({ name: 'react' })
    expect(parseDocsSpec('react@18')).toEqual({ name: 'react', version: '18' })
    expect(parseDocsSpec('@scope/pkg@1.2.0')).toEqual({ name: '@scope/pkg', version: '1.2.0' })
    expect(parseDocsSpec('@scope/pkg')).toEqual({ name: '@scope/pkg' })
    expect(parseDocsSpec('npm:left-pad')).toEqual({ name: 'left-pad', ecosystem: 'npm' })
    expect(parseDocsSpec('pypi:requests==2.31.0')).toEqual({ name: 'requests', version: '2.31.0', ecosystem: 'pypi' })
    expect(parseDocsSpec('py:Django')).toEqual({ name: 'Django', ecosystem: 'pypi' })
    expect(parseDocsSpec('nuget:Polly@8')).toEqual({ name: 'Polly', version: '8', ecosystem: 'nuget' })
    expect(parseDocsSpec('Asp.Versioning.Http')).toEqual({ name: 'Asp.Versioning.Http' })
    expect(() => parseDocsSpec('not a lib')).toThrow('Not a library name')
  })
})

describe('#docs', () => {
  it('uses the installed npm package, found by walking up from the working directory', async () => {
    const item = await resolveDocsContext('widget-kit', jsProject, opts())
    expect(item.label).toBe('widget-kit 2.3.1 docs')
    expect(item.attrs).toEqual({ library: 'widget-kit', version: '2.3.1', source: 'installed' })
    expect(item.body).toContain('Summary: Widgets for apps')
    expect(item.body).toContain('Homepage: https://widget-kit.dev')
    expect(item.body).toContain('Call `mountWidget(el)` to start.')
    const scoped = await resolveDocsContext('@acme/ui', jsProject, opts())
    expect(scoped.body).toContain('Acme UI buttons.')
  })

  it('uses the installed Python package from the virtualenv', async () => {
    const item = await resolveDocsContext('spring_tools', pyProject, opts())
    expect(item.label).toBe('spring-tools 1.4.0 docs')
    expect(item.attrs?.source).toBe('installed')
    expect(item.body).toContain('Summary: Tools for springs')
    expect(item.body).toContain('Homepage: https://spring-tools.example/docs')
    expect(item.body).toContain('Use `stretch()` to extend a spring.')
  })

  it('falls back to the npm registry, honouring a version', async () => {
    const latest = await resolveDocsContext('left-pad', jsProject, opts())
    expect(latest.label).toBe('left-pad 1.3.0 docs (npm)')
    expect(latest.attrs?.source).toBe('npm')
    expect(latest.body).toContain('Pads strings on the left.')
    const old = await resolveDocsContext('left-pad@1.1', undefined, opts())
    expect(old.label).toBe('left-pad 1.1.0 docs (npm)')
    expect(old.body).toContain('# left-pad 1.1')
    const scoped = await resolveDocsContext('@acme/widgets', undefined, opts())
    expect(scoped.body).toContain('Acme widgets readme')
    const noReadme = await resolveDocsContext('left-pad@1.0', undefined, opts())
    expect(noReadme.body).toContain('[README of the latest release, 1.3.0; npm keeps no README for 1.0.0]')
    expect(noReadme.body).toContain('Pads strings on the left.')
    await expect(resolveDocsContext('left-pad@9', undefined, opts())).rejects.toThrow('npm has no version 9')
  })

  it('uses PyPI for pypi: specs, and first in a Python project', async () => {
    const item = await resolveDocsContext('pypi:requests', undefined, opts())
    expect(item.label).toBe('requests 2.32.3 docs (PyPI)')
    expect(item.attrs?.source).toBe('pypi')
    expect(item.body).toContain('`requests.get(url)`')
    expect(item.body).toContain('Homepage: https://requests.readthedocs.io')
    const pinned = await resolveDocsContext('py:requests==2.31.0', undefined, opts())
    expect(pinned.body).toContain('Requests 2.31 docs')

    requested.length = 0
    const inPython = await resolveDocsContext('requests', pyProject, opts())
    expect(inPython.attrs?.source).toBe('pypi')
    expect(requested).toEqual(['/pypi/pypi/requests/json'])
  })

  it('takes the NuGet package that a .NET project names, at its version, and not another library of that name', async () => {
    const polly = await resolveDocsContext('polly', join(shop, 'src', 'Shop.Api'), opts())
    expect(polly.label).toBe('Polly 8.5.0 docs (NuGet)')
    expect(polly.attrs).toEqual({ library: 'Polly', version: '8.5.0', source: 'nuget' })
    expect(polly.body).toContain('Source: https://www.nuget.org/packages/Polly/8.5.0 (NuGet)')
    expect(polly.body).toContain('Retry and circuit breaker.')
    // The copy on this computer comes first, at the version the project names, also through a range
    const mail = await resolveDocsContext('Shop.Mail', shop, opts())
    expect(mail.label).toBe('Shop.Mail 1.2.0 docs')
    expect(mail.body).toContain('Summary: Mails of the <b> shop')
    expect(mail.body).toContain('Homepage: https://mail.shop.test')
    expect(mail.body).toContain('Call `mailer.Send(order)`.')
    // packages.config, and a package without a README: what it says about itself
    const dapper = await resolveDocsContext('Dapper', shop, opts())
    expect(dapper.label).toBe('dapper 1.50.2 docs (NuGet)')
    expect(dapper.body).toContain('dapper 1.50.2 for .NET')
    expect((await resolveDocsContext('requests', shop, opts())).label).toBe('requests 3.4.0 docs (NuGet)')
  })

  it('looks at NuGet first for a name the .NET project does not have, unless package.json or a prefix says otherwise', async () => {
    const other = join(base, 'other')
    mkdirSync(join(other, 'web'), { recursive: true })
    writeFileSync(join(other, 'Other.csproj'), '<Project />')
    expect((await resolveDocsContext('Polly', other, opts())).label).toBe('Polly 8.9.1 docs (NuGet)')
    expect((await resolveDocsContext('Polly@8.5', other, opts())).label).toBe('Polly 8.5.0 docs (NuGet)')
    await expect(resolveDocsContext('nuget:Polly@7.0', undefined, opts())).rejects.toThrow('NuGet has no version 7.0 of Polly')
    expect((await resolveDocsContext('pypi:polly', shop, opts())).label).toBe('polly 0.6.4 docs (PyPI)')
    expect((await resolveDocsContext('left-pad', shop, opts())).attrs?.source).toBe('npm')
    // Without .NET code nothing changes; the label still says whose library it is
    expect((await resolveDocsContext('polly', jsProject, opts())).label).toBe('polly 0.6.4 docs (PyPI)')
    expect((await resolveDocsContext('nuget:Polly', undefined, opts())).label).toBe('Polly 8.9.1 docs (NuGet)')
    // Offline: what is in NuGet's folder
    expect((await resolveDocsContext('Shop.Mail', other, { ...opts(), nugetUrl: 'http://127.0.0.1:1' })).label).toBe('Shop.Mail 9.0.0 docs')
    // Where NuGet cannot be reached (a workspace whose organisation does not allow it), no other library of that name
    const refused = { ...opts(), nugetUrl: 'http://127.0.0.1:1' }
    await expect(resolveDocsContext('Dapper', shop, refused)).rejects.toThrow('No documentation found for Dapper (looked in NuGet packages, NuGet): Could not reach 127.0.0.1:1')
    requested.length = 0
    await expect(resolveDocsContext('polly', other, { ...refused })).resolves.toMatchObject({ label: 'Polly 7.2.4 docs' })
    await expect(resolveDocsContext('requests', other, refused)).rejects.toThrow('Could not reach 127.0.0.1:1')
    expect(requested).toEqual([])
    await expect(resolveDocsContext('no-such-lib', shop, opts())).rejects.toThrow('(looked in node_modules, Python virtualenv, NuGet, NuGet packages, npm, PyPI)')
  })

  it('says where it looked when nothing is found, and why a registry failed', async () => {
    await expect(resolveDocsContext('no-such-lib', jsProject, opts())).rejects.toThrow('No documentation found for no-such-lib (looked in node_modules, Python virtualenv, npm, PyPI)')
    await expect(resolveDocsContext('npm:broken', undefined, opts())).rejects.toThrow('answered 500')
    await expect(resolveDocsContext(undefined, jsProject, opts())).rejects.toThrow('Add a library after #docs')
  })
})
