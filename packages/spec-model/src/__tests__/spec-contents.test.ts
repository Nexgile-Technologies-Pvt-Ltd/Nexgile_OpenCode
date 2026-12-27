import { describe, expect, test } from 'bun:test';
import { isOrderKey } from '../order-key.ts';
import {
  applyContentsChanges,
  arrangeContents,
  contentsTotals,
  folderPath,
  freeFolderName,
  looseItems,
  planContentsMove,
  planFolderDeletion,
  planNewFolder,
  SPEC_FOLDER_NAME_MAX_CHARS,
  type ContentsFolder,
  type ContentsItem,
  type ContentsMove,
} from '../spec-contents.ts';

const folder = (id: string, parentId: string | null, position: string, name = id): ContentsFolder => ({ id, parentId, position, name });
const spec = (id: string, folderId: string | null = null, position: string | null = null, title = id): ContentsItem => ({ kind: 'spec', id, folderId, position, title });
const doc = (id: string, folderId: string | null = null, position: string | null = null, title = id): ContentsItem => ({ kind: 'document', id, folderId, position, title });

const folders = [folder('pay', null, 'm', 'Payments'), folder('shop', null, 'c', 'Shop'), folder('cards', 'pay', 'm', 'Cards')];
const items = [doc('intro', 'pay', 'c', 'Introduction'), spec('refund', 'pay', 't', 'Refunds'), spec('saved', 'cards', 'i', 'Saved cards'), spec('b', null, null, 'Part 10'), spec('a', null, null, 'Part 2'), doc('goals', null, null, 'Goals')];

const shown = (f: readonly ContentsFolder[], i: readonly ContentsItem[]) => arrangeContents(f, i).map((r) => `${r.number || '-'} ${r.folder?.name ?? r.item!.title}`);
const moved = (move: ContentsMove, f = folders, i = items) => {
  const plan = planContentsMove(f, i, move);
  if (!plan.ok) throw new Error(plan.reason);
  const next = applyContentsChanges(f, i, plan);
  return shown(next.folders, next.items);
};

describe('the index', () => {
  test('numbers folders and what is in them in one order, and lists what is in no folder after them by title', () => {
    expect(shown(folders, items)).toEqual(['1 Shop', '2 Payments', '2.1 Introduction', '2.2 Cards', '2.2.1 Saved cards', '2.3 Refunds', '- Goals', '- Part 2', '- Part 10']);
    expect(arrangeContents(folders, items).map((r) => r.level)).toEqual([1, 1, 2, 2, 3, 2, 1, 1, 1]);
  });

  test('loses nothing to a fault: a missing parent, a missing folder, folders in a circle', () => {
    expect(shown([folder('x', 'gone', 'm'), folder('p', 'q', 'm'), folder('q', 'p', 'm')], [spec('s', 'gone', 'm')])).toEqual(['1 x', '2 p', '2.1 q', '- s']);
    expect(looseItems([], [spec('s', 'gone', 'm')])).toHaveLength(1);
  });

  test('the way from the top to a folder', () => {
    expect(folderPath(folders, 'cards').map((f) => f.id)).toEqual(['pay', 'cards']);
    expect(folderPath(folders, null)).toEqual([]);
    expect(folderPath([folder('p', 'q', 'm'), folder('q', 'p', 'm')], 'p').map((f) => f.id)).toEqual(['q', 'p']);
  });
});

