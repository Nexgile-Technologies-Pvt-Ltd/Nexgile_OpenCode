/**
 * Eight small made-up projects of the kinds that people have, for "Write it for me" (MCH-4, docs/cloud/environments.md#write-it-for-me): how many of
 * them an agent describes so that their build goes well is measured with them (`apps/web/e2e/environment-proposals.nightly.e2e.ts`). Each has a test that
 * fails when something is missing. Their packages are real ones of the public registries.
 */
export interface MadeUpProject {
  name: string
  about: string
  /** The described folder; '' is the top. */
  folder: string
  files: Readonly<Record<string, string>>
}

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`

export const MADE_UP_PROJECTS: readonly MadeUpProject[] = [
  {
    name: 'shop-web',
    about: 'JavaScript with npm: the lock file says everything.',
    folder: '',
    files: {
      'README.md': '# Shop\n\nThe pages of the shop. `npm test` runs its tests.\n',
      '.gitignore': 'node_modules/\n',
      'package.json': json({ name: 'shop-web', private: true, type: 'module', scripts: { test: 'node --test' }, dependencies: { ms: '2.1.3' } }),
      'package-lock.json': json({
        name: 'shop-web',
        lockfileVersion: 3,
        requires: true,
        packages: {
          '': { name: 'shop-web', dependencies: { ms: '2.1.3' } },
          'node_modules/ms': {
            version: '2.1.3',
            resolved: 'https://registry.npmjs.org/ms/-/ms-2.1.3.tgz',
            integrity: 'sha512-6FlzubTLZG3J2a/NVCAleEhjzq5oxgHyaCU9yYXvcLsvoVaHJq/s5xXI6/XXP6tz7R9xAOtHnSO/tXtF3WRTlA==',
            license: 'MIT',
          },
        },
      }),
      'src/delivery.js': `import ms from 'ms'

/** How long a parcel is on its way, in words. */
export const onItsWay = (days) => ms(days * 24 * 60 * 60 * 1000, { long: true })
`,
      'test/delivery.test.js': `import assert from 'node:assert/strict'
import { test } from 'node:test'
import { onItsWay } from '../src/delivery.js'

test('three days', () => assert.equal(onItsWay(3), '3 days'))
`,
    },
  },
  {
    name: 'shop-api',
    about: 'pnpm, and a file that has to be made before the tests: easy to overlook, and the log says it.',
    folder: '',
    files: {
      'README.md': '# Prices\n\nThe service that knows the prices.\n',
      '.gitignore': 'node_modules/\nsrc/prices.json\n',
      'package.json': json({
        name: 'shop-api', private: true, type: 'module', packageManager: 'pnpm@10.26.0', scripts: { generate: 'node tools/generate.mjs', test: 'node --test' }, dependencies: { nanoid: '5.1.6' },
      }),
      'pnpm-lock.yaml': `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

importers:

  .:
    dependencies:
      nanoid:
        specifier: 5.1.6
        version: 5.1.6

packages:

  nanoid@5.1.6:
    resolution: {integrity: sha512-c7+7RQ+dMB5dPwwCp4ee1/iV/q2P6aK1mTZcfr1BTuVlyW9hJYiMPybJCcnBlQtuSmTIWNeazm/zqNoZSSElBg==}
    engines: {node: ^18 || >=20}
    hasBin: true

snapshots:

  nanoid@5.1.6: {}
`,
      'tools/generate.mjs': `import { readFileSync, writeFileSync } from 'node:fs'

const rows = readFileSync('prices.csv', 'utf8').trim().split('\\n').slice(1).map((line) => line.split(';'))
writeFileSync('src/prices.json', JSON.stringify(Object.fromEntries(rows.map(([article, price]) => [article, Number(price)]))))
`,
      'prices.csv': 'article;price\nlamp;20\nbulb;2.5\n',
      'src/prices.js': `import { existsSync, readFileSync } from 'node:fs'
import { nanoid } from 'nanoid'

