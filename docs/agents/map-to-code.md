# From a database to typed code

In about ten minutes, tables of a database become entries of a [business map](business-map.md), a person approves them, and TypeScript and Python get their types from them. When the database changes later, your code says so before it runs. The database is [Stockly](local-stack.md#stockly-a-made-up-database), which belongs to a made-up company that keeps tools in four warehouses. Everything runs on your machine, and no model is asked.

You need this repository after `bun install`, Node.js 22 or later, PostgreSQL 16 or later installed, and the command itself, built once:

```sh
bun packages/adk/scripts/build.ts ~/bin
alias nexgile-agents="node ~/bin/nexgile-agents.mjs"
```

On Windows, run every step in WSL.

## 1. Start the database

In the folder of this repository:

```sh
bun run agents:dev --detach
export STOCKLY_URL=postgres://stockly_reader@127.0.0.1:5443/stockly
```

An address of a database is a secret as a rule. So the command takes only the name of the variable, and never the address itself.

## 2. Draft

In a new folder of your own:

```sh
nexgile-agents init warehouse
nexgile-agents map draft warehouse --from-sql STOCKLY_URL
```

The second line lists the tables with their columns and rows. Nothing is written yet. Choose three, and say who is responsible for them and from which day they hold:

```sh
nexgile-agents map draft warehouse --from-sql STOCKLY_URL --choose public.products --choose public.stock_levels --choose public.warehouses --owner role:warehouse-head --from-day 2026-01-01
```

Now there are three objects and two links between them as files below `warehouse/ontology/`.

## 3. Read and correct

Open `warehouse/ontology/objects/stock-level.yaml`. The names and types come from the database, and so does its description. What `reserved` means, the database does not say. Write it:

```yaml
  reserved: { type: integer, description: Promised to an order and still on the shelf }
```

On top of `product.yaml` stands one open point, for the column with a picture. It needs no answer: an agent cannot read pictures, and the column was left out.

```sh
nexgile-agents check warehouse
```

## 4. Approve

Make a key for yourself, then approve. The command shows each entry with its source; type its id to approve it.

```sh
nexgile-agents keygen keys/mia.pem
nexgile-agents map approve warehouse --by person:mia@acme.test --key-file keys/mia.pem
```

## 5. Use the types

```sh
nexgile-agents map types warehouse --typescript src/business-map.ts --python tools/business_map.py
```

Write this into `src/to-order.ts`. Your editor completes the names of the fields and shows your sentence above `reserved`:

```ts
import type { Product, StockLevel } from './business-map'

/** What a buyer has to order: products of which fewer than 400 pieces are free. */
export function toOrder(products: readonly Product[], levels: readonly StockLevel[]): string[] {
  const free = new Map<string, number>()
  for (const { sku, quantity, reserved } of levels) free.set(sku, (free.get(sku) ?? 0) + quantity - reserved)
  return products.filter(({ sku, active }) => active && (free.get(sku) ?? 0) < 400).map(({ sku, name }) => `${sku}  ${name}`)
}
```

```sh
npm install typescript@5
npx tsc --noEmit --strict --target es2022 --module esnext --moduleResolution bundler src/to-order.ts
```

No message: the types fit. Write `reservd` instead, and it says so.

## 6. When the database changes

Somebody renames a column:

```sh
psql "postgres://stockly_owner@127.0.0.1:5443/stockly" -c 'alter table stock_levels rename column reserved to held'
nexgile-agents map draft warehouse --from-sql STOCKLY_URL --choose public.products --choose public.stock_levels --choose public.warehouses
```

Your file is approved, so the command does not write into it. It says what is different:

```
- object/stock-level: fields reserved {"description":"Promised to an order and still on the shelf","type":"integer"} -> nothing, held nothing -> {"type":"integer"}
```

Rename the field in `stock-level.yaml` to `held` and write the types again:

```sh
nexgile-agents map types warehouse --typescript src/business-map.ts --python tools/business_map.py
```

An approval holds for one content, so this entry is a draft again: the command says that `StockLevel` is gone and why, and `tsc` finds every place that uses it. Approve the entry as in step 4 and write the types once more. Now `tsc` names the line that is left to repair:

```
src/to-order.ts(6,31): error TS2339: Property 'reserved' does not exist on type 'StockLevel'.
```

The next start of `bun run agents:dev` sets Stockly back. `bun run agents:dev stop` stops it.

## 7. In your build

Put everything but `keys/mia.pem` into Git, also `warehouse/.nexgile-map.json` and the two written files, and let your build run:

```sh
nexgile-agents check warehouse
nexgile-agents map approvals warehouse --public-key keys/mia.pem.pub
nexgile-agents map types warehouse --typescript src/business-map.ts --python tools/business_map.py
git diff --exit-code
```

It fails when a file has a mistake, when an approval is not signed by Mia, and when somebody forgot to write the types again.

More: [every option of these commands](command-line.md#draft-the-business-map), [what the drafts are made from](business-map.md#drafts-from-a-database), and the same [from a service](drafts-from-openapi.md) and [from written procedures](drafts-from-documents.md).
