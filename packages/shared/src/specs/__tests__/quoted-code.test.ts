/** The code blocks of an answer beside a link to their file, and how many of their lines the file has. Every file here is made up. */
import { describe, expect, test } from 'bun:test';
import { compareQuoted, quotedCode, QUOTED_CODE_LIMITS } from '../quoted-code.ts';

const LINK = '[code:acme/shop/api/schema.graphql:40]';
const FILE = [
  'type Mutation {',
  '  # orders',
  '  createOrder(payload: CreateOrderInput!): Order',
  '  cancelOrder(payload: CancelOrderInput!): Boolean',
  '  payOrder(payload: PayOrderInput!): Payment',
  '  sendOrder(',
  '    payload: SendOrderInput!,',
  '    carrier: Carrier',
  '  ): Parcel',
  '  returnOrder(payload: ReturnOrderInput!): Boolean',
  '}',
].join('\n');

describe('which code blocks are compared, and with which file', () => {
  const block = ['```graphql', 'type Mutation {', '}', '```'];

  test('the link in the paragraph above the block, else in the one right below it', () => {
    const at = (answer: string[]) => quotedCode(answer.join('\n')).map((q) => q.sources.map((s) => `${s.repository}/${s.path}`));
    expect(at([`The mutations are in ${LINK}:`, '', ...block])).toEqual([['acme/shop/api/schema.graphql']]);
    expect(at([...block, '', `That is ${LINK}.`])).toEqual([['acme/shop/api/schema.graphql']]);
    expect(at(['An older one is in [code:acme/shop/old.graphql:1].', '', `The mutations are in ${LINK}:`, ...block, '', 'See [code:acme/shop/other.ts:3].'])).toEqual([['acme/shop/api/schema.graphql']]);
    expect(at([`Two files have it: [code:acme/shop/a.ts:1] and [code:acme/shop/b.ts:1].`, ...block])).toEqual([['acme/shop/a.ts', 'acme/shop/b.ts']]);
  });

  test('a block without a link beside it, a diagram, a change and an output are not compared', () => {
    expect(quotedCode(['Here it is.', '', ...block, '', 'And more.', '', `See ${LINK}.`].join('\n'))).toEqual([]);
    for (const language of ['mermaid', 'diff', 'text', 'console']) expect(quotedCode([`In ${LINK}:`, `\`\`\`${language}`, 'a', '```'].join('\n'))).toEqual([]);
    expect(quotedCode(`In [doc:01a2273d-97a2-7000-9e62-0000000000d1]:\n\n\`\`\`ts\nconst a = 1\n\`\`\``)).toEqual([]);
  });

  test('a block in a list, one with longer fences, one that never ends, and the most blocks of an answer', () => {
    expect(quotedCode(['1. In ' + LINK + ':', '   ```graphql', '   type Mutation {', '   ```'].join('\n'))[0]?.lines).toEqual(['   type Mutation {']);
    expect(quotedCode([LINK, '````md-x', '```', 'inside', '```', '````'].join('\n'))[0]?.lines).toEqual(['```', 'inside', '```']);
    expect(quotedCode([LINK, '```ts', 'const a = 1', 'const b = 2'].join('\n'))[0]?.lines).toEqual(['const a = 1', 'const b = 2']);
    expect(quotedCode(Array.from({ length: 40 }, () => [LINK, '```ts', 'const a = 1', '```', ''].join('\n')).join('\n'))).toHaveLength(QUOTED_CODE_LIMITS.blocks);
  });
});

describe('a block against its file', () => {
  const lines = (text: string) => text.split('\n');

  test('the file’s own lines, indented anew, joined into one, shortened and with a remark, are all there', () => {
    expect(compareQuoted(lines(FILE), FILE)).toEqual({ lines: 9, missing: 0, examples: [] });
    expect(
      compareQuoted(
        ['type Mutation {', 'createOrder(payload: CreateOrderInput!): Order  # makes one', '// the interesting one:', 'sendOrder( payload: SendOrderInput!, carrier: Carrier ): Parcel', '…', 'returnOrder(...): Boolean', '}'],
        FILE,
      ),
    ).toEqual({ lines: 4, missing: 0, examples: [] });
    expect(compareQuoted(['40: type Mutation {', '42:   createOrder(payload: CreateOrderInput!): Order', '43 |   cancelOrder(payload: CancelOrderInput!): Boolean'], FILE)).toEqual({ lines: 3, missing: 0, examples: [] });
  });

  test('a name that the file does not have is told of, with the line as the answer has it', () => {
    expect(compareQuoted(lines(FILE.replace('PayOrderInput', 'OrderPaymentInput').replace('): Parcel', '): Shipment')), FILE)).toEqual({ lines: 9, missing: 2, examples: ['payOrder(payload: OrderPaymentInput!): Payment', '): Shipment'] });
  });

  test('a block that is mostly not the file’s is a proposal or a sketch: nothing is said', () => {
    expect(compareQuoted(['type Mutation {', '  refundOrder(id: ID!): Refund', '  splitOrder(id: ID!): [Order]', '  createOrder(payload: CreateOrderInput!): Order', '}'], FILE)).toBeNull();
    expect(compareQuoted(['createOrder(payload: CreateOrderInput!): Order', 'payOrder(payload: PayOrderInput!): Payment', 'somethingElse(): Boolean'], FILE)).toBeNull();
    expect(compareQuoted(['{', '}'], FILE)).toBeNull();
    expect(compareQuoted([], FILE)).toBeNull();
  });

  test('only the first lines are kept, and a very long one is cut', () => {
    const file = Array.from({ length: 40 }, (_, i) => `value${i} = ${i}`).join('\n');
    const block = [...lines(file), ...Array.from({ length: 9 }, (_, i) => `wrong${i} = ${'x'.repeat(300)}`)];
    const found = compareQuoted(block, file)!;
    expect(found.missing).toBe(9);
    expect(found.examples).toHaveLength(QUOTED_CODE_LIMITS.examples);
    expect(found.examples[0]).toHaveLength(QUOTED_CODE_LIMITS.exampleChars);
  });
});
