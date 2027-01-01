package provider

import (
	"context"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/kinds"
)

// These tests run the tool as a person does, with the program that is built: what it prints, what stands in its state, and what is left when it is killed.

// Where `build` put the program, for TestMain to take away.
var built string

var build = sync.OnceValues(func() (string, error) {
	dir, err := os.MkdirTemp("", "nexgile-provider-bin-")
	if err != nil {
		return "", err
	}
	built = dir
	out, err := exec.Command("go", "build", "-o", filepath.Join(dir, "terraform-provider-nexgile"), "../..").CombinedOutput()
	if err != nil {
		return "", fmt.Errorf("%w: %s", err, out)
	}
	return dir, os.WriteFile(filepath.Join(dir, "tofurc"), fmt.Appendf(nil, "provider_installation {\n  dev_overrides { \"nexgile-technologies-pvt-ltd/nexgile\" = %q }\n  direct {}\n}\n", dir), 0o600)
})

func TestMain(m *testing.M) {
	code := m.Run()
	if built != "" {
		_ = os.RemoveAll(built)
	}
	os.Exit(code)
}

type place struct {
	t   *testing.T
	dir string
	bin string
	env []string
}

func newPlace(t *testing.T, name string) *place {
	t.Helper()
	bin, err := build()
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(t.TempDir(), name)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	return &place{t, dir, bin, append(os.Environ(), "TF_CLI_CONFIG_FILE="+filepath.Join(bin, "tofurc"), "TF_IN_AUTOMATION=1", "TF_INPUT=0", "COLUMNS=60")}
}

func (p *place) command(args ...string) *exec.Cmd {
	c := exec.Command(os.Getenv("TF_ACC_TERRAFORM_PATH"), args...)
	c.Dir, c.Env = p.dir, p.env
	return c
}

// run gives what was printed, and the exit code.
func (p *place) run(args ...string) (string, int) {
	p.t.Helper()
	c := p.command(args...)
	out, err := c.CombinedOutput()
	if c.ProcessState == nil {
		p.t.Fatal(err)
	}
	return string(out), c.ProcessState.ExitCode()
}

func (p *place) good(want int, args ...string) string {
	p.t.Helper()
	out, code := p.run(args...)
	if code != want {
		p.t.Fatalf("%v answered %d and not %d:\n%s", args, code, want, out)
	}
	return out
}

func (p *place) write(name, text string) {
	p.t.Helper()
	if err := os.WriteFile(filepath.Join(p.dir, name), []byte(text), 0o644); err != nil {
		p.t.Fatal(err)
	}
}

func (p *place) nexgile(want int, args ...string) string {
	p.t.Helper()
	c := exec.Command(filepath.Join(p.bin, "terraform-provider-nexgile"), args...)
	c.Dir, c.Env = p.dir, p.env
	out, err := c.Output()
	if c.ProcessState == nil {
		p.t.Fatal(err)
	}
	if code := c.ProcessState.ExitCode(); code != want {
		p.t.Fatalf("%v answered %d and not %d: %s %v", args, code, want, out, err)
	}
	return string(out)
}

const needs = "terraform {\n  required_providers {\n    nexgile = {\n      source = \"nexgile-technologies-pvt-ltd/nexgile\"\n    }\n  }\n}\n"

// stands says in which files of the folder a text is, also inside of the files of a plan.
func (p *place) stands(is string) []string {
	p.t.Helper()
	found := []string{}
	err := filepath.WalkDir(p.dir, func(path string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() || strings.HasSuffix(path, ".tf") {
			return err
		}
		text, err := os.ReadFile(path)
		if strings.HasSuffix(path, ".tfplan") {
			text, err = exec.Command("unzip", "-p", path).Output()
		}
		if err == nil && strings.Contains(string(text), is) {
			found = append(found, filepath.Base(path))
		}
		return err
	})
	if err != nil {
		p.t.Fatal(err)
	}
	return found
}

