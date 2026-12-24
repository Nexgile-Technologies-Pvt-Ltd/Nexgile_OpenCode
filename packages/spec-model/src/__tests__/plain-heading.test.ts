import { describe, expect, test } from 'bun:test';
import { plainHeading } from '../plain-heading.ts';

describe('the words of a heading', () => {
  test('a name of the code keeps its underscores and stars', () => {
    expect(plainHeading('Chain 1: `TENANT_USAGE_EXPORT` to `COST_REPORT_MAIL`')).toBe('Chain 1: TENANT_USAGE_EXPORT to COST_REPORT_MAIL');
    expect(plainHeading('The table CUST_ORD_HDR and max_series')).toBe('The table CUST_ORD_HDR and max_series');
    expect(plainHeading('What `__init__` and `**kwargs` do')).toBe('What __init__ and **kwargs do');
    expect(plainHeading('Keys ``a`b`` of `/api/*`')).toBe('Keys a`b of /api/*');
  });

  test('emphasis, links and escapes are not words', () => {
    expect(plainHeading('The **night** _batch_ of *billing*')).toBe('The night batch of billing');
    expect(plainHeading('***All*** ~~old~~ __new__ rules')).toBe('All old new rules');
    expect(plainHeading('_Tenant_ID_ and **`max_age`**')).toBe('Tenant_ID and max_age');
    expect(plainHeading('See [the _limits_](../limits.md) ![logo](a.png)')).toBe('See the limits logo');
    expect(plainHeading('2 \\* 3 and \\_private\\_ `a\\b`')).toBe('2 * 3 and _private_ a\\b');
  });

  test('a mark that is no emphasis, an empty heading and other scripts stay readable', () => {
    expect(plainHeading('a * b _ c')).toBe('a * b _ c');
    expect(plainHeading('  ')).toBe('');
    expect(plainHeading('`')).toBe('`');
    expect(plainHeading('**請求書**の確認')).toBe('請求書の確認');
  });
});
