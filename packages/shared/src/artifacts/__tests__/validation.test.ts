import { describe, expect, it } from 'bun:test';
import { validateArtifactName } from '../validation';

describe('the name of an artifact', () => {
  it('says what is wrong with a name of too many words, and quotes it', () => {
    expect(validateArtifactName('Launch plan')).toBeNull();
    expect(validateArtifactName('The plan for our launch')?.message).toBe('name must be 2 to 4 words; "The plan for our launch" is 5 words.');
  });

  it('does not repeat a whole page of text that somebody pasted as the name', () => {
    for (const pasted of ['x'.repeat(10_000), 'late trains '.repeat(900), '遅延'.repeat(5_000)]) {
      expect(validateArtifactName(pasted)?.message).toBe('name must be at most 80 characters, 2 to 4 words.');
    }
  });
});
