"""Starts Orca, and writes each sentence into the file $SAID as soon as it is said: one line of JSON with the time in milliseconds.

Orca itself gives its sentences only to its log, which it writes in large pieces, long after a sentence was said.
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
        self.file = plain_open(os.environ["SAID"], "a", buffering=1, encoding="utf-8")
        # whoever waits for the file knows now that Orca runs
        self.write_line("")

    def write_line(self, said):
        self.file.write(json.dumps({"at": int(time.time() * 1000), "said": said}, ensure_ascii=False) + "\n")

    def write(self, text):
        found = SENTENCE.search(text)
        if found:
            self.write_line(found[1])

    def writelines(self, lines):
        self.write("".join(lines).rstrip("\n"))

    def flush(self):
        pass

    def close(self):
        self.file.close()


builtins.open = lambda file, *more, **named: Sentences() if file == LOG else plain_open(file, *more, **named)
sys.argv = [shutil.which("orca"), "--replace", f"--debug-file={LOG}"]
runpy.run_path(sys.argv[0], run_name="__main__")
