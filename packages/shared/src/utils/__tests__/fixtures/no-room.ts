/** `no-room.ts <way> <path>`: writes more than there is room for over a file, and says which error came. */
import { open } from 'node:fs/promises';
import { saveFileSync } from '../../files.ts';
import { overwrite, overwriteFile, overwriteFileSync } from '../../overwrite.ts';

const [way, path] = process.argv.slice(2) as [string, string];
const text = 'new '.repeat(50_000);
try {
  if (way === 'saveFileSync') saveFileSync(path, text);
  else if (way === 'overwriteFileSync') overwriteFileSync(path, text);
  else if (way === 'overwriteFile') await overwriteFile(path, text);
  else {
    const file = await open(path, 'r+');
    try { await overwrite(file, text); } finally { await file.close(); }
  }
  process.stdout.write('saved');
} catch (error) {
  process.stdout.write(String((error as NodeJS.ErrnoException).code));
}
