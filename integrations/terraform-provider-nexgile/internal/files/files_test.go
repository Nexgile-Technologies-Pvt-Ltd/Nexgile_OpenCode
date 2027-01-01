package files

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/hashicorp/hcl/v2"
	"github.com/hashicorp/hcl/v2/hclparse"
	"github.com/hashicorp/hcl/v2/hclsyntax"

	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/api"
	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/kinds"
)

// What is written is read by the tools as the same text, whatever stands in it.
func TestTextComesBackAsItIs(t *testing.T) {
	for _, is := range []string{"", "a", "a\nb", "a\nb\n", "${var.x}\n%{if}\n", "\"quotes\" \\ ${a} %{b} $${c}", "EOT\nEOT\n", "  EOT\nEOT_\nx\n", "tab\tand\r\nreturn\n", "ä 🙂 \u2028\n\n", "\n\n", "a\n  b\n\n", "bell \a\n\n", "$", "%", "$$", "\n"} {
		text := "x = " + Text(is) + "\n"
		f, diags := hclsyntax.ParseConfig([]byte(text), "x.tf", hcl.InitialPos)
		if diags.HasErrors() {
			t.Errorf("%q: %v in %s", is, diags, text)
			continue
		}
		attributes, _ := f.Body.JustAttributes()
		v, diags := attributes["x"].Expr.Value(nil)
		if diags.HasErrors() || v.AsString() != is {
			t.Errorf("%q became %q (%v)", is, v.AsString(), diags)
		}
		if pretty := Pretty(text); !strings.Contains(pretty, "=") {
			t.Error(pretty)
		}
	}
}

func TestLabel(t *testing.T) {
	for is, want := range map[string]string{
		"Team Zürich": "team_zuerich", "olivia.owner@acme.test": "olivia_owner_acme_test", "acme/shop-demo": "acme_shop_demo", "42 answers": "a_42_answers", "  ": "a", "日本": "a", "__x__": "x", "Straße": "strasse",
		strings.Repeat("a b", 50): strings.TrimSuffix(strings.Repeat("a_ba_b", 50)[:60], "_"),
	} {
		if got := Label(is); len(want) < 60 && got != want || len(got) > 60 || !hclsyntax.ValidIdentifier(got) {
			t.Errorf("%q became %q", is, got)
		}
	}
}

type made struct {
	infos []api.KindInfo
	items map[string][]*api.Item
	fails map[string]error
}

func (m *made) Kinds(context.Context) ([]api.KindInfo, error) { return m.infos, m.fails[""] }
func (m *made) List(_ context.Context, kind string) ([]*api.Item, error) {
	return m.items[kind], m.fails[kind]
}

func items(t *testing.T, text string) []*api.Item {
	t.Helper()
	out := []*api.Item{}
	read := json.NewDecoder(strings.NewReader(text))
	read.UseNumber()
	if err := read.Decode(&out); err != nil {
		t.Fatal(err)
	}
	return out
}

const kept = `,"managedByCode":{"token":{"id":"t","name":"infra"},"at":"2026-12-31T00:00:00Z"}`

