import { describe, expect, test } from 'bun:test';
import { enteredTokenPrices } from '../model-prices.ts';

const LIST = { input: 4, output: 20, cacheRead: 0.4, cacheWrite: 5 };

describe('the prices of a contract', () => {
  test('nothing entered: the list holds', () => {
    expect(enteredTokenPrices(undefined, LIST)).toBeUndefined();
    expect(enteredTokenPrices({}, LIST)).toBeUndefined();
  });

  test('a fifth less for input is a fifth less for the cache too', () => {
    expect(enteredTokenPrices({ inputPrice: 3.2, outputPrice: 16 }, LIST)).toEqual({ input: 3.2, output: 16, cacheRead: 0.32, cacheWrite: 4 });
  });

  test('what is left out stays as in the list', () => {
    expect(enteredTokenPrices({ outputPrice: 15 }, LIST)).toEqual({ ...LIST, output: 15 });
    expect(enteredTokenPrices({ cachedInputPrice: 0 }, LIST)).toEqual({ ...LIST, cacheRead: 0 });
  });

  test('a model that costs nothing', () => {
    expect(enteredTokenPrices({ inputPrice: 0, outputPrice: 0 }, LIST)).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  });

  test('without a list, or with one that has input for nothing, the cache costs what input costs', () => {
    expect(enteredTokenPrices({ inputPrice: 1, outputPrice: 2 })).toEqual({ input: 1, output: 2, cacheRead: 1, cacheWrite: 1 });
    expect(enteredTokenPrices({ inputPrice: 1 }, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })).toEqual({ input: 1, output: 0, cacheRead: 1, cacheWrite: 1 });
    expect(enteredTokenPrices({ outputPrice: 2 })).toEqual({ input: 0, output: 2, cacheRead: 0, cacheWrite: 0 });
  });
});