// TestAccWriteFiles: the files of the whole organisation of the tests, with one of each kind, change nothing.
func TestAccWriteFiles(t *testing.T) {
	w := theWorld(t)
	c := asked(t)
	want := []string{"provider.tf", "member.tf"}
	for _, s := range w.Kinds {
		k := kinds.Of(s.Kind)
		want = append(want, k.Name+".tf")
		if s.Create == nil {
			continue
		}
		item, err := c.Create(context.Background(), s.Kind, s.Create)
		if err != nil {
			t.Fatal(s.Kind, err)
		}
		t.Cleanup(func() {
			if err := c.Delete(context.Background(), s.Kind, item.ID); err != nil {
				t.Error(err)
			}
		})
	}
	slices.Sort(want)
	p := newPlace(t, "Unsere Einstellungen für Köln")
	var report struct {
		OK      bool
		Files   []struct{ File string }
		NotRead []any
	}
	if err := json.Unmarshal([]byte(p.nexgile(0, "write-files", "--json", "--dir", ".")), &report); err != nil || !report.OK || len(report.NotRead) > 0 {
		t.Fatalf("%v %+v", err, report)
	}
	names := []string{}
	for _, f := range report.Files {
		names = append(names, f.File)
	}
	slices.Sort(names)
	if missing := slices.DeleteFunc(slices.Clone(want), func(name string) bool { return slices.Contains(names, name) }); len(missing) > 0 {
		t.Fatalf("no file for %v", missing)
	}
	// again: they say the same, so that is no reason to stop
	p.nexgile(0, "write-files", "--dir", ".")
	out := p.good(2, "plan", "-no-color", "-detailed-exitcode")
	summary := regexp.MustCompile(`Plan: (\d+) to import, 0 to add, 0 to change, 0 to destroy`).FindStringSubmatch(out)
	if summary == nil {
		t.Fatalf("the files change something:\n%s", changesOf(out))
	}
	p.good(0, "apply", "-no-color", "-auto-approve")
	p.good(0, "plan", "-no-color", "-detailed-exitcode")

	// one budget is changed on the page
	budgets, err := c.List(context.Background(), "budgets")
	if err != nil || len(budgets) == 0 {
		t.Fatal(err, "no budget")
	}
	was := budgets[0].Value["amountUsd"]
	hand(t, kinds.Of("budgets"), budgets[0].ID, map[string]any{"amountUsd": 123.45})
	out = p.good(2, "plan", "-no-color", "-detailed-exitcode")
	if !strings.Contains(out, "0 to add, 1 to change, 0 to destroy") || !strings.Contains(out, "123.45 -> ") {
		t.Fatalf("one change is expected:\n%s", out)
	}
	hand(t, kinds.Of("budgets"), budgets[0].ID, map[string]any{"amountUsd": was})
	p.good(0, "plan", "-no-color", "-detailed-exitcode")
}

// changesOf leaves out what is only imported.
func changesOf(out string) string {
	blocks := strings.Split(out, "\n\n")
	return strings.Join(slices.DeleteFunc(blocks, func(b string) bool {
		return !strings.Contains(b, "will be updated") && !strings.Contains(b, "must be replaced") && !strings.Contains(b, "will be created") && !strings.Contains(b, "Error") && !strings.Contains(b, "Plan:")
	}), "\n\n")
}

// TestAccSecretsStandNowhere: a secret is in no output; given as `value_wo` it is in no state and no plan either.
func TestAccSecretsStandNowhere(t *testing.T) {
	theWorld(t)
	t.Parallel()
	p := newPlace(t, "secrets")
	first, second := fmt.Sprintf("first-%d", time.Now().UnixNano()), fmt.Sprintf("second-%d", time.Now().UnixNano())
	name := fmt.Sprintf("NOWHERE_%d", time.Now().UnixNano())
	file := func(line string) string {
		more := ""
		if strings.Contains(line, "_wo") {
			// else the file of a plan has the variable
			more = "  ephemeral = true\n"
		}
		return needs + "variable \"it\" {\n  type      = string\n  sensitive = true\n" + more + "}\nresource \"nexgile_secret\" \"x\" {\n  name = \"" + name + "\"\n  kind = \"env\"\n" + line + "\n}\n"
	}
	is := func(secret string) { p.env = append(p.env, "TF_VAR_it="+secret) }
	outputs := ""
	plan := func(want int) {
		t.Helper()
		outputs += p.good(want, "plan", "-no-color", "-detailed-exitcode", "-out=x.tfplan")
		outputs += p.good(0, "show", "-no-color", "x.tfplan") + p.good(0, "show", "-json", "x.tfplan")
	}
	apply := func() { t.Helper(); outputs += p.good(0, "apply", "-no-color", "x.tfplan") }

	// as `value_wo`
	is(first)
	p.write("main.tf", file("  value_wo = var.it\n  value_wo_version = 1"))
	plan(2)
	apply()
	plan(0)
	if where := p.stands(first); len(where) > 0 {
		t.Fatalf("the secret stands in %v", where)
	}
	written := func() string {
		t.Helper()
		items, err := asked(t).List(context.Background(), "secrets")
		if err != nil {
			t.Fatal(err)
		}
		for _, item := range items {
			if item.Value["name"] == name {
				return item.Etag
			}
		}
		return ""
	}
	at := written()
	// another one without another version is not seen, and with another version it is written
	is(second)
	plan(0)
	p.write("main.tf", file("  value_wo = var.it\n  value_wo_version = 2"))
	time.Sleep(10 * time.Millisecond)
	plan(2)
	apply()
	plan(0)
	if written() == at {
		t.Fatal("the secret was not written again")
	}
	// somebody writes another one on the page: nobody can read which, so the one of the file is written again
	at = written()
	items, _ := asked(t).List(context.Background(), "secrets")
	for _, item := range items {
		if item.Value["name"] == name {
			hand(t, kinds.Of("secrets"), item.ID, map[string]any{"value": "by-hand"})
		}
	}
	plan(2)
	apply()
	plan(0)
	if where := append(p.stands(first), p.stands(second)...); len(where) > 0 {
		t.Fatalf("the secret stands in %v", where)
	}
	// as `value`: the state has it, and no output
	p.write("main.tf", file("  value = var.it"))
	plan(2)
	apply()
	plan(0)
	if where := p.stands(second); !slices.Contains(where, "terraform.tfstate") {
		t.Fatalf("the state should have it now, and it stands in %v", where)
	}
	outputs = regexp.MustCompile(`(?m)^\{.*$`).ReplaceAllString(outputs, "") // `show -json` is for programs, and has all values
	outputs += p.good(0, "destroy", "-no-color", "-auto-approve")
	if strings.Contains(outputs, first) || strings.Contains(outputs, second) {
		t.Fatal("an output has the secret")
	}
	// what is wrong with it is said without it
	p.write("main.tf", needs+"resource \"nexgile_git_connection\" \"x\" {\n  provider = nexgile\n  git_provider = \"gitlab\"\n  base_url = \"https://gitlab.test\"\n  label = \"x\"\n  access = {\n    token = \""+first+"\"\n  }\n}\n")
	out, code := p.run("apply", "-no-color", "-auto-approve")
	if code != 1 || !strings.Contains(out, "access") || strings.Contains(out, first) {
		t.Fatalf("%d %s", code, out)
	}
}

