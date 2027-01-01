package main

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

// kindsOfLicences that may be in what we give away (scripts/licenses/policy.json), each by words that only its text has.
var kindsOfLicences = []struct {
	name  string
	words *regexp.Regexp
}{
	{"MPL-2.0", regexp.MustCompile(`(?i)mozilla public license,? version 2\.0`)},
	{"Apache-2.0", regexp.MustCompile(`(?i)apache license\s+version 2\.0`)},
	{"BSD-3-Clause", regexp.MustCompile(`(?is)redistribution and use in source and binary forms.*neither the name`)},
	{"BSD-2-Clause", regexp.MustCompile(`(?i)redistribution and use in source and binary forms`)},
	{"MIT", regexp.MustCompile(`(?i)permission is hereby granted, free of charge, to any person obtaining a copy`)},
}

var licenceFile = regexp.MustCompile(`(?i)^(licen[cs]e|copying|notice)([.-].*)?$`)

func kindOf(text string) string {
	for _, k := range kindsOfLicences {
		if k.words.MatchString(text) {
			return k.name
		}
	}
	return ""
}

// licences gives the texts of everything that is compiled into the program for a system. What has none, or one that nobody has allowed, stops the release.
func licences(root string, env []string) ([]byte, error) {
	list, err := run(root, env, "go", "list", "-deps", "-f", "{{with .Module}}{{if not .Main}}{{.Path}}\t{{.Version}}\t{{.Dir}}{{end}}{{end}}", ".")
	if err != nil {
		return nil, err
	}
	home, err := run(root, env, "go", "env", "GOROOT", "GOVERSION")
	if err != nil {
		return nil, err
	}
	goes := strings.Fields(home)
	modules := []string{}
	for line := range strings.Lines(list) {
		if line = strings.TrimSpace(line); line != "" {
			modules = append(modules, line)
		}
	}
	slices.Sort(modules)
	modules = append(slices.Compact(modules), strings.Join([]string{"The Go standard library", goes[1], goes[0]}, "\t"))

	var out bytes.Buffer
	fmt.Fprintf(&out, "%s contains these libraries. `go mod download <library>@<version>` fetches the source of each.\n", name)
	for _, m := range modules {
		is := strings.Split(m, "\t")
		text, kind, err := textsIn(is[2])
		if err != nil {
			return nil, fmt.Errorf("%s: %w", is[0], err)
		}
		fmt.Fprintf(&out, "\n%s\n%s %s (%s)\n%[1]s\n\n%[5]s", strings.Repeat("=", 100), is[0], is[1], kind, text)
	}
	return out.Bytes(), nil
}

func textsIn(folder string) (texts, kind string, err error) {
	files, err := os.ReadDir(folder)
	if err != nil {
		return "", "", err
	}
	for _, f := range files {
		if f.IsDir() || !licenceFile.MatchString(f.Name()) {
			continue
		}
		text, err := os.ReadFile(filepath.Join(folder, f.Name()))
		if err != nil {
			return "", "", err
		}
		if kind == "" {
			kind = kindOf(string(text))
		}
		texts += strings.TrimSpace(strings.ReplaceAll(string(text), "\r\n", "\n")) + "\n"
	}
	if texts == "" {
		return "", "", fmt.Errorf("it has no licence in %s", folder)
	}
	if kind == "" {
		return "", "", fmt.Errorf("its licence is none of those that we may give away")
	}
	return texts, kind, nil
}