func organisation(t *testing.T) *made {
	m := &made{items: map[string][]*api.Item{}, fails: map[string]error{}}
	for _, k := range kinds.All() {
		m.infos = append(m.infos, api.KindInfo{Kind: k.Kind, IsOn: k.Kind != "network-systems"})
	}
	m.items["members"] = items(t, `[{"id":"u1","value":{"role":"owner","endsOn":null,"studioApprover":true,"auditor":false},"about":{"email":"Olivia@acme.test"}},{"id":"u2","value":{"role":"viewer","endsOn":"2027-01-31","studioApprover":false,"auditor":false},"about":{"email":"olivia@acme.test2"}`+kept+`}]`)
	m.items["invitations"] = items(t, `[{"id":"i1","value":{"email":"new@acme.test","role":"editor"},"about":{"isExpired":false}},{"id":"i2","value":{"email":"late@acme.test","role":"editor"},"about":{"isExpired":true}}]`)
	m.items["groups"] = items(t, `[{"id":"g1","value":{"name":"Sales","description":"","people":["u1","u9"]},"about":{}},{"id":"g2","value":{"name":"sales","description":"${no}","people":[]},"about":{}}]`)
	m.items["budgets"] = items(t, `[{"id":"b1","value":{"scope":"person","userId":"u2","work":"all","period":"month","amountUsd":50,"warnPercent":80},"about":{}`+kept+`}]`)
	m.items["repositories"] = items(t, `[{"id":"r1","value":{"fullName":"acme/shop-demo","host":"github.com"},"about":{}},{"id":"r2","value":{"fullName":"acme/twice","host":"a"},"about":{}},{"id":"r3","value":{"fullName":"acme/twice","host":"b"},"about":{}}]`)
	m.items["environments"] = items(t, `[{"id":"e1","value":{"name":null,"repositoryId":"r1","folder":"","description":null,"resourceClass":"medium","timeZone":"UTC"},"about":{}},{"id":"e2","value":{"name":"two","repositoryId":"r2","folder":"","description":null,"resourceClass":"small","timeZone":"UTC"},"about":{}}]`)
	m.items["secrets"] = items(t, `[{"id":"s1","value":{"name":"NPM_TOKEN","kind":"env","shareWithWorkspaces":false,"forBuilds":false,"expiresAt":null},"about":{}}]`)
	m.items["comment-commands"] = items(t, `[{"id":"r1","value":{"isOn":true,"budgetUsd":2.5,"actsFor":null},"about":{"repository":"acme/shop-demo"}},{"id":"r2","value":{"isOn":true,"budgetUsd":null,"actsFor":null},"about":{"repository":"acme/twice"}},{"id":"r3","value":{"isOn":true,"budgetUsd":null,"actsFor":null},"about":{"repository":"acme/twice"}}]`)
	m.items["guests"] = items(t, `[{"id":"org","value":{"allowedDomains":["partner.test"]},"about":{}}]`)
	return m
}

func textOf(files []Written, name string) string {
	i := slices.IndexFunc(files, func(f Written) bool { return f.Name == name })
	if i < 0 {
		return ""
	}
	return files[i].Text
}

func TestTheFilesOfAnOrganisation(t *testing.T) {
	written, notRead, err := Make(context.Background(), organisation(t), Options{URL: "https://app.example.com", Org: "acme-dev", Version: "1.2.3"})
	if err != nil || len(notRead) != 0 {
		t.Fatal(err, notRead)
	}
	parser := hclparse.NewParser()
	for _, f := range written {
		if _, diags := parser.ParseHCL([]byte(f.Text), f.Name); diags.HasErrors() {
			t.Errorf("%s: %v\n%s", f.Name, diags, f.Text)
		}
		if f.Text != Pretty(f.Text) {
			t.Errorf("%s is not as `fmt` leaves it", f.Name)
		}
	}
	for name, want := range map[string][]string{
		"provider.tf": {`source  = "nexgile-technologies-pvt-ltd/nexgile"`, `version = "~> 1.2.3"`, `url          = "https://app.example.com"`, "# The token comes from NEXGILE_TOKEN in the environment."},
		"member.tf": {
			"import {\n  to = nexgile_member.olivia_acme_test\n  id = \"olivia@acme.test\"\n}\n\nresource \"nexgile_member\" \"olivia_acme_test\" {\n  email           = \"Olivia@acme.test\"\n  role            = \"owner\"\n  studio_approver = true\n}\n",
			"resource \"nexgile_member\" \"olivia_acme_test2\" {\n  email   = \"olivia@acme.test2\"\n  role    = \"viewer\"\n  ends_on = \"2027-01-31\"\n}\n",
			`resource "nexgile_member" "new_acme_test"`,
		},
		"group.tf":           {`resource "nexgile_group" "sales"`, `resource "nexgile_group" "sales_2"`, `people = ["u9", nexgile_member.olivia_acme_test.user_id]`, `description = "$${no}"`},
		"budget.tf":          {"resource \"nexgile_budget\" \"person_all_month\" {\n  scope      = \"person\"\n  user_id    = nexgile_member.olivia_acme_test2.user_id\n  period     = \"month\"\n  amount_usd = 50\n}\n"},
		"environment.tf":     {"repository_id = data.nexgile_repository.acme_shop_demo.id", `repository_id  = "r2"`},
		"repository.tf":      {"data \"nexgile_repository\" \"acme_shop_demo\" {\n  full_name = \"acme/shop-demo\"\n}"},
		"secret.tf":          {"# value: the platform gives it to nobody. Write it here, or as value_wo, to set it anew."},
		"comment_command.tf": {"resource \"nexgile_comment_command\" \"acme_shop_demo\" {\n  repository = \"acme/shop-demo\"\n  is_on      = true\n  budget_usd = 2.5\n  # Not set: acts_for.\n}\n", `id    = "r2"`, `id    = "r3"`},
		"guests.tf":          {`to = nexgile_guests.this`, `id = "org"`},
	} {
		text := textOf(written, name)
		for _, w := range want {
			if !strings.Contains(text, w) {
				t.Errorf("%s has no\n%s\nbut\n%s", name, w, text)
			}
		}
	}
	if all := textOf(written, "member.tf"); strings.Contains(all, "late@") {
		t.Error("an invitation that ended is in the files")
	}
	again, _, _ := Make(context.Background(), organisation(t), Options{URL: "https://app.example.com", Org: "acme-dev", Version: "1.2.3"})
	if !slices.Equal(written, again) {
		t.Error("the same organisation gives other files")
	}
}

