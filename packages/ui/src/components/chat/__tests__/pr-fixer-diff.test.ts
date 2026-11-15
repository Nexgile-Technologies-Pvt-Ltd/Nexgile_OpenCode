import { expect, test } from 'bun:test';
import { computeEditWriteDiffStats } from '../turn/tool-display';
import { getUnifiedDiffStats } from '../../code-viewer/UnifiedDiffViewer';

test('unchanged context is excluded from the arithmetic edit count', () => {
  const edit={oldText:'    if operator == "-":\n        return a + b',newText:'    if operator == "-":\n        return a - b'};
  expect(computeEditWriteDiffStats('Edit',{old_string:edit.oldText,new_string:edit.newText})).toEqual({additions:1,deletions:1});
  expect(computeEditWriteDiffStats('Edit',{edits:[edit,{oldText:'same\nold\n',newText:'same\nnew\n'}],old_string:edit.oldText,new_string:edit.newText})).toEqual({additions:2,deletions:2});
  expect(computeEditWriteDiffStats('Edit',{old_string:'same\n',new_string:'same\n'})).toEqual({additions:0,deletions:0});
});

test('unified patch counts changed lines rather than hunk span', () => {
  expect(getUnifiedDiffStats('diff --git a/f b/f\n--- a/f\n+++ b/f\n@@ -1,3 +1,3 @@\n context\n-old\n+new\n tail\n','f')).toEqual({additions:1,deletions:1});
});
