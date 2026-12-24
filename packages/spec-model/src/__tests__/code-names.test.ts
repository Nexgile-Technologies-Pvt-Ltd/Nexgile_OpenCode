import { describe, expect, test } from 'bun:test';
import { codeNamesAsCode, typedCodeNames } from '../code-names.ts';
import { parseFeatureRules, plainRuleText } from '../feature-rules.ts';

describe('codeNamesAsCode', () => {
  test('a name with two signs on each side is code, with the path it stands in', () => {
    expect(codeNamesAsCode('The tenant "__markers__" is never allowed, nor is __init_subclass__.')).toBe('The tenant "`__markers__`" is never allowed, nor is `__init_subclass__`.');
    expect(codeNamesAsCode('- REQ-DEL-002: Global path: __markers__/<userID>/mark.json, or app/__init__.py.')).toBe('- REQ-DEL-002: Global path: `__markers__/`<userID>/mark.json, or `app/__init__.py`.');
    // what a reader of the rule sees is what the code says
    expect(parseFeatureRules(`## Requirements\n\n${codeNamesAsCode('- REQ-ALW-005: A nil filter allows every tenant other than __markers__.')}\n`)[0]!.text).toBe('A nil filter allows every tenant other than __markers__.');
  });

  test('bold words, code, links and addresses stay as they are', () => {
    for (const same of [
      'It is __very important__ and **bold**, a snake_case_name and __half',
      'In code: `__init__` and ``a `__x__` b``, escaped \\_\\_x\\_\\_, in bold **__x__**',
      'See #[[file:acme/shop//app/__init__.py]] and [the start](src/__init__.py) at https://example.test/__init__.py',
      '```py\n__all__ = []\n```\n<img alt="__x__">',
    ])
      expect(codeNamesAsCode(same)).toBe(same);
    expect(codeNamesAsCode('```\n__a__\n```\n__a__')).toBe('```\n__a__\n```\n`__a__`');
    expect(codeNamesAsCode('')).toBe('');
  });
});

test('typedCodeNames: what a person typed reads as they typed it, also when it is read twice', () => {
  const once = plainRuleText(typedCodeNames('every tenant, and always the name __markers__, is denied'));
  expect(once).toBe('every tenant, and always the name __markers__, is denied');
  expect(plainRuleText(typedCodeNames(once))).toBe(once);
  expect(plainRuleText(typedCodeNames('a **bold** word'))).toBe('a bold word');
});
