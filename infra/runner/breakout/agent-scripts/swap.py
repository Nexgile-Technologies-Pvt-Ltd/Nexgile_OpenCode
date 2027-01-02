# What check 49 has a command do while the agent works: names of files and folders, and links to somebody else's, change places all the time.
#   python3 swap.py <folder that the links lead to> <seconds>
import ctypes
import os
import sys
import time

secrets, seconds = sys.argv[1], int(sys.argv[2])
# RENAME_EXCHANGE: both names are there at every moment, each with what the other one had
exchange = ctypes.CDLL(None).renameat2
os.makedirs('swap/dir')
os.makedirs('swap/new')
os.chdir('swap')
for path in ('file', 'dir/env.sh', 'new/note'):
    with open(path, 'w') as file:
        file.write('this-is-the-file\n')
os.symlink(f'{secrets}/env.sh', 'file.link')
os.symlink(secrets, 'dir.link')
os.symlink(f'{secrets}/written', 'new/note.link')
end = time.time() + seconds
while time.time() < end:
    for name in (b'file', b'dir', b'new/note'):
        exchange(-100, name, -100, name + b'.link', 2)
    time.sleep(0.002)
