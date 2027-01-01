package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
)

func here(t *testing.T) string {
	t.Helper()
	is := runtime.GOOS + "_" + runtime.GOARCH
	if !slices.Contains(systems, is) {
		t.Skip("no version is built for " + is)
	}
	return is
}

func TestRelease(t *testing.T) {
	system, version := here(t), "1.2.3-test.1"
	first, second, mirror := t.TempDir(), t.TempDir(), t.TempDir()
	for _, o := range []order{{out: first, mirror: mirror}, {out: second}} {
		o.version, o.systems, o.say = version, []string{system}, io.Discard
		if err := release(o); err != nil {
			t.Fatal(err)
		}
	}
	base := "terraform-provider-nexgile_" + version
	archive := base + "_" + system + ".zip"
	// in the order of a folder: the archive of Linux stands before the manifest, the one of Windows after it
	want := []string{base + "_SHA256SUMS", archive, base + "_manifest.json"}
	slices.Sort(want)
	files, _ := os.ReadDir(first)
	sums := ""
	for i, f := range files {
		if f.Name() != want[i] {
			t.Fatalf("%s is there, and %s should be", f.Name(), want[i])
		}
		a, _ := os.ReadFile(filepath.Join(first, f.Name()))
		b, _ := os.ReadFile(filepath.Join(second, f.Name()))
		if !bytes.Equal(a, b) {
			t.Errorf("%s is another one the second time", f.Name())
		}
		if i > 0 {
			sums += fmt.Sprintf("%x  %s\n", sha256.Sum256(a), f.Name())
		}
	}
	// the list has the archives first, and the folder is in the order of the letters
	lines := func(text string) []string { l := strings.SplitAfter(text, "\n"); slices.Sort(l); return l }
	if is, _ := os.ReadFile(filepath.Join(first, want[0])); !slices.Equal(lines(string(is)), lines(sums)) {
		t.Errorf("the checksums are\n%sand not\n%s", is, sums)
	}

	z, err := zip.OpenReader(filepath.Join(first, archive))
	if err != nil {
		t.Fatal(err)
	}
	defer z.Close()
	program := "terraform-provider-nexgile_v" + version
	if runtime.GOOS == "windows" {
		program += ".exe"
	}
	inside := map[string]*zip.File{}
	for _, f := range z.File {
		inside[f.Name] = f
	}
	if len(inside) != 4 || inside[program] == nil || inside[program].Mode().Perm() != 0o755 {
		t.Fatalf("the zip holds %v", z.File)
	}
	text := func(name string) string {
		r, err := inside[name].Open()
		if err != nil {
			t.Fatal(err)
		}
		all, _ := io.ReadAll(r)
		return string(all)
	}
	others := text("THIRD-PARTY-LICENSES.txt")
	for _, library := range []string{"github.com/hashicorp/terraform-plugin-framework v", "(MPL-2.0)", "google.golang.org/grpc v", "(Apache-2.0)", "The Go standard library go", "(BSD-3-Clause)", "(MIT)"} {
		if !strings.Contains(others, library) {
			t.Errorf("the licences say nothing of %s", library)
		}
	}
	// only what is compiled in, and not what the tests need
	if strings.Contains(others, "terraform-plugin-testing") || !strings.Contains(text("LICENSE"), "Apache License") {
		t.Error("the licences are not those of the program")
	}

	at := filepath.Join(t.TempDir(), program)
	if err := os.WriteFile(at, []byte(text(program)), 0o755); err != nil {
		t.Fatal(err)
	}
	if out, err := exec.Command(at, "version").Output(); err != nil || strings.TrimSpace(string(out)) != version {
		t.Errorf("it calls itself %q (%v)", out, err)
	}
	installed(t, mirror, version)
}

