import { expect, test } from 'bun:test';
import { rgPath } from '@vscode/ripgrep';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPortableFindTool } from './find';

test('recursive globs find nested paths and respect ignores and limits where fd does not search', async () => {
  const root=mkdtempSync(join(tmpdir(),'pr-find-'));
  try {
    mkdirSync(join(root,'src','components'),{recursive:true});
    mkdirSync(join(root,'ignored'));
    for (const file of ['Top.jsx','src/components/History.jsx','ignored/Secret.jsx']) writeFileSync(join(root,file),'fixture');
    writeFileSync(join(root,'.gitignore'),'ignored/\n');
    const tool=createPortableFindTool(root,rgPath,null);
    const run=async(pattern:string,limit?:number)=> {
      const result=await tool.execute('find-test',{pattern,limit},undefined,undefined,{} as any);
      return result.content.filter(c=>c.type==='text').map(c=>c.text).join('\n');
    };
    expect(await run('**/*.jsx')).toBe('Top.jsx\nsrc/components/History.jsx');
    expect(await run('*.jsx')).toBe('Top.jsx\nsrc/components/History.jsx');
    expect(await run('src/**/*.jsx')).toBe('src/components/History.jsx');
    if (process.platform==='win32') expect(await run('src\\**\\*.jsx')).toBe('src/components/History.jsx');
    expect(await run('**/history.jsx')).toBe('src/components/History.jsx');
    expect(await run('**/HISTORY.jsx')).toContain('No files found');
    expect(await run('**/*.tsx')).toContain('No files found');
    expect(await run('**/*.jsx',1)).toContain('1 results limit reached');
    const controller=new AbortController();controller.abort();
    await expect(tool.execute('abort',{pattern:'**'},controller.signal,undefined,{} as any)).rejects.toThrow('aborted');
    await expect(tool.execute('missing',{pattern:'**',path:'missing-folder'},undefined,undefined,{} as any)).rejects.toThrow('Path not found');
  } finally {rmSync(root,{recursive:true,force:true});}
});
