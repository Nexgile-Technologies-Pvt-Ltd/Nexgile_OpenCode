import { describe, expect, test } from 'bun:test';
import { cellAfterStep, NOT_YET, PLACE_DAY, PLACE_STATES, samePlaceCell, usedIn, type PlaceCell } from '../places.ts';

const cell = (state: PlaceCell['state'], since: string | null = null): PlaceCell => ({ state, since });

describe('the states of a feature in a place', () => {
  test('which system counts there', () => {
    expect(PLACE_STATES.map((s) => [s, usedIn(s)])).toEqual([['not_yet', 'old'], ['pilot', 'both'], ['live', 'new'], ['off', 'old'], ['not_planned', 'old']]);
  });
  test('a day is needed for what began or ended, and only there', () => {
    expect(PLACE_STATES.filter((s) => PLACE_DAY[s] === 'needed')).toEqual(['live', 'off']);
    expect(PLACE_STATES.filter((s) => PLACE_DAY[s] === 'none')).toEqual(['not_yet', 'not_planned']);
  });
  test('two are the same with the same state and the same day', () => {
    expect(samePlaceCell(cell('live', '2027-05-02'), cell('live', '2027-05-02'))).toBe(true);
    expect(samePlaceCell(cell('live', '2027-05-02'), cell('live', '2027-05-03'))).toBe(false);
    expect(samePlaceCell(NOT_YET, cell('not_planned'))).toBe(false);
  });
});

describe('what a step that is over says', () => {
  const day = '2027-05-02';
  test('all in the new system: live since that day', () => {
    expect(cellAfterStep(['new'], day, NOT_YET)).toEqual(cell('live', day));
    expect(cellAfterStep(['new', 'new'], day, cell('pilot', '2027-04-01'))).toEqual(cell('live', day));
    expect(cellAfterStep(['new'], day, cell('off', '2027-04-01'))).toEqual(cell('live', day));
    // a person may have said that it will not come: the step says that it came
    expect(cellAfterStep(['new'], day, cell('not_planned'))).toEqual(cell('live', day));
  });
  test('it is live already: nothing new, and its day stays', () => {
    expect(cellAfterStep(['new'], day, cell('live', '2027-01-01'))).toBeNull();
  });
  test('for some groups, or only a part of what it stands for: a pilot, never a step back from live', () => {
    expect(cellAfterStep(['both'], day, NOT_YET)).toEqual(cell('pilot', day));
    expect(cellAfterStep(['new', 'old'], day, NOT_YET)).toEqual(cell('pilot', day));
    expect(cellAfterStep(['both'], day, cell('live', '2027-01-01'))).toBeNull();
    expect(cellAfterStep(['both'], day, cell('pilot', '2027-01-01'))).toBeNull();
  });
  test('back in the old system, or in neither: off, when it was there', () => {
    expect(cellAfterStep(['old'], day, cell('live', '2027-01-01'))).toEqual(cell('off', day));
    expect(cellAfterStep(['off'], day, cell('pilot'))).toEqual(cell('off', day));
    expect(cellAfterStep(['old', 'off'], day, NOT_YET)).toBeNull();
    expect(cellAfterStep(['old'], day, cell('not_planned'))).toBeNull();
    expect(cellAfterStep(['old'], day, cell('off', '2027-01-01'))).toBeNull();
  });
  test('a feature that stands for nothing old: the step says nothing about it', () => {
    expect(cellAfterStep([], day, NOT_YET)).toBeNull();
  });
});