// For another organisation the files make everything, take nothing over, and leave out what only a person does there.
func TestTheFilesForAnotherOrganisation(t *testing.T) {
	m := organisation(t)
	m.items["organization"] = items(t, `[{"id":"org","value":{"name":"Acme","slug":"acme-dev"},"about":{}}]`)
	m.items["git-connections"] = items(t, `[{"id":"c1","value":{"provider":"github","baseUrl":"https://github.com","label":"acme"},"about":{}},{"id":"c2","value":{"provider":"gitlab","baseUrl":"https://git.acme.test","label":"ours"},"about":{}}]`)
	written, notRead, err := Make(context.Background(), m, Options{URL: "https://app.example.com", Org: "acme-dev", For: "acme-two", Version: "1.2.3"})
	if err != nil {
		t.Fatal(err)
	}
	if len(notRead) != 1 || notRead[0].Kind != "git-connections" || !strings.Contains(notRead[0].Why, "installs the GitHub app") {
		t.Error(notRead)
	}
	for _, f := range written {
		if strings.Contains(f.Text, "import {") || strings.Contains(f.Text, `"acme-dev"`) {
			t.Errorf("%s takes something over, or is of the first organisation:\n%s", f.Name, f.Text)
		}
	}
	for name, want := range map[string]string{
		"provider.tf":       `organization = "acme-two"`,
		"member.tf":         "role            = \"owner\"\n  studio_approver = true\n  # Owners are made on the page Members.",
		"group.tf":          `people = ["u9", nexgile_member.olivia_acme_test.user_id]`,
		"organization.tf":   "name = \"Acme\"\n  # slug: every organisation has its own.",
		"git_connection.tf": `resource "nexgile_git_connection" "ours"`,
	} {
		if text := textOf(written, name); !strings.Contains(text, want) || strings.Contains(text, `"github"`) {
			t.Errorf("%s has no\n%s\nbut\n%s", name, want, text)
		}
	}
}

// The version of the files is one that the tools can take: one before a release only when it is named exactly.
func TestVersionOfTheFiles(t *testing.T) {
	for version, want := range map[string]string{"1.2.3": `version = "~> 1.2.3"`, "1.3.0-rc.1": `version = "= 1.3.0-rc.1"`, "dev": "", "": ""} {
		text := head(Options{Version: version})
		if want == "" && strings.Contains(text, "version") || !strings.Contains(text, want) {
			t.Errorf("%q: %s", version, text)
		}
	}
}

func TestOnlySome(t *testing.T) {
	ctx := context.Background()
	names := func(o Options) []string {
		written, _, err := Make(ctx, organisation(t), o)
		if err != nil {
			t.Fatal(err)
		}
		out := []string{}
		for _, f := range written {
			out = append(out, f.Name)
		}
		return out
	}
	if got := names(Options{Only: []string{"nexgile_budget", "groups"}}); !slices.Equal(got, []string{"provider.tf", "budget.tf", "group.tf"}) {
		t.Error(got)
	}
	if got := names(Options{Only: []string{"members"}}); !slices.Equal(got, []string{"provider.tf", "member.tf"}) {
		t.Error(got)
	}
	if got := names(Options{Managed: true}); !slices.Equal(got, []string{"provider.tf", "budget.tf", "member.tf"}) {
		t.Error(got)
	}
	if _, _, err := Make(ctx, organisation(t), Options{Only: []string{"budget", "bugdet", "repositories"}}); err == nil || err.Error() != "there is no resource bugdet, repositories" {
		t.Error(err)
	}
	if _, notRead, _ := Make(ctx, organisation(t), Options{Only: []string{"network-systems"}}); len(notRead) != 1 {
		t.Error("nobody is told that this part is off")
	}
}

