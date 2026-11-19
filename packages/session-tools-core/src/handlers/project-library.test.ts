import { describe, it, expect } from 'bun:test';
import { handleProjectLibrarySave } from './project-library.ts';
import type { SessionToolContext, ProjectLibrarySaveInput, ProjectLibrarySaveResult } from '../context.ts';
import { getSessionToolDefs, CODING_PROFILE_TOOLS } from '../tool-defs.ts';

function ctxWith(save?: (input: ProjectLibrarySaveInput) => Promise<ProjectLibrarySaveResult>) {
  const calls: ProjectLibrarySaveInput[] = [];
  const ctx = {
    saveToProjectLibrary: async (input: ProjectLibrarySaveInput) => {
      calls.push(input);
      return save ? save(input) : { name: 'report.pdf', path: '/ws/projects/acme/assets/report.pdf', replaced: false };
    },
  } as unknown as SessionToolContext;
  return { ctx, calls };
}

describe('handleProjectLibrarySave (PRJ-05)', () => {
  it('saves the file and says where it is listed', async () => {
    const { ctx, calls } = ctxWith();
    const result = await handleProjectLibrarySave(ctx, { path: ' out/report.pdf ' });
    expect(result.isError).toBeFalsy();
    expect(calls).toEqual([{ path: 'out/report.pdf' }]);
    expect(result.content[0]!.text).toContain('Saved "report.pdf" to the project Library');
    expect(result.content[0]!.text).toContain("Context → Files with this session's name");
  });

  it('says when it added a version, keeping the earlier ones (ART-03)', async () => {
    const { ctx } = ctxWith(async () => ({ name: 'report.pdf', path: '/x/report.pdf', replaced: true, version: 3 }));
    const result = await handleProjectLibrarySave(ctx, { path: 'report.pdf' });
    expect(result.content[0]!.text).toContain('Saved "report.pdf" to the project Library as version 3; earlier versions are kept');
  });

  it('says when the content was already there (ART-03)', async () => {
    const { ctx } = ctxWith(async () => ({ name: 'report.pdf', path: '/x/report.pdf', replaced: true, version: 2, unchanged: true }));
    const result = await handleProjectLibrarySave(ctx, { path: 'report.pdf' });
    expect(result.content[0]!.text).toContain('already has this content (version 2); no new version was added');
  });

  it('reports a refused file and a missing path', async () => {
    const { ctx } = ctxWith(async () => { throw new Error('/etc/passwd is not in this session\'s working directory or session folder.'); });
    const refused = await handleProjectLibrarySave(ctx, { path: '/etc/passwd' });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]!.text).toContain('not in this session');
    expect((await handleProjectLibrarySave(ctx, { path: '  ' })).isError).toBe(true);
    expect((await handleProjectLibrarySave({} as SessionToolContext, { path: 'x' })).isError).toBe(true);
  });

  it('is offered to project sessions in Coding mode and blocked in Explore', () => {
    expect(CODING_PROFILE_TOOLS.project_library_save).toBe('project');
    const names = (options: Parameters<typeof getSessionToolDefs>[0]) => getSessionToolDefs(options).map(d => d.name);
    expect(names({ profile: 'coding', hasProject: true })).toContain('project_library_save');
    expect(names({ profile: 'coding', hasProject: false })).not.toContain('project_library_save');
    expect(getSessionToolDefs().find(d => d.name === 'project_library_save')?.safeMode).toBe('block');
  });
});