func terms(prefix string, n int) string {
	return needs + fmt.Sprintf("resource \"nexgile_spec_term\" \"x\" {\n  count = %d\n  term = \"%s ${count.index}\"\n  meaning = \"Number ${count.index}\"\n}\n", n, prefix)
}

func (p *place) termsAt(prefix string) int {
	p.t.Helper()
	items, err := asked(p.t).List(context.Background(), "spec-terms")
	if err != nil {
		p.t.Fatal(err)
	}
	n := 0
	for _, item := range items {
		if term, _ := item.Value["term"].(string); strings.HasPrefix(term, prefix+" ") {
			n++
		}
	}
	return n
}

// TestAccTrouble: too many requests, a platform that is away, and answers that get lost after the work was done.
func TestAccTrouble(t *testing.T) {
	theWorld(t)
	p := newPlace(t, "trouble")
	prefix := fmt.Sprintf("trouble %d", time.Now().UnixNano())
	p.write("main.tf", terms(prefix, 6))
	byHand(t, "trouble", map[string]any{"tooMany": 5, "away": 2, "lost": 3})
	out := p.good(0, "apply", "-no-color", "-auto-approve")
	if n := p.termsAt(prefix); n != 6 {
		t.Fatalf("%d of 6 are there:\n%s", n, out)
	}
	if !strings.Contains(out, "It was there already") {
		t.Fatalf("nobody is told:\n%s", out)
	}
	p.good(0, "plan", "-no-color", "-detailed-exitcode")
	byHand(t, "trouble", map[string]any{"tooMany": 3, "lost": 2})
	p.good(0, "destroy", "-no-color", "-auto-approve")
	if n := p.termsAt(prefix); n != 0 {
		t.Fatalf("%d are left", n)
	}
}

