// Release builds the files of a version for the registries of Terraform and OpenTofu, or for a folder of your own: one zip for each system, their checksums, and
// with --sign the signature of the checksums. It sends nothing anywhere. The same commit and the same Go give the same bytes.
//
//	go run ./cmd/release --version 1.0.0 --out dist
package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
)

const name = "terraform-provider-nexgile"

// places are where the tools look for the provider in a folder: https://developer.hashicorp.com/terraform/cli/config/config-file#filesystem_mirror
var places = []string{"registry.terraform.io", "registry.opentofu.org"}

const inPlace = "nexgile-technologies-pvt-ltd/nexgile"

// Systems for which a version is built, as the registries write them.
var systems = []string{"darwin_amd64", "darwin_arm64", "freebsd_amd64", "freebsd_arm64", "linux_amd64", "linux_arm64", "windows_amd64", "windows_arm64"}

var versionPattern = regexp.MustCompile(`^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$`)

type order struct {
	version, out, mirror, sign string
	systems                    []string
	say                        io.Writer
}

func main() {
	o := order{say: os.Stdout}
	only := ""
	flag.StringVar(&o.version, "version", "", "the version, such as 1.0.0")
	flag.StringVar(&o.out, "out", "dist", "the folder for the files")
	flag.StringVar(&o.mirror, "mirror", "", "put the zips into this folder too, laid out as the tools read a provider from a folder")
	flag.StringVar(&o.sign, "sign", "", "sign the checksums with this key of gpg (its id or address): an RSA key, because Terraform's registry takes no other")
	flag.StringVar(&only, "only", "", "only these systems, such as linux_amd64,darwin_arm64")
	flag.Parse()
	if only != "" {
		o.systems = strings.Split(only, ",")
	}
	if err := release(o); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func release(o order) error {
	if !versionPattern.MatchString(o.version) {
		return fmt.Errorf("--version is a version such as 1.0.0 or 1.0.0-rc.1, without a v, and not %q", o.version)
	}
	if o.systems == nil {
		o.systems = systems
	}
	for _, s := range o.systems {
		if !slices.Contains(systems, s) {
			return fmt.Errorf("%q is none of %s", s, strings.Join(systems, ", "))
		}
	}
	if o.sign != "" {
		if err := canSign(o.sign); err != nil {
			return err
		}
	}
	root, err := run("", nil, "go", "list", "-m", "-f", "{{.Dir}}")
	if err != nil {
		return err
	}
	root = strings.TrimSpace(root)
	if there, err := os.ReadDir(o.out); err == nil && len(there) > 0 {
		return fmt.Errorf("%s is not empty: a version is made of files that belong together", o.out)
	}
	if err := os.MkdirAll(o.out, 0o755); err != nil {
		return err
	}

	base := name + "_" + o.version
	sums := []string{}
	add := func(file string, content []byte) error {
		sums = append(sums, fmt.Sprintf("%x  %s\n", sha256.Sum256(content), file))
		fmt.Fprintf(o.say, "%s (%d KB)\n", file, (len(content)+1023)/1024)
		return os.WriteFile(filepath.Join(o.out, file), content, 0o644)
	}
	for _, system := range o.systems {
		content, err := build(root, system, o.version)
		if err != nil {
			return fmt.Errorf("%s: %w", system, err)
		}
		file := base + "_" + system + ".zip"
		if err := add(file, content); err != nil {
			return err
		}
		if o.mirror == "" {
			continue
		}
		for _, place := range places {
			folder := filepath.Join(o.mirror, place, filepath.FromSlash(inPlace))
			if err := errors.Join(os.MkdirAll(folder, 0o755), os.WriteFile(filepath.Join(folder, file), content, 0o644)); err != nil {
				return err
			}
		}
	}
	manifest, err := os.ReadFile(filepath.Join(root, "terraform-registry-manifest.json"))
	if err != nil {
		return err
	}
	if err := add(base+"_manifest.json", manifest); err != nil {
		return err
	}
	list := filepath.Join(o.out, base+"_SHA256SUMS")
	if err := os.WriteFile(list, []byte(strings.Join(sums, "")), 0o644); err != nil {
		return err
	}
	fmt.Fprintln(o.say, filepath.Base(list))
	if o.sign == "" {
		fmt.Fprintln(o.say, "Not signed: the registries want --sign <key>.")
		return nil
	}
	if _, err := run("", nil, "gpg", "--batch", "--yes", "--local-user", o.sign, "--output", list+".sig", "--detach-sign", list); err != nil {
		return err
	}
	fmt.Fprintln(o.say, filepath.Base(list)+".sig")
	return nil
}

// build gives the zip of one system.
func build(root, system, version string) ([]byte, error) {
	goos, goarch, _ := strings.Cut(system, "_")
	env := []string{"GOOS=" + goos, "GOARCH=" + goarch, "CGO_ENABLED=0", "GOFLAGS=-mod=readonly"}
	folder, err := os.MkdirTemp("", "release")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(folder)
	program := name + "_v" + version
	if goos == "windows" {
		program += ".exe"
	}
	at := filepath.Join(folder, program)
	if _, err := run(root, env, "go", "build", "-trimpath", "-buildvcs=false", "-ldflags", "-s -w -buildid= -X main.version="+version, "-o", at, "."); err != nil {
		return nil, err
	}
	binary, err := os.ReadFile(at)
	if err != nil {
		return nil, err
	}
	others, err := licences(root, env)
	if err != nil {
		return nil, err
	}
	own, err := licence(root)
	if err != nil {
		return nil, err
	}
	readme, err := os.ReadFile(filepath.Join(root, "README.md"))
	if err != nil {
		return nil, err
	}
	var out bytes.Buffer
	z := zip.NewWriter(&out)
	for _, f := range []struct {
		name string
		mode os.FileMode
		text []byte
	}{{program, 0o755, binary}, {"LICENSE", 0o644, own}, {"README.md", 0o644, readme}, {"THIRD-PARTY-LICENSES.txt", 0o644, others}} {
		h := &zip.FileHeader{Name: f.name, Method: zip.Deflate, Modified: time.Date(1980, 1, 1, 0, 0, 0, 0, time.UTC)}
		h.SetMode(f.mode)
		w, err := z.CreateHeader(h)
		if err != nil {
			return nil, err
		}
		if _, err := w.Write(f.text); err != nil {
			return nil, err
		}
	}
	err = z.Close()
	return out.Bytes(), err
}

// licence of this repository: beside go.mod in a repository of its own, else further up.
func licence(root string) ([]byte, error) {
	for at := root; ; at = filepath.Dir(at) {
		if text, err := os.ReadFile(filepath.Join(at, "LICENSE")); err == nil {
			return text, nil
		}
		if at == filepath.Dir(at) {
			return nil, errors.New("there is no LICENSE")
		}
	}
}

func run(in string, env []string, program string, args ...string) (string, error) {
	c := exec.Command(program, args...)
	c.Dir, c.Env = in, append(os.Environ(), env...)
	var out, wrong bytes.Buffer
	c.Stdout, c.Stderr = &out, &wrong
	if err := c.Run(); err != nil {
		return "", fmt.Errorf("%s %s: %w\n%s", program, args[0], err, strings.TrimSpace(wrong.String()))
	}
	return out.String(), nil
}

// canSign: gpg has the key, and it is of a kind that the registries take.
func canSign(key string) error {
	list, err := run("", nil, "gpg", "--batch", "--with-colons", "--list-secret-keys", key)
	if err != nil {
		return fmt.Errorf("gpg has no such key to sign with: %w", err)
	}
	for line := range strings.Lines(list) {
		if f := strings.Split(line, ":"); f[0] == "sec" && len(f) > 3 {
			if f[3] != "1" && f[3] != "17" {
				return errors.New("Terraform's registry takes a signature of an RSA key (or DSA) only, and this one is of another kind: gpg --quick-generate-key <name> rsa4096 sign")
			}
			return nil
		}
	}
	return errors.New("gpg does not say what kind of key it is")
}