func run(t *testing.T, m *made, args ...string) (int, string, string) {
	t.Helper()
	var out, errs bytes.Buffer
	env := map[string]string{"NEXGILE_URL": "https://app.example.com/", "NEXGILE_ORG": "acme-dev", "NEXGILE_TOKEN": "a-token"}
	code := Run(context.Background(), args, Env{Get: func(n string) string { return env[n] }, Out: &out, Err: &errs, Version: "1.2.3", Ask: func(_, _, _, _ string) (Platform, error) { return m, nil }})
	return code, out.String(), errs.String()
}

func TestNoLineIsLongerThanSixty(t *testing.T) {
	dir := t.TempDir()
	m := organisation(t)
	m.fails["secrets"] = &api.Refusal{Status: 403, Message: "The token may not do this, and here is a long sentence about it.", Details: map[string]any{"requiredScopes": []any{"settings_security:read"}}}
	check := func(text string) {
		for _, line := range strings.Split(text, "\n") {
			if len([]rune(line)) > 60 && strings.Contains(line, " ") && !strings.Contains(line, dir) {
				t.Errorf("%d: %s", len([]rune(line)), line)
			}
			if strings.Contains(line, "\x1b") {
				t.Errorf("a colour in %q", line)
			}
		}
	}
	code, out, errs := run(t, m, "--dir", filepath.Join(dir, "x"))
	if code != 0 || !strings.Contains(errs, "Not read: secrets.") || !strings.Contains(errs, "settings_security:read") {
		t.Error(code, out, errs)
	}
	check(out)
	check(errs)
	for _, args := range [][]string{{"--help"}, {"--nonsense"}, {"extra"}, {"--only", "nothing"}, {"--dir", ""}} {
		code, out, errs := run(t, m, args...)
		if want := map[bool]int{true: 0, false: 2}[args[0] == "--help"]; code != want {
			t.Errorf("%v: %d", args, code)
		}
		check(out)
		check(errs)
	}
}

func TestJSON(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "a folder", "für alle")
	code, out, errs := run(t, organisation(t), "--json", "--dir", dir)
	var report Report
	if err := json.Unmarshal([]byte(out), &report); err != nil || code != 0 || errs != "" || !report.OK || report.Dir != dir || len(report.Files) < 9 {
		t.Fatal(err, code, errs, out)
	}
	for _, args := range [][]string{{"--json", "--nonsense"}, {"--json", "--only", "nothing"}} {
		code, out, errs = run(t, organisation(t), args...)
		if err := json.Unmarshal([]byte(out), &report); err != nil || code != 2 || errs != "" || report.OK || report.Error == "" {
			t.Error(err, code, errs, out)
		}
	}
	m := organisation(t)
	m.fails[""] = errors.New("no answer from https://app.example.com")
	if code, out, _ = run(t, m, "--json", "--dir", dir); code != 1 || !strings.Contains(out, "no answer from") || !strings.Contains(out, `"notRead": []`) {
		t.Error(code, out)
	}
}

