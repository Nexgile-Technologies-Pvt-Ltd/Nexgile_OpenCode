import { describe, it, expect } from 'bun:test';
import { handleOfficeExcel, handleOfficeGetContext, handleOfficeListDocuments, handleOfficePowerPoint } from './office.ts';
import type { OfficeActionRequest, OfficeToolCallbacks, SessionToolContext } from '../context.ts';
import { getSessionToolDefs, getSessionSafeBlockedToolNames, OFFICE_TOOLS } from '../tool-defs.ts';

function ctxWith(office?: Partial<OfficeToolCallbacks>): { ctx: SessionToolContext; calls: OfficeActionRequest[] } {
  const calls: OfficeActionRequest[] = [];
  const ctx = {
    office: office && {
      listDocuments: async () => [],
      getContext: async () => ({ documents: [] }),
      runAction: async (req: OfficeActionRequest) => { calls.push(req); return { documentId: 'doc-1', result: { ok: true } }; },
      ...office,
    },
  } as unknown as SessionToolContext;
  return { ctx, calls };
}

const text = (r: { content: Array<{ type: string; text?: string }> }) => r.content.map(c => c.text ?? '').join('');

describe('office tools', () => {
  it('explain how to set up the add-ins when the bridge is off', async () => {
    const { ctx } = ctxWith(undefined);
    const result = await handleOfficeListDocuments(ctx);
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Settings → Office add-ins');
  });

  it('list documents, with a hint when none is connected', async () => {
    const { ctx } = ctxWith({});
    expect(text(await handleOfficeListDocuments(ctx))).toContain('No document is connected');
    const { ctx: withDocs } = ctxWith({ listDocuments: async () => [{ id: 'a1b2c3d4', host: 'excel', name: 'Budget.xlsx', connected: true, lastSeenAt: 1 }] });
    const parsed = JSON.parse(text(await handleOfficeListDocuments(withDocs)));
    expect(parsed.total).toBe(1);
    expect(parsed.documents[0].name).toBe('Budget.xlsx');
  });

  it('pass the trimmed documentId to getContext', async () => {
    let seen: string | undefined = 'unset';
    const { ctx } = ctxWith({ getContext: async (id?: string) => { seen = id; return { documents: [] }; } });
    await handleOfficeGetContext(ctx, { documentId: '  doc-9 ' });
    expect(seen).toBe('doc-9');
    await handleOfficeGetContext(ctx, { documentId: '   ' });
    expect(seen).toBeUndefined();
  });

  it('reject unknown actions and missing fields before a round trip', async () => {
    const { ctx, calls } = ctxWith({});
    expect(text(await handleOfficeExcel(ctx, { action: 'add_slide' }))).toContain('Unknown action');
    expect(text(await handleOfficeExcel(ctx, { action: 'read_range' }))).toContain('read_range needs: address');
    expect(text(await handleOfficeExcel(ctx, { action: 'write_range', address: 'A1' }))).toContain('"values" or "formulas"');
    expect(text(await handleOfficePowerPoint(ctx, { action: 'set_shape_text', slideIndex: 1 }))).toContain('shapeId, text');
    expect(text(await handleOfficePowerPoint(ctx, { action: 'insert_table' }))).toContain('values');
    expect(calls).toHaveLength(0);
  });

  it('send the action with its parameters to the bridge', async () => {
    const { ctx, calls } = ctxWith({});
    const result = await handleOfficeExcel(ctx, { action: 'write_range', documentId: 'doc-1', address: 'B2', values: [[1, 2]], sheet: 'Data' });
    expect(result.isError).toBeFalsy();
    expect(calls).toEqual([{ documentId: 'doc-1', host: 'excel', action: 'write_range', params: { address: 'B2', values: [[1, 2]], sheet: 'Data' } }]);
    await handleOfficePowerPoint(ctx, { action: 'read_slides' });
    expect(calls[1]).toEqual({ documentId: undefined, host: 'powerpoint', action: 'read_slides', params: {} });
  });

  it('report bridge errors with the app name', async () => {
    const { ctx } = ctxWith({ runAction: async () => { throw new Error('No PowerPoint document is connected.'); } });
    const result = await handleOfficePowerPoint(ctx, { action: 'read_slides' });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('PowerPoint read_slides failed: No PowerPoint document is connected.');
  });
});

describe('office tool visibility', () => {
  it('are offered only with includeOffice', () => {
    const names = (opts?: Parameters<typeof getSessionToolDefs>[0]) => new Set(getSessionToolDefs(opts).map(d => d.name));
    for (const tool of OFFICE_TOOLS) {
      expect(names().has(tool)).toBe(false);
      expect(names({ includeOffice: true }).has(tool)).toBe(true);
    }
  });

  it('block the changing tools in Explore mode but allow reading', () => {
    const blocked = getSessionSafeBlockedToolNames({ includeOffice: true });
    expect(blocked.has('office_excel')).toBe(true);
    expect(blocked.has('office_powerpoint')).toBe(true);
    expect(blocked.has('office_list_documents')).toBe(false);
    expect(blocked.has('office_get_context')).toBe(false);
  });
});