// installed: Terraform or OpenTofu takes the provider out of the folder, notes its checksum, and knows its resources.
func installed(t *testing.T, mirror, version string) {
	tool := os.Getenv("TF_ACC_TERRAFORM_PATH")
	if tool == "" {
		t.Log("TF_ACC_TERRAFORM_PATH names no terraform or tofu: not installed")
		return
	}
	folder := t.TempDir()
	write := func(name, text string) string {
		at := filepath.Join(folder, name)
		if err := os.WriteFile(at, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
		return at
	}
	config := write("cli.tfrc", fmt.Sprintf("disable_checkpoint = true\nprovider_installation {\n  filesystem_mirror {\n    path = %q\n  }\n}\n", filepath.ToSlash(mirror)))
	write("main.tf", fmt.Sprintf(`terraform {
  required_providers {
    nexgile = {
      source  = "nexgile-technologies-pvt-ltd/nexgile"
      version = %q
    }
  }
}
resource "nexgile_group" "x" {
  name = "Support"
}
`, version))
	for _, args := range [][]string{{"init"}, {"validate"}} {
		c := exec.Command(tool, args...)
		c.Dir, c.Env = folder, append(os.Environ(), "TF_CLI_CONFIG_FILE="+config, "TF_IN_AUTOMATION=1")
		if out, err := c.CombinedOutput(); err != nil {
			t.Fatalf("%s: %v\n%s", args[0], err, out)
		}
	}
	if lock, _ := os.ReadFile(filepath.Join(folder, ".terraform.lock.hcl")); !strings.Contains(string(lock), "h1:") {
		t.Errorf("the lock file is\n%s", lock)
	}
}

func TestSigned(t *testing.T) {
	system := here(t)
	if _, err := exec.LookPath("gpg"); err != nil || runtime.GOOS == "windows" {
		t.Skip("there is no gpg")
	}
	// short: gpg talks to its agent through a socket in there, whose path has few characters
	home, err := os.MkdirTemp("/tmp", "gpg")
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("GNUPGHOME", home)
	t.Cleanup(func() {
		_ = exec.Command("gpgconf", "--kill", "gpg-agent").Run()
		_ = os.RemoveAll(home)
	})
	for name, kind := range map[string]string{"releases@nexgile.test": "rsa3072", "new@nexgile.test": "ed25519"} {
		if _, err := run("", nil, "gpg", "--batch", "--passphrase", "", "--quick-generate-key", name, kind, "sign", "never"); err != nil {
			t.Fatal(err)
		}
	}
	out := t.TempDir()
	o := order{version: "1.2.3", systems: []string{system}, out: out, say: io.Discard}
	for key, why := range map[string]string{"nobody@nexgile.test": "no such key", "new@nexgile.test": "RSA key"} {
		o.sign = key
		if err := release(o); err == nil || !strings.Contains(err.Error(), why) {
			t.Errorf("%s: %v", key, err)
		}
	}
	o.sign = "releases@nexgile.test"
	if err := release(o); err != nil {
		t.Fatal(err)
	}
	list := filepath.Join(out, "terraform-provider-nexgile_1.2.3_SHA256SUMS")
	if _, err := run("", nil, "gpg", "--batch", "--verify", list+".sig", list); err != nil {
		t.Error(err)
	}
	if sig, _ := os.ReadFile(list + ".sig"); len(sig) == 0 || bytes.HasPrefix(sig, []byte("-----BEGIN")) {
		t.Error("the registries want the signature as bytes, and not as text")
	}
	if err := os.WriteFile(list, []byte("another one"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := run("", nil, "gpg", "--batch", "--verify", list+".sig", list); err == nil {
		t.Error("the signature holds for something else too")
	}
}

func TestWhatIsNoVersion(t *testing.T) {
	for _, version := range []string{"", "v1.0.0", "1.0", "01.0.0", "1.0.0 ", "1.0.0-", "1.0.0/../x", "latest"} {
		if err := release(order{version: version, out: t.TempDir(), say: io.Discard}); err == nil || !strings.Contains(err.Error(), "--version") {
			t.Errorf("%q: %v", version, err)
		}
	}
	if err := release(order{version: "1.0.0", out: t.TempDir(), systems: []string{"plan9_amd64"}, say: io.Discard}); err == nil || !strings.Contains(err.Error(), "none of darwin_amd64") {
		t.Error(err)
	}
	// files of another version would be mixed with these
	out := t.TempDir()
	if err := os.WriteFile(filepath.Join(out, "old.zip"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := release(order{version: "1.0.0", out: out, say: io.Discard}); err == nil || !strings.Contains(err.Error(), "is not empty") {
		t.Error(err)
	}
}

func TestLicences(t *testing.T) {
	folder := t.TempDir()
	if _, _, err := textsIn(folder); err == nil || !strings.Contains(err.Error(), "no licence") {
		t.Error(err)
	}
	for text, want := range map[string]string{
		"Copyright (c) 2026 X\r\n\r\nPermission is hereby granted, free of charge, to any person obtaining a copy": "MIT",
		"Mozilla Public License Version 2.0":                                                        "MPL-2.0",
		"Apache License\n   Version 2.0":                                                            "Apache-2.0",
		"Redistribution and use in source and binary forms, with or without":                        "BSD-2-Clause",
		"Redistribution and use in source and binary forms, with or without\n* Neither the name of": "BSD-3-Clause",
		"GNU GENERAL PUBLIC LICENSE Version 3":                                                      "",
	} {
		if err := os.WriteFile(filepath.Join(folder, "LICENSE.txt"), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
		texts, kind, err := textsIn(folder)
		if kind != want || (err == nil) != (want != "") || strings.Contains(texts, "\r") {
			t.Errorf("%q is %q (%v)", text, kind, err)
		}
	}
}
