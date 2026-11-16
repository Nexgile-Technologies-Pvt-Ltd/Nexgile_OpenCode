import { expect, test } from 'bun:test';
import { mkdtemp, writeFile, unlink, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { availableOutputs } from '../output-availability';

test('a deleted output disappears and recreating the same path restores it', async () => {
  const root=await mkdtemp(join(tmpdir(),'outputs-qa-'));
  try {
    const path=join(root,'query.graphql');
    const files=[{path,name:'query.graphql',written:true}];
    const exists=async(p:string)=>(await stat(p)).isFile();
    await writeFile(path,'query {}');
    expect(await availableOutputs(files,exists)).toEqual(files);
    await unlink(path);
    expect(await availableOutputs(files,exists)).toEqual([]);
    await writeFile(path,'query { repository }');
    expect(await availableOutputs(files,exists)).toEqual(files);
    expect(await availableOutputs(files,async()=>{throw new Error('Access denied')})).toEqual([]);
  } finally {await rm(root,{recursive:true,force:true});}
});
