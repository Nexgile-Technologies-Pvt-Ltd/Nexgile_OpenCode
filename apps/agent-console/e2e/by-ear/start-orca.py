"""Starts Orca, and writes each sentence into the file $SAID as soon as it is said: one line of JSON with the time in milliseconds.

Orca itself gives its sentences only to its log, which it writes in large pieces, long after a sentence was said. The whole log goes into `orca.log` beside that file.
"""
import builtins
import json
import os
import re
import runpy
import shutil
import sys
import time

LOG = "/tmp/orca.log"
SENTENCE = re.compile(r"SPEECH OUTPUT: '(.*)'(?: \{.*)?$", re.DOTALL)
plain_open = builtins.open


class Sentences:
    """What Orca takes for its log."""

    name = LOG

    def __init__(self):
        said = os.environ["SAID"]
        self.file = plain_open(said, "a", buffering=1, encoding="utf-8")
        self.log = plain_open(os.path.join(os.path.dirname(said), "orca.log"), "a", encoding="utf-8")
        # whoever waits for the file knows now that Orca runs
        self.write_line("")

    def write_line(self, said):
        self.file.write(json.dumps({"at": int(time.time() * 1000), "said": said}, ensure_ascii=False) + "\n")

    def write(self, text):
        self.log.write(text)
        found = SENTENCE.search(text)
        if found:
            self.write_line(found[1])

    def writelines(self, lines):
        self.write("".join(lines).rstrip("\n"))

    def flush(self):
        self.log.flush()

    def close(self):
        self.file.close()
        self.log.close()


builtins.open = lambda file, *more, **named: Sentences() if file == LOG else plain_open(file, *more, **named)
# Else Orca would read each page from its top to its end when it opens. Nothing here says when that is over, because no voice speaks, and the keys of Playwright go past Orca:
# it would go on for ever, and Orca leaves the names of groups, lists and dialogs out as long as it reads
from orca import settings

settings.sayAllOnLoad = False
sys.argv = [shutil.which("orca"), "--replace", f"--debug-file={LOG}"]
runpy.run_path(sys.argv[0], run_name="__main__")
