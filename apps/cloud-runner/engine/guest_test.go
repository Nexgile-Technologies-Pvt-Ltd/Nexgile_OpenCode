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

func TestCertificatesAreThereAfterTheirFolderIsCovered(t *testing.T) {
	folder := t.TempDir()
	from, to := filepath.Join(folder, "certificates.pem"), filepath.Join(folder, "kept.pem")
	if err := os.WriteFile(from, []byte("all authorities"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv(certificatesVariable, from)
	all, err := readCertificates(from)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(from); err != nil {
		t.Fatal(err)
	}
	if err := keepCertificates(all, to); err != nil {
		t.Fatal(err)
	}
	if got, _ := os.ReadFile(os.Getenv(certificatesVariable)); os.Getenv(certificatesVariable) != to || string(got) != "all authorities" {
		t.Errorf("Docker is told %q, which has %q", os.Getenv(certificatesVariable), got)
	}
	if _, err := readCertificates(from); err == nil {
		t.Error("a file that is not there, and no error")
	}
}

func TestWithoutCertificatesDockerIsToldNone(t *testing.T) {
	t.Setenv(certificatesVariable, "")
	to := filepath.Join(t.TempDir(), "kept.pem")
	all, err := readCertificates("")
	if err != nil {
		t.Fatal(err)
	}
	if err := keepCertificates(all, to); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(to); err == nil || os.Getenv(certificatesVariable) != "" {
		t.Error("a file of certificates that nobody gave")
	}
}
