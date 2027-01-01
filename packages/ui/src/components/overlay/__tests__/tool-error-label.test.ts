import { expect, test } from 'bun:test';
import { toolErrorLabel } from '../tool-error-label';
import { setupI18n } from '@nexgile/shared/i18n';

setupI18n();

test('error labels describe the operation independently of the Markdown viewer', () => {
  for (const name of ['WebSearch', 'web_search', 'Web Search']) expect(toolErrorLabel(name)).toBe('Search Failed');
  for (const name of ['WebFetch', 'web_fetch', 'Web Fetch']) expect(toolErrorLabel(name)).toBe('Fetch Failed');
  expect(toolErrorLabel('Write')).toBe('Write Failed');
  expect(toolErrorLabel('Read')).toBe('Read Failed');
  expect(toolErrorLabel('MultiEdit')).toBe('Edit Failed');
  expect(toolErrorLabel()).toBe('Tool Failed');
});

test('custom activity titles do not override canonical tool identity', () => {
  expect(toolErrorLabel('WebFetch', 'Fetch missing QA page')).toBe('Fetch Failed');
  expect(toolErrorLabel('WebSearch', 'Investigate parsing')).toBe('Search Failed');
  expect(toolErrorLabel('unknown_tool', 'Write')).toBe('Tool Failed');
  expect(toolErrorLabel(undefined, 'Write')).toBe('Write Failed');
});
