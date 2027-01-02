import { expect, test } from 'bun:test';
import en from '../../i18n/locales/en.json';
import { leftOutInEnglish, withLeftOutIn } from '../left-out-words.ts';

test('the sentence of a workspace is said in the language of the reader, once for each number of sentences', () => {
  const say = (count: number): string => `문장 ${count}개를 뺐습니다.`;
  expect(withLeftOutIn(`매출은 4원입니다.\n\n_${leftOutInEnglish(1)}_`, say)).toBe('매출은 4원입니다.\n\n_문장 1개를 뺐습니다._');
  expect(withLeftOutIn(`_${leftOutInEnglish(12)}_\n\n_${leftOutInEnglish(1)}_`, say)).toBe('_문장 12개를 뺐습니다._\n\n_문장 1개를 뺐습니다._');
});
test('what somebody else wrote stays', () => {
  for (const text of ['', 'Two words were left out here: see below.', `"${leftOutInEnglish(1)}" means that`, `_${leftOutInEnglish(1)} Or not._`]) expect(withLeftOutIn(text, () => 'X')).toBe(text);
});
test('English reads as it is written', () => {
  const words = en as Record<string, string>;
  expect([leftOutInEnglish(1), leftOutInEnglish(3)]).toEqual([words['dataAnswer.leftOut_one']!, words['dataAnswer.leftOut_other']!.replace('{{count}}', '3')]);
});
