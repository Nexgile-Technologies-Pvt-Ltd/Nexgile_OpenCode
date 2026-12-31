/** A made-up shop of any size, for the tests of its wiki: each part has code that calls the next one. */
export const PARTS = ['orders', 'payments', 'stock', 'mail', 'users', 'prices', 'search', 'reports'] as const

const title = (name: string) => name.replace(/^\w/, (letter) => letter.toUpperCase())

export function partFile(part: string, n: number, how = 'keeps'): string {
  const name = `${part}${n}`
  return [
    `/** ${title(part)} ${n}: what the shop ${how} about ${part}. */`,
    `import { log } from '../log.ts'`,
    '',
    `export interface ${title(name)} {`,
    '  id: string',
    `  amount${n}: number`,
    '}',
    '',
    `export function open${title(name)}(id: string): ${title(name)} {`,
    `  log('${name} opened')`,
    `  return { id, amount${n}: ${n * 7} }`,
    '}',
    '',
    `export function close${title(name)}(one: ${title(name)}): boolean {`,
    `  log('${name} closed')`,
    `  return one.amount${n} > ${n}`,
    '}',
    '',
  ].join('\n')
}

export function madeUpRepository(files = 300): Record<string, string> {
  const out: Record<string, string> = {
    'README.md': '# Northwind Shop\n\nA made-up shop that sells tea. It takes orders, asks for the money and sends mails.\n\n## Start\n\nRun `npm install` and then `npm start`. The tests run with `npm test`.\n',
    'package.json': '{\n  "name": "northwind-shop",\n  "scripts": {\n    "start": "node src/server.ts",\n    "test": "node --test"\n  }\n}\n',
    'src/server.ts': "/** The server: every request comes in here. */\nimport { routes } from './routes.ts'\n\nexport function start(port = 3000) {\n  return routes.map((route) => route.path + port)\n}\n",
    'src/routes.ts': `/** All addresses of the shop. */\nexport const routes = [\n${PARTS.map((part) => `  { path: '/${part}', part: '${part}' },`).join('\n')}\n]\n`,
    'src/log.ts': 'export const log = (line: string) => console.log(line)\n',
    'db/schema.sql': 'create table orders (\n  id text primary key,\n  amount integer not null\n);\n\ncreate table payments (\n  id text primary key,\n  order_id text references orders (id)\n);\n',
  }
  for (let n = 1; Object.keys(out).length < files; n++) for (const part of PARTS) if (Object.keys(out).length < files) out[`src/${part}/${part}${n}.ts`] = partFile(part, n)
  return out
}
