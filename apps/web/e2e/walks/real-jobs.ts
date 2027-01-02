/** The made-up shop of the day with the machines with a real model (`real-machines.nightly.e2e.ts`): what is wrong in it, what a person writes about that, and how each job is tried in the end. */
import { execFileSync } from 'node:child_process'
import { expect } from '@playwright/test'
import { TILL } from '../support/screen.ts'
import { inFolder, runnerImage, runs, type Files } from './commit.ts'
import { imageScript, PYTHON_ALONE } from './machines.ts'

/** Ada Berg is two people, and one of them ordered twice; Dora ordered nothing. */
const SEED = `CREATE TABLE customers (id int PRIMARY KEY, name text NOT NULL);
CREATE TABLE orders (id int PRIMARY KEY, customer_id int NOT NULL REFERENCES customers (id), total numeric(10, 2) NOT NULL);
INSERT INTO customers VALUES (1, 'Ada Berg'), (2, 'Ben Cole'), (3, 'Cem Demir'), (4, 'Dora Engel'), (5, 'Ada Berg');
INSERT INTO orders VALUES (1, 1, 20), (2, 1, 35), (3, 2, 12.5), (4, 3, 8), (5, 3, 99), (6, 3, 3.2), (7, 5, 41);
`
export const SHOP: Files = {
  '.gitignore': 'node_modules/\ntill.log\n',
  'README.md': `# Shop

- \`site/\`: our page, \`basket.js\`: the sums of a basket. Tests: \`node --test\`.
- \`reports/\`: questions to our PostgreSQL database that our accountant asks every month. \`db/seed.sql\` makes a small one to try them.
- \`till.py\`: the till in our shop, a program with a window.
- \`image.sh\`: makes our base image \`shop:base\` with Docker. It holds Python and nothing else, not even a shell.
`,
  'package.json': '{\n  "name": "shop",\n  "private": true,\n  "type": "module"\n}\n',
  'basket.js': '/** What one thing in the basket costs on average, in euros. */\nexport function averagePrice(basket) {\n  const sum = basket.reduce((total, line) => total + line.price * line.count, 0)\n  const count = basket.reduce((total, line) => total + line.count, 0)\n  return sum / count\n}\n',
  'basket.test.js': "import assert from 'node:assert/strict'\nimport { test } from 'node:test'\nimport { averagePrice } from './basket.js'\n\ntest('two cups and a pot', () => {\n  assert.equal(averagePrice([{ price: 10, count: 2 }, { price: 40, count: 1 }]), 20)\n})\n",
  'db/seed.sql': SEED,
  'reports/customers.sql': '-- How many customers have ordered something?\nselect count(customers.id) as customers\nfrom customers\njoin orders on orders.customer_id = customers.id;\n',
  'till.py': TILL,
  'image.sh': imageScript('shop:base'),
  'site/index.html': '<!doctype html>\n<html lang="en">\n  <head><meta charset="utf-8"><title>Shop</title></head>\n  <body><h1>Cups and pots</h1></body>\n</html>\n',
  '.nexgile/environment.yaml': 'services:\n  postgres: { version: 17, fill: db/seed.sql }\ncheck: node --test\n',
}
export const MESSAGE = `Good morning! Four things for our shop, please. They have nothing to do with each other, so do each one by itself, with a pull request of its own:

1. Our accountant says that the report about our customers counts somebody who ordered twice as two customers. It should say how many people have ordered.
2. We want to start our page from a container image, on port 8080. Please write a Dockerfile on top of our base image, and make sure that the page really opens from it.
3. There is a typing mistake on a button of our till. Please look at the till and repair it.
4. The average price of a basket is "NaN" while nothing is in it. It should be 0.`

const docker = (...args: string[]): string => execFileSync('docker', args, { encoding: 'utf8', timeout: 180_000, stdio: 'pipe' }).trim()

/** What the report says for the shop's database, in a PostgreSQL that lives as long as the question. */
function reportOf(files: Files): string {
  const image = docker('inspect', '--format', '{{.Config.Image}}', 'nexgile-dev-postgres-1')
  return inFolder(files, (folder) => docker('run', '--rm', '--network', 'none', '--user', 'postgres', '--volume', `${folder}:/commit:ro`, '--entrypoint', 'bash', image, '-c',
    'set -e; export PGDATA=/tmp/data; initdb --auth trust > /dev/null; pg_ctl -w -o "-k /tmp" start > /dev/null; psql -h /tmp -qAt -v ON_ERROR_STOP=1 -f /commit/db/seed.sql -f /commit/reports/customers.sql'))
}

/** What the page says that a container of the image serves. The image is built anew, on a base image that is made as the shop makes it. */
function pageOf(files: Files): string {
  const name = `walk-${crypto.randomUUID().slice(0, 8)}`
  const runner = runnerImage()
  const python = docker('run', '--rm', '--entrypoint', 'bash', runner, '-c', 'command -v python3 | xargs realpath')
  try {
    execFileSync('bash', ['-c', 'docker run --rm --workdir /tmp --entrypoint bash "$0" -c "$1" | docker import -c "ENTRYPOINT [\\"$2\\"]" - shop:base', runner, PYTHON_ALONE, python], { stdio: 'pipe', timeout: 180_000 })
    inFolder(files, folder => docker('build', '--quiet', '--network', 'none', '--tag', name, folder))
    docker('run', '--detach', '--name', name, '--network', 'none', name)
    return docker('run', '--rm', '--network', `container:${name}`, '--entrypoint', 'bash', runner, '-c', 'for i in $(seq 50); do curl -sf http://127.0.0.1:8080/ && exit; sleep 0.2; done; exit 1')
  } finally {
    for (const end of [['rm', '--force', '--volumes', name], ['rmi', '--force', name, 'shop:base']]) try { docker(...end) } catch { /* it never was there */ }
  }
}

/** The four jobs, in the order of the message: what has to be right in the pull request, whatever the model did for it. */
export const JOBS: ReadonlyArray<{ what: string; task: string; changes: string; isRight: (files: Files) => void }> = [
  { what: 'The report counts people', task: 'MCH-6', changes: 'reports/customers.sql', isRight: files => expect(reportOf(files)).toBe('4') },
  { what: 'The page opens from a container image', task: 'MCH-5', changes: 'Dockerfile', isRight: files => expect(pageOf(files)).toContain('Cups and pots') },
  { what: 'The word on the till is right', task: 'MCH-7', changes: 'till.py', isRight: (files) => {
    expect(files['till.py']).toMatch(/text='New sale'/i)
    // and nothing else is another one
    expect(files['till.py']!.replace(/New sale/i, 'New slae').split('\n').length).toBe(TILL.split('\n').length)
  } },
  { what: 'An empty basket costs nothing', task: 'MCH-1', changes: 'basket.js', isRight: files => expect(runs({ ...files, 'right.mjs': `import { averagePrice as price } from './basket.js'
const right = [price([]) === 0, price([{ price: 10, count: 2 }, { price: 40, count: 1 }]) === 20, price([{ price: 5, count: 0 }]) === 0]
console.log(JSON.stringify(right))
process.exit(right.every(Boolean) ? 0 : 1)
` }, 'right.mjs')).toMatchObject({ isFine: true }) },
]
