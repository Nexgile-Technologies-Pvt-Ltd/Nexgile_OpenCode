package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestContainersLeaveMemoryForTheEngine(t *testing.T) {
	for name, c := range map[string]struct{ memory, want string }{
		"1 GiB":        {"MemTotal:        1011900 kB\nMemFree: 1 kB\n", "834859008"},
		"2 GiB":        {"MemTotal:        2060000 kB\n", "1908113408"},
		"very little":  {"MemTotal:         300000 kB\n", "153600000"},
		"cannot tell":  {"nothing\n", ""},
		"another unit": {"MemTotal: many kB\n", ""},
	} {
		groups := t.TempDir()
		memory := filepath.Join(groups, "meminfo")
		if err := os.WriteFile(memory, []byte(c.memory), 0o600); err != nil {
			t.Fatal(err)
		}
		err := limitContainers(groups, memory)
		if (err != nil) != (c.want == "") {
			t.Errorf("%s: %v", name, err)
		}
		if got, _ := os.ReadFile(groups + "/docker/memory.max"); string(got) != c.want {
			t.Errorf("%s: %q, not %q", name, got, c.want)
		}
	}
	if err := limitContainers(t.TempDir(), "/nowhere"); err == nil {
		t.Error("no memory to read, and no error")
	}
}
