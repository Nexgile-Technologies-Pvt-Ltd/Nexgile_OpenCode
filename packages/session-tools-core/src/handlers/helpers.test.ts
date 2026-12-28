/** LIV-3: `ask_helpers` gives the model what the host answered, and a sentence it can act on when there is nothing to ask. */
import { describe, expect, it } from 'bun:test';
import type { SessionToolContext } from '../context.ts';
import { handleAskHelpers } from './helpers.ts';

const ask = (askHelpers?: SessionToolContext['askHelpers'], tasks: unknown = [{ title: 't', find_out: 'f' }]) => handleAskHelpers({ askHelpers } as SessionToolContext, { tasks });
const text = (r: Awaited<ReturnType<typeof ask>>) => (r.content[0] as { text: string }).text;

describe('ask_helpers', () => {
  it('hands the tasks to the host as they came and gives back its text', async () => {
    let got: unknown;
    const r = await ask(async (tasks) => { got = tasks; return { ok: true, text: 'What your helpers found.' }; });
    expect(got).toEqual([{ title: 't', find_out: 'f' }]);
    expect([r.isError ?? false, text(r)]).toEqual([false, 'What your helpers found.']);
  });

  it('is an error the model can act on: refused, broken, or not there at all', async () => {
    const refused = await ask(async () => ({ ok: false, text: 'This answer has used its 8 helpers.' }));
    expect([refused.isError, text(refused)]).toEqual([true, expect.stringContaining('This answer has used its 8 helpers.')]);
    const broken = await ask(async () => { throw new Error('no memory'); });
    expect([broken.isError, text(broken)]).toEqual([true, expect.stringContaining('ask_helpers failed: no memory. Do the work yourself.')]);
    const none = await ask(undefined);
    expect([none.isError, text(none)]).toEqual([true, expect.stringContaining('There are no helpers for this answer')]);
  });
});