describe('a move', () => {
  test('puts entries last in a folder, before or after one of it, in the order they are given', () => {
    expect(moved({ entries: [{ kind: 'spec', id: 'b' }, { kind: 'spec', id: 'a' }], to: 'cards' }).slice(3, 7)).toEqual(['2.2 Cards', '2.2.1 Saved cards', '2.2.2 Part 10', '2.2.3 Part 2']);
    expect(moved({ entries: [{ kind: 'spec', id: 'a' }], to: 'pay', before: { kind: 'folder', id: 'cards' } }).slice(1, 5)).toEqual(['2 Payments', '2.1 Introduction', '2.2 Part 2', '2.3 Cards']);
    expect(moved({ entries: [{ kind: 'folder', id: 'shop' }], to: null, after: { kind: 'folder', id: 'pay' } })[0]).toBe('1 Payments');
  });

  test('takes a folder with everything in it, and what was chosen beside it stays inside', () => {
    expect(moved({ entries: [{ kind: 'spec', id: 'saved' }, { kind: 'folder', id: 'cards' }], to: 'shop' }).slice(0, 4)).toEqual(['1 Shop', '1.1 Cards', '1.1.1 Saved cards', '2 Payments']);
  });

  test('to the top takes a spec out of its folder', () => {
    const plan = planContentsMove(folders, items, { entries: [{ kind: 'spec', id: 'refund' }, { kind: 'folder', id: 'cards' }, { kind: 'spec', id: 'a' }], to: null });
    expect(plan.ok && [...plan.items]).toEqual([['spec:refund', null]]);
    expect(plan.ok && plan.folders.get('cards')?.parentId).toBeNull();
  });

  test('to where it is changes nothing', () => {
    const plan = planContentsMove(folders, items, { entries: [{ kind: 'folder', id: 'cards' }], to: 'pay', after: { kind: 'document', id: 'intro' } });
    expect(plan.ok && plan.folders.size + plan.items.size).toBe(0);
  });

  test('is refused with its reason', () => {
    const no = (move: ContentsMove, f = folders) => {
      const plan = planContentsMove(f, items, move);
      return plan.ok ? 'ok' : plan.reason;
    };
    expect(no({ entries: [{ kind: 'folder', id: 'pay' }], to: 'cards' })).toBe('cycle');
    expect(no({ entries: [{ kind: 'folder', id: 'pay' }], to: 'pay' })).toBe('cycle');
    expect(no({ entries: [{ kind: 'spec', id: 'gone' }], to: 'pay' })).toBe('not_found');
    expect(no({ entries: [{ kind: 'spec', id: 'a' }], to: 'gone' })).toBe('not_found');
    expect(no({ entries: [{ kind: 'spec', id: 'a' }], to: 'pay', before: { kind: 'spec', id: 'saved' } })).toBe('not_sibling');
    const deep = [folder('1', null, 'm'), folder('2', '1', 'm'), folder('3', '2', 'm'), folder('4', '3', 'm'), folder('x', null, 't'), folder('y', 'x', 'm'), folder('PAY', '1', 't', 'Payments'), folder('pay', null, 'z', 'payments')];
    expect(no({ entries: [{ kind: 'folder', id: 'x' }], to: '4' }, deep)).toBe('too_deep');
    expect(no({ entries: [{ kind: 'folder', id: 'y' }], to: '4' }, deep)).toBe('ok');
    expect(no({ entries: [{ kind: 'folder', id: 'pay' }], to: '1' }, deep)).toBe('name_taken');
  });

  test('gives new positions to all of a folder when there is no room, and they stay in order over many moves', () => {
    let f: ContentsFolder[] = [folder('f', null, 'm')];
    let i: ContentsItem[] = Array.from({ length: 6 }, (_, n) => spec(`s${n}`, 'f', `a${n + 1}`));
    for (let n = 0; n < 400; n++) {
      const plan = planContentsMove(f, i, { entries: [{ kind: 'spec', id: `s${n % 2}` }], to: 'f', after: { kind: 'spec', id: 's2' } });
      if (!plan.ok) throw new Error(plan.reason);
      ({ folders: f, items: i } = applyContentsChanges(f, i, plan));
      expect(i.every((x) => isOrderKey(x.position!))).toBe(true);
      expect(shown(f, i).slice(n === 0 ? 2 : 1, n === 0 ? 4 : 3)).toEqual(n === 0 ? ['1.2 s2', '1.3 s0'] : ['1.1 s2', `1.2 s${n % 2}`]);
    }
  });
});

test('a free name for a folder keeps to the length', () => {
  expect(freeFolderName('Overview', ['overview', 'Overview (2)'])).toBe('Overview (3)');
  const long = 'x'.repeat(SPEC_FOLDER_NAME_MAX_CHARS);
  expect(freeFolderName(long, [long])).toHaveLength(SPEC_FOLDER_NAME_MAX_CHARS);
});

