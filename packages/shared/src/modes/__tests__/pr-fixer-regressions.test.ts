import { expect, test } from 'bun:test';
import { getModeBySlug } from '../index.ts';

test('PR Fixer keeps verified inspection separate from authorized mutations', () => {
  const prompt = getModeBySlug('pr-fixer')!.customInstructions!;
  for (const requirement of [
    "tool's actual shell", 'Bash on Windows uses bash syntax',
    'never call a session read-only if you fetched',
    'Complete remote preparation now, not just before pushing',
    'Do not infer resolved/unresolved state from an empty REST comments list',
    'working-directory', 'both `-s` and `-t`',
    'No checks reported is not a failing test',
    'Never suppress actual failures', 'outside the repository',
    'inferred, not observed test results',
    "Do not substitute a copied implementation",
    'python -m unittest discover -s app/tests -t app -v',
  ]) expect(prompt).toContain(requirement);
});