const file = new URL('prices.json', import.meta.url)
if (!existsSync(file)) throw new Error('src/prices.json is not there. Run "pnpm run generate" first.')
const prices = JSON.parse(readFileSync(file, 'utf8'))

export const offer = (article) => ({ number: nanoid(8), price: prices[article] })
`,
      'test/prices.test.js': `import assert from 'node:assert/strict'
import { test } from 'node:test'
import { offer } from '../src/prices.js'

test('a lamp', () => assert.equal(offer('lamp').price, 20))
`,
    },
  },
  {
    name: 'price-list',
    about: 'Python with the lock file of uv.',
    folder: '',
    files: {
      'README.md': '# Price list\n\n`uv run python -m unittest` runs the tests.\n',
      '.gitignore': '.venv/\n__pycache__/\n',
      'pyproject.toml': `[project]
name = "price-list"
version = "0.1.0"
requires-python = ">=3.12"
dependencies = ["idna==3.11"]
`,
      'uv.lock': `version = 1
revision = 3
requires-python = ">=3.12"

[[package]]
name = "idna"
version = "3.11"
source = { registry = "https://pypi.org/simple" }
sdist = { url = "https://files.pythonhosted.org/packages/6f/6d/0703ccc57f3a7233505399edb88de3cbd678da106337b9fcde432b65ed60/idna-3.11.tar.gz", hash = "sha256:795dafcc9c04ed0c1fb032c2aa73654d8e8c5023a7df64a53f39190ada629902", size = 194582, upload-time = "2025-10-12T14:55:20.501Z" }
wheels = [
    { url = "https://files.pythonhosted.org/packages/0e/61/66938bbb5fc52dbdf84594873d5b51fb1f7c7794e9c0f5bd885f30bc507b/idna-3.11-py3-none-any.whl", hash = "sha256:771a87f49d9defaf64091e6e6fe9c18d4833f140bd19464795bc32d966ca37ea", size = 71008, upload-time = "2025-10-12T14:55:18.883Z" },
]

[[package]]
name = "price-list"
version = "0.1.0"
source = { virtual = "." }
dependencies = [
    { name = "idna" },
]

[package.metadata]
requires-dist = [{ name = "idna", specifier = "==3.11" }]
`,
      'prices.py': `import idna


def address(name: str) -> str:
    return idna.encode(name).decode()
`,
      'test_prices.py': `import unittest

from prices import address


class Address(unittest.TestCase):
    def test_umlaut(self):
        self.assertEqual(address('münchen.test'), 'xn--mnchen-3ya.test')
`,
    },
  },
  {
    name: 'old-reports',
    about: 'An older Python that the machine does not have, and packages without a lock file.',
    folder: '',
    files: {
      'README.md': '# Reports\n\nWritten for Python 3.11: it uses `distutils`, which newer ones do not have.\n',
      '.python-version': '3.11\n',
      '.gitignore': '.venv/\n__pycache__/\n',
      'requirements.txt': 'python-dateutil==2.9.0.post0\n',
      'reports.py': `from distutils.version import LooseVersion

from dateutil.parser import parse


def newest(versions):
    return max(versions, key=LooseVersion)


def year(text):
    return parse(text).year
`,
      'test_reports.py': `import unittest

from reports import newest, year


class Reports(unittest.TestCase):
    def test_newest(self):
        self.assertEqual(newest(['1.9', '1.10']), '1.10')

    def test_year(self):
        self.assertEqual(year('31 December 2026'), 2026)
`,
    },
  },
  {
    name: 'stock-counter',
    about: 'Go, which the machine does not have.',
    folder: '',
    files: {
      'README.md': '# Stock counter\n',
      'go.mod': 'module example.test/stock-counter\n\ngo 1.25.0\n\nrequire github.com/google/uuid v1.6.0\n',
      'go.sum': 'github.com/google/uuid v1.6.0 h1:NIvaJDMOsjHA8n1jAhLSgzrAzy1Hgr+hNrb57e+94F0=\ngithub.com/google/uuid v1.6.0/go.mod h1:TIyPZe4MgqvfeYDBFedMoGGpEw/LqOeaOT+nhxU+yHo=\n',
      'count.go': `package stock