func TestFilesThatAreThere(t *testing.T) {
	dir := t.TempDir()
	if code, out, errs := run(t, organisation(t), "--dir", dir); code != 0 {
		t.Fatal(out, errs)
	}
	// the same again is no reason to stop
	if code, _, errs := run(t, organisation(t), "--dir", dir); code != 0 {
		t.Fatal(errs)
	}
	mine := filepath.Join(dir, "budget.tf")
	if err := os.WriteFile(mine, []byte("# mine\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	_ = os.Remove(filepath.Join(dir, "group.tf"))
	code, _, errs := run(t, organisation(t), "--dir", dir)
	if is, _ := os.ReadFile(mine); code != 1 || string(is) != "# mine\n" || !strings.Contains(errs, "budget.tf") {
		t.Fatal(code, errs)
	}
	if _, err := os.Stat(filepath.Join(dir, "group.tf")); err == nil {
		t.Fatal("it wrote some of the files")
	}
	if code, _, errs := run(t, organisation(t), "--dir", dir, "--force"); code != 0 {
		t.Fatal(errs)
	}
	if is, _ := os.ReadFile(mine); string(is) == "# mine\n" {
		t.Fatal("--force did not write")
	}
	left, _ := filepath.Glob(filepath.Join(dir, ".*"))
	if len(left) > 0 {
		t.Fatal("files are left over:", left)
	}
	// the folder is a file, or a link to a folder
	if code, _, errs := run(t, organisation(t), "--dir", mine); code != 1 || errs == "" {
		t.Fatal(code, errs)
	}
	link := filepath.Join(t.TempDir(), "link")
	if err := os.Symlink(dir, link); err == nil {
		if code, _, errs := run(t, organisation(t), "--dir", link); code != 0 {
			t.Fatal(errs)
		}
	}
}

// What the plan of the organisation has not, or the token may not read, is named; the rest is written. A token that has ended or a platform that is away stops it.
func TestOnePartCannotBeRead(t *testing.T) {
	for status, goesOn := range map[int]bool{402: true, 403: true, 404: true, 401: false, 429: false, 503: false} {
		m := organisation(t)
		m.fails["company-domain"] = &api.Refusal{Status: status, Message: "The plan of the organisation has it not."}
		dir := filepath.Join(t.TempDir(), "x")
		code, out, errs := run(t, m, "--json", "--dir", dir)
		var report Report
		if err := json.Unmarshal([]byte(out), &report); err != nil {
			t.Fatal(err, out, errs)
		}
		_, notThere := os.Stat(filepath.Join(dir, "group.tf"))
		if goesOn && (code != 0 || notThere != nil || len(report.NotRead) != 1 || report.NotRead[0].Kind != "company-domain") {
			t.Errorf("%d: %d %s", status, code, out)
		}
		if !goesOn && (code != 1 || notThere == nil || !strings.Contains(report.Error, "company-domain")) {
			t.Errorf("%d: %d %s", status, code, out)
		}
	}
}

func TestNothingCouldBeRead(t *testing.T) {
	m := organisation(t)
	for _, k := range kinds.All() {
		m.fails[k.Kind] = &api.Refusal{Status: 403, Message: "The token may not."}
	}
	dir := filepath.Join(t.TempDir(), "x")
	if code, _, errs := run(t, m, "--dir", dir); code != 1 || !strings.Contains(errs, "Nothing could be read") {
		t.Fatal(code, errs)
	}
	if _, err := os.Stat(dir); err == nil {
		t.Fatal("it made the folder")
	}
}

type closed struct{}

func (closed) Write([]byte) (int, error) { return 0, os.ErrClosed }

func TestAPipeThatIsClosed(t *testing.T) {
	env := map[string]string{"NEXGILE_URL": "https://app.example.com", "NEXGILE_ORG": "acme-dev", "NEXGILE_TOKEN": "a-token"}
	for _, args := range [][]string{{"--dir", t.TempDir()}, {"--json", "--dir", t.TempDir()}} {
		if code := Run(context.Background(), args, Env{Get: func(n string) string { return env[n] }, Out: closed{}, Err: closed{}, Ask: func(_, _, _, _ string) (Platform, error) { return organisation(t), nil }}); code != 1 {
			t.Errorf("%v: %d", args, code)
		}
	}
}

func TestWhatIsMissing(t *testing.T) {
	full := map[string]string{"NEXGILE_URL": "https://app.example.com", "NEXGILE_ORG": "acme-dev", "NEXGILE_TOKEN": "a-token"}
	for name := range full {
		var errs bytes.Buffer
		code := Run(context.Background(), nil, Env{Get: func(n string) string {
			if n == name {
				return ""
			}
			return full[n]
		}, Out: &errs, Err: &errs, Ask: func(_, _, _, _ string) (Platform, error) { t.Fatal("it asked"); return nil, nil }})
		if code != 2 || !strings.Contains(errs.String(), name) {
			t.Errorf("%s: %d %s", name, code, errs.String())
		}
	}
}