// TestAccKilled: the tool is killed at several places, and the next run ends what it began. Nothing is there twice, and nothing is left. Only not in the moment when the
// tool writes its own state: it empties the file first, so whoever kills it there has an empty one, and the next run knows nothing of what there was.
func TestAccKilled(t *testing.T) {
	theWorld(t)
	p := newPlace(t, "killed")
	prefix := fmt.Sprintf("killed %d", time.Now().UnixNano())
	const many = 40
	p.write("main.tf", terms(prefix, many))
	killAt := func(isTime func(int) bool, args ...string) {
		c := p.command(args...)
		inAGroup(c)
		if err := c.Start(); err != nil {
			t.Fatal(err)
		}
		done := make(chan struct{})
		go func() { _ = c.Wait(); close(done) }()
		for {
			select {
			case <-done:
				t.Log("it was ready before it could be killed")
				return
			default:
			}
			if isTime(p.termsAt(prefix)) {
				killGroup(c, func() bool {
					state, err := os.ReadFile(filepath.Join(p.dir, "terraform.tfstate"))
					return err != nil || json.Valid(state)
				})
				<-done
				_ = os.Remove(filepath.Join(p.dir, ".terraform.tfstate.lock.info"))
				return
			}
		}
	}
	for _, n := range []int{1, 15, 30} {
		killAt(func(is int) bool { return is >= n }, "apply", "-no-color", "-auto-approve", "-parallelism=3")
	}
	if n := p.termsAt(prefix); n == 0 || n == many {
		t.Logf("%d were made before the last run", n)
	}
	p.good(0, "apply", "-no-color", "-auto-approve")
	if n := p.termsAt(prefix); n != many {
		t.Fatalf("%d are there, and not %d", n, many)
	}
	p.good(0, "plan", "-no-color", "-detailed-exitcode")
	killAt(func(is int) bool { return is <= many/2 }, "destroy", "-no-color", "-auto-approve", "-parallelism=3")
	p.good(0, "destroy", "-no-color", "-auto-approve")
	if n := p.termsAt(prefix); n != 0 {
		t.Fatalf("%d are left", n)
	}
}

// TestAccMany: as many secrets as an organisation holds, and one more. A plan asks for them in some requests, not in five hundred.
func TestAccMany(t *testing.T) {
	theWorld(t)
	p := newPlace(t, "many")
	there, err := asked(t).List(context.Background(), "secrets")
	if err != nil {
		t.Fatal(err)
	}
	room := 500 - len(there)
	file := func(n int) string {
		return needs + fmt.Sprintf("resource \"nexgile_secret\" \"x\" {\n  count = %d\n  name = \"MANY_${count.index}\"\n  kind = \"env\"\n  value = \"value ${count.index}\"\n}\n", n)
	}
	p.write("main.tf", file(room))
	p.good(0, "apply", "-no-color", "-auto-approve", "-parallelism=30")
	start := time.Now()
	p.good(0, "plan", "-no-color", "-detailed-exitcode")
	if took := time.Since(start); took > 30*time.Second {
		t.Fatalf("a plan of %d takes %s", room, took)
	} else {
		t.Logf("a plan of %d takes %s", room, took)
	}
	p.write("main.tf", file(room+1))
	out, code := p.run("apply", "-no-color", "-auto-approve")
	if code != 1 || !strings.Contains(out, "500") {
		t.Fatalf("one more: %d\n%s", code, out)
	}
	p.good(0, "destroy", "-no-color", "-auto-approve", "-parallelism=30")
}

// TestAccWrittenInAnotherWay: the platform takes the end of the line of a text away and has its own order, and the file stays right.
func TestAccWrittenInAnotherWay(t *testing.T) {
	theWorld(t)
	p := newPlace(t, "order")
	c := asked(t)
	was := value(t, c, "network", kinds.One).Value
	t.Cleanup(func() { hand(t, kinds.Of("network"), kinds.One, was) })
	term := fmt.Sprintf("in another way %d", time.Now().UnixNano())
	file := func(hosts string) {
		p.write("main.tf", needs+"resource \"nexgile_network\" \"x\" {\n  allowed_hosts = ["+hosts+"]\n}\nresource \"nexgile_spec_term\" \"x\" {\n  term = \""+term+"\"\n  meaning = <<EOT\nIt ends with a line.\nAnd with another one.\nEOT\n}\n")
	}
	file(`"z.example.com", "a.example.com", "m.example.com"`)
	p.good(0, "apply", "-no-color", "-auto-approve")
	p.good(0, "plan", "-no-color", "-detailed-exitcode")
	id := ""
	items, _ := c.List(context.Background(), "spec-terms")
	for _, item := range items {
		if item.Value["term"] == term {
			id = item.ID
			if item.Value["meaning"] != "It ends with a line.\nAnd with another one." {
				t.Fatalf("the platform keeps it as it is now, and this test shows nothing: %q", item.Value["meaning"])
			}
		}
	}
	file(`"m.example.com", "z.example.com", "a.example.com"`)
	p.good(0, "plan", "-no-color", "-detailed-exitcode")
	hand(t, kinds.Of("spec-terms"), id, map[string]any{"meaning": "It ends here."})
	hand(t, kinds.Of("network"), kinds.One, map[string]any{"allowedHosts": []any{"a.example.com", "m.example.com"}})
	if out := p.good(2, "plan", "-no-color", "-detailed-exitcode"); !strings.Contains(out, `+ "z.example.com"`) || !strings.Contains(out, "2 to change") {
		t.Fatal(out)
	}
	p.good(0, "apply", "-no-color", "-auto-approve")
	p.good(0, "plan", "-no-color", "-detailed-exitcode")
	p.good(0, "destroy", "-no-color", "-auto-approve")
}