test('the totals of a folder hold those of the folders in it', () => {
  const totals = contentsTotals(folders, [
    { ...spec('refund', 'pay', 't'), approved: true, workItems: { total: 4, done: 1 } },
    { ...spec('saved', 'cards', 'i'), finished: true, workItems: { total: 2, done: 2 } },
    { ...spec('a') },
    doc('intro', 'pay', 'c'),
  ]);
  expect(totals.get('pay')).toEqual({ specs: 2, documents: 1, approved: 2, finished: 1, items: 6, done: 3 });
  expect(totals.get('cards')).toEqual({ specs: 1, documents: 0, approved: 1, finished: 1, items: 2, done: 2 });
  expect(totals.get('shop')?.specs).toBe(0);
  expect(totals.get(null)?.specs).toBe(3);
});

describe('a new folder', () => {
  const added = (at: Omit<ContentsMove, 'entries'>, name = 'New') => {
    const plan = planNewFolder(folders, items, { id: 'new', name }, at);
    if (!plan.ok) return plan.reason;
    const next = applyContentsChanges([...folders, folder('new', 'new', '', name)], items, plan);
    return shown(next.folders, next.items);
  };
  test('goes last, or beside the one that is named', () => {
    expect(added({ to: null })).toContain('3 New');
    expect(added({ to: null, before: { kind: 'folder', id: 'shop' } })).toContain('1 New');
    expect(added({ to: 'pay', after: { kind: 'document', id: 'intro' } })).toContain('2.2 New');
  });
  test('is the first of a project', () => {
    const plan = planNewFolder([], [], { id: 'new', name: 'First' }, { to: null });
    expect(plan.ok && plan.folders.get('new')).toEqual({ parentId: null, position: expect.any(String) as unknown as string });
    expect(plan.ok && isOrderKey(plan.folders.get('new')!.position)).toBe(true);
  });
  test('is refused beside one of its name, and below the last level', () => {
    expect(added({ to: null }, 'SHOP')).toBe('name_taken');
    // it names the folder that is there, not the one that was not made
    expect(planNewFolder(folders, items, { id: 'new', name: 'SHOP' }, { to: null })).toMatchObject({ reason: 'name_taken', ref: { kind: 'folder', id: 'shop' } });
    const deep = ['1', '2', '3', '4', '5'].map((id, i) => folder(id, i === 0 ? null : String(i), 'm'));
    expect(planNewFolder(deep, [], { id: 'new', name: 'New' }, { to: '5' })).toMatchObject({ ok: false, reason: 'too_deep' });
    expect(planNewFolder(deep, [], { id: 'new', name: 'New' }, { to: '4' })).toMatchObject({ ok: true });
  });
});

describe('deleting a folder', () => {
  const without = (id: string, f = folders, i = items) => {
    const plan = planFolderDeletion(f, i, id)!;
    const next = applyContentsChanges(f, i, plan);
    return shown(next.folders.filter((x) => x.id !== id).map((x) => ({ ...x, name: plan.names.get(x.id) ?? x.name })), next.items);
  };
  test('leaves what is in it where the folder was, in its order', () => {
    expect(without('cards')).toEqual(['1 Shop', '2 Payments', '2.1 Introduction', '2.2 Saved cards', '2.3 Refunds', '- Goals', '- Part 2', '- Part 10']);
  });
  test('at the top its folders stay and its specs are in none', () => {
    expect(without('pay')).toEqual(['1 Shop', '2 Cards', '2.1 Saved cards', '- Goals', '- Introduction', '- Part 2', '- Part 10', '- Refunds']);
  });
  test('gives a folder whose name is taken another one, that nothing beside it had', () => {
    const f = [folder('a', null, 'c', 'Cards'), folder('p', null, 'm', 'Payments'), folder('b', 'p', 'c', 'cards'), folder('c', 'p', 'm', 'Cards (2)'), folder('d', 'p', 't', 'Payments')];
    expect(without('p', f, [])).toEqual(['1 Cards', '2 cards (3)', '3 Cards (2)', '4 Payments']);
  });
  test('says nothing of a folder that is not there', () => {
    expect(planFolderDeletion(folders, items, 'gone')).toBeNull();
  });
});
