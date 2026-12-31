# Measurements for the reasons of the rules

How often the comparison of SOU-5 ([docs/specs/rule-evidence.md](../../../../docs/specs/rule-evidence.md#why-the-rules-are-as-they-are)) finds the
right ticket for a rule, and how often it gives a rule a ticket that nobody wrote for it. The candidates, the prompt and what counts of an
answer are those of the product; only the queue and the database are left out.

## The answer sheet

`sheet.json` holds 102 rules of the made-up plant shop (`infra/dev/fixtures/depth-shop.history.json` with its 40 tickets in
`docs/test-scenarios/depth/shop/tickets.json`), written by hand from its code before a model saw them:

- 43 rules have a ticket that asked for them. The first ticket named is the right one; others are as good.
- 59 have none. For many of these a ticket is about the same feature and asks for something else: that is no reason of the rule.

Each rule names the file it stands in and words of its lines, so that the history says which commit wrote them.

## Run it

```sh
cd apps/platform-api
bun bench/rule-reasons/run.ts --dry                       # the candidates only: no model, costs nothing
BENCH_API_KEY=... bun bench/rule-reasons/run.ts --model <model> --prices <in>,<out> --address <url> [--known lines|files|words] [--show]
```

`--known` says what the comparison knows besides the words: `lines` (the commits that wrote the lines of each rule), `files` (the merged work only), or
`words` (no code at all, as in a project without a repository). Only a key of your own counts, never one of a customer: the tickets are sent to the vendor.

`__tests__/sheet.test.ts` keeps the part without a model: the right ticket has to be among the candidates, since a model can only choose from these.

The targets are the right ticket for 90 % of the rules that have one, and under 3 % of the others with a ticket of 80 or more.

## Measured
