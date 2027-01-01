import { describe, expect, test } from 'bun:test'
import { ecosystemOfFile, mayTellPackages } from '../../lock-packages/index.ts'
import { ecosystemOfPurl, isSamePackage, packageKey, purlOf, purlType } from '../index.ts'

describe('the name of a package', () => {
  test('two ways to write it are one package where the system says so, and only there', () => {
    expect([isSamePackage('PyPI', 'Zope.Interface', 'zope_interface'), isSamePackage('crates.io', 'serde_json', 'serde-json'), isSamePackage('NuGet', 'Newtonsoft.Json', 'newtonsoft.json'), isSamePackage('Packagist', 'Monolog/Monolog', 'monolog/monolog')]).toEqual([true, true, true, true])
    expect([isSamePackage('npm', 'JSONStream', 'jsonstream'), isSamePackage('Go', 'github.com/BurntSushi/toml', 'github.com/burntsushi/toml'), isSamePackage('RubyGems', 'RedCloth', 'redcloth'), isSamePackage('npm', 'left-pad', 'left_pad')]).toEqual([false, false, false, false])
  })
  test('whoever looks for one need not care for large letters', () => {
    expect([packageKey('npm', 'JSONStream'), packageKey('PyPI', 'Zope.Interface'), packageKey('crates.io', 'serde_json'), packageKey('Maven', 'org.Acme:Thing')]).toEqual(['jsonstream', 'zope-interface', 'serde-json', 'org.acme:thing'])
  })
  // https://github.com/package-url/purl-spec/blob/main/PURL-TYPES.rst, its own examples
  test('the address of a package, as the other tools write it', () => {
    expect([
      purlOf('npm', 'foobar', '12.3.1'), purlOf('npm', '@angular/animation', '12.3.1'), purlOf('PyPI', 'Django_Allauth', '12.23'), purlOf('Maven', 'org.apache.xmlgraphics:batik-anim', '1.9.1'), purlOf('Go', 'google.golang.org/genproto', '0.0.0-2018'),
      purlOf('crates.io', 'rand', '0.7.2'), purlOf('Packagist', 'Laravel/Laravel', '5.5.0'), purlOf('RubyGems', 'ruby-advisory-db-check', '0.12.4'), purlOf('NuGet', 'EnterpriseLibrary.Common', '6.0.1304'), purlOf('npm', 'left-pad', ''), purlOf('PyPI', 'torch', '2.1.0+cu118'),
    ]).toEqual([
      'pkg:npm/foobar@12.3.1', 'pkg:npm/%40angular/animation@12.3.1', 'pkg:pypi/django-allauth@12.23', 'pkg:maven/org.apache.xmlgraphics/batik-anim@1.9.1', 'pkg:golang/google.golang.org/genproto@v0.0.0-2018',
      'pkg:cargo/rand@0.7.2', 'pkg:composer/laravel/laravel@5.5.0', 'pkg:gem/ruby-advisory-db-check@0.12.4', 'pkg:nuget/EnterpriseLibrary.Common@6.0.1304', 'pkg:npm/left-pad', 'pkg:pypi/torch@2.1.0%2Bcu118',
    ])
    expect(['npm', 'PyPI', 'Maven', 'NuGet', 'Go', 'crates.io', 'Packagist', 'RubyGems'].map((one) => ecosystemOfPurl(purlType(one as 'npm')))).toEqual(['npm', 'PyPI', 'Maven', 'NuGet', 'Go', 'crates.io', 'Packagist', 'RubyGems'])
    expect(ecosystemOfPurl('swift')).toBeNull()
  })
})

test('which files can tell packages, and of which system', () => {
  const files = ['web/package-lock.json', 'bun.lockb', 'src/Directory.Packages.props', 'go.mod', 'README.md', 'node_modules/a/package.json', 'vendor/x/composer.lock', 'api/poetry.lock', 'Gemfile.lock']
  expect(files.filter(mayTellPackages)).toEqual(['web/package-lock.json', 'bun.lockb', 'src/Directory.Packages.props', 'go.mod', 'api/poetry.lock', 'Gemfile.lock'])
  expect(files.filter(mayTellPackages).map(ecosystemOfFile)).toEqual(['npm', 'npm', 'NuGet', 'Go', 'PyPI', 'RubyGems'])
})