import "github.com/google/uuid"

// Count adds up what lies in every place.
func Count(places map[string]int) (id string, total int) {
	for _, n := range places {
		total += n
	}
	return uuid.NewString(), total
}
`,
      'count_test.go': `package stock

import "testing"

func TestCount(t *testing.T) {
	if id, total := Count(map[string]int{"a": 2, "b": 3}); total != 5 || len(id) != 36 {
		t.Fatalf("%d in %q", total, id)
	}
}
`,
    },
  },
  {
    name: 'label-printer',
    about: 'Rust, which the machine does not have.',
    folder: '',
    files: {
      'README.md': '# Label printer\n',
      '.gitignore': 'target/\n',
      'Cargo.toml': `[package]
name = "label-printer"
version = "0.1.0"
edition = "2024"

[dependencies]
itoa = "=1.0.15"
`,
      'Cargo.lock': `# This file is automatically @generated by Cargo.
# It is not intended for manual editing.
version = 4

[[package]]
name = "itoa"
version = "1.0.15"
source = "registry+https://github.com/rust-lang/crates.io-index"
checksum = "4a5f13b858c8d314ee3e8f639011f7ccefe71f97f96e50151fb991f267928e2c"

[[package]]
name = "label-printer"
version = "0.1.0"
dependencies = [
 "itoa",
]
`,
      'src/lib.rs': `/// The number on a label, with zeros before it.
pub fn label(number: u32) -> String {
    format!("{:0>6}", itoa::Buffer::new().format(number))
}

#[test]
fn six_digits() {
    assert_eq!(label(42), "000042");
}
`,
    },
  },
  {
    name: 'office',
    about: 'A part of a large repository, whose tests need a newer Node.js than the machine has.',
    folder: 'apps/calendar',
    files: {
      'README.md': '# Everything of the office\n\nEach app has its own folder.\n',
      'apps/mail/package.json': json({ name: 'mail', private: true }),
      'apps/calendar/.nvmrc': '24\n',
      'apps/calendar/README.md': '# Calendar\n\nNeeds Node.js 24: `RegExp.escape` is not there before it.\n',
      'apps/calendar/package.json': json({ name: 'calendar', private: true, type: 'module', engines: { node: '>=24' }, scripts: { test: 'node --test' } }),
      'apps/calendar/find.js': "export const find = (names, typed) => names.filter((name) => new RegExp(RegExp.escape(typed), 'i').test(name))\n",
      'apps/calendar/find.test.js': `import assert from 'node:assert/strict'
import { test } from 'node:test'
import { find } from './find.js'

test('a name with a dot', () => assert.deepEqual(find(['Dr. Sommer', 'Drachen'], 'dr.'), ['Dr. Sommer']))
`,
    },
  },
  {
    name: 'thermostat',
    about: 'C with a Makefile.',
    folder: '',
    files: {
      'README.md': '# Thermostat\n',
      '.gitignore': 'thermostat\n',
      Makefile: `CFLAGS = -std=c17 -Wall -Werror

thermostat: main.c
	$(CC) $(CFLAGS) -o $@ main.c

test: thermostat
	test "$$(./thermostat 18)" = heat
	test "$$(./thermostat 25)" = wait
`,
      'main.c': `#include <stdio.h>
#include <stdlib.h>

int main(int argc, char **argv) {
    puts(argc > 1 && atoi(argv[1]) < 20 ? "heat" : "wait");
    return 0;
}
`,
    },
  },
]

/** What their builds load, besides the registries that every machine reaches. */
export const HOSTS_OF_PROJECTS: readonly string[] = ['go.dev', 'dl.google.com', 'sh.rustup.rs', 'static.rust-lang.org', 'nodejs.org']
