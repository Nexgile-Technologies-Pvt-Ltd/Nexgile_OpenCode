import { describe, expect, test } from 'bun:test';
import { depthPageParts } from '../depth-page.ts';

const PAGE = `# Requirements Document

## Introduction

Vouchers are given out in the shop. [open: who may give one out, #1]

## Requirements

### Requirement 1: Pay with a voucher

**User Story:** As a customer, I want to pay with a voucher, so that I use my gift.

#### Acceptance Criteria

1. WHEN a voucher is entered THE SYSTEM SHALL take its value off the total.
2. IF the voucher is used up THEN THE SYSTEM SHALL say so.

A note below the list.

### Requirement 2: See what is left

**User Story:** As a customer, I want to see what is left.

## Open questions

- Does a voucher end?
1. May two be used at once?

## Later

Nothing yet.
`;

describe('a page as the check of depth goes through it', () => {
  test('requirements, the questions that it lists, and the rest', () => {
    const parts = depthPageParts(PAGE, 'requirements');
    expect(parts.requirements.map((r) => [r.anchor, r.title, r.criteria.length])).toEqual([['1', 'Pay with a voucher', 2], ['2', 'See what is left', 0]]);
    expect(parts.questions).toEqual(['who may give one out, #1', 'Does a voucher end?', 'May two be used at once?']);
    expect(parts.rest).toContain('Vouchers are given out in the shop.');
    expect(parts.rest).toContain('Nothing yet.');
    for (const gone of ['take its value off', 'As a customer', 'A note below', 'Does a voucher end']) expect(parts.rest).not.toContain(gone);
  });

  test('a rule of one line on a feature page is read with the rest', () => {
    const feature = '# Vouchers\n\n## Behaviour and rules\n\n- BR-1: A voucher has a value between 5 and 500 euros.\n- BR-2: A voucher is good for three years.\n';
    const parts = depthPageParts(feature, 'feature');
    expect(parts.requirements).toEqual([]);
    expect(parts.rest).toContain('BR-2: A voucher is good for three years.');
  });

  test('what a page leaves out is read in each language, and stays in the rest', () => {
    const page = (title: string) => `## Requirements\n\n### REQ-V-001: Pay\n\n#### Acceptance Criteria\n\n1. THE shop SHALL take it.\n\n## ${title}\n\n_What a reader might expect._\n\n- Giving one out.\n* Sending it by post.\n\n## Open questions\n\n- Does it end?\n`;
    for (const title of ['Not part of this', 'Gehört nicht dazu', "Ce qui n'en fait pas partie"]) {
      const parts = depthPageParts(page(title), 'feature');
      expect(parts.leavesOut).toEqual(['Giving one out.', 'Sending it by post.']);
      expect(parts.questions).toEqual(['Does it end?']);
      expect(parts.rest).toContain('Giving one out.');
    }
    const many = depthPageParts(page('Not part of this').replace('- Giving one out.', Array.from({ length: 40 }, (_, i) => `- Thing ${i}`).join('\n')), 'feature');
    expect(many.leavesOut).toHaveLength(12);
  });

  test('a page without requirements, and an empty one', () => {
    expect(depthPageParts('', 'requirements')).toEqual({ requirements: [], rest: '', questions: [], leavesOut: [] });
    expect(depthPageParts('# Design\n\nText.', 'design').requirements).toEqual([]);
  });
});
