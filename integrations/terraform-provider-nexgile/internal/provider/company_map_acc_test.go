package provider

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// terraformOfTheGuide is what docs/cloud/company-map-as-code.md says: first the folder of the map, then how to take over what is there.
func terraformOfTheGuide(t *testing.T, which int) string {
	t.Helper()
	guide, err := os.ReadFile("../../../../docs/cloud/company-map-as-code.md")
	if err != nil {
		t.Fatal(err)
	}
	parts := strings.Split(string(guide), "```terraform\n")
	if len(parts) != 3 {
		t.Fatal("the guide has other files of Terraform now")
	}
	files, _, _ := strings.Cut(parts[which+1], "```\n")
	return files
}

// TestAccCompanyMap: a folder of files is the map. What it says waits for people, a plan is empty as long as nobody approved something else, and what counts goes only when a person says so.
func TestAccCompanyMap(t *testing.T) {
	theWorld(t)
	p := newPlace(t, "map")
	shop := byHand(t, "source", map[string]any{"name": "Accshop"})["key"].(string)
	about := "source: { kind: person, ref: Sales }\nowner: role:head-of-sales\nvalid: { from: 2026-01-01, until: null }\n"
	entry := func(path, text string) {
		t.Helper()
		if err := os.MkdirAll(filepath.Join(p.dir, "map/ontology", filepath.Dir(path)), 0o755); err != nil {
			t.Fatal(err)
		}
		p.write("map/ontology/"+path, text+about)
	}
	p.write("main.tf", needs+terraformOfTheGuide(t, 0))
	entry("objects/acc-invoice.yaml", "id: acc-invoice\ntitle: Invoice\ndescription: What a customer has to pay.\ntable: sales.invoice\nkey: [number]\nfields:\n  number: { type: string, title: Number }\n  amount: { type: string, format: decimal, currency: EUR, title: Amount, agents_may: [show, add_up] }\n  day: { type: string, format: date, title: Day, agents_may: [show, group] }\nquestions: { connection: "+shop+", rows: [{ who: role:sales, all: true }] }\n")
	entry("numbers/acc-turnover.yaml", "id: acc-turnover\ntitle: Turnover\ndescription: The sum of all invoices.\nobject: acc-invoice\nformula: sum(amount)\nunit: EUR\nday: day\n")
	entry("words/acc-revenue.yaml", "id: acc-revenue\ntitle: Revenue\ndescription: What people call the turnover.\nstands_for: { number: acc-turnover }\n")
	entry("words/acc-backlog.yaml", "id: acc-backlog\ntitle: Backlog\ndescription: Orders that are not delivered yet.\n")
	apply := func() string { t.Helper(); return p.good(0, "apply", "-no-color", "-auto-approve") }
	plan := func(want int) string { t.Helper(); return p.good(want, "plan", "-no-color", "-detailed-exitcode") }
	is := func(key string, more map[string]any, want string) {
		t.Helper()
		now := byHand(t, "mapEntry", with(map[string]any{"key": key}, more))
		if text := fmt.Sprint(now["state"], now["title"], now["counts"], now["leaving"], now["waits"]); text != want {
			t.Fatalf("%s is %s, and should be %s", key, text, want)
		}
	}
	if out := apply(); !strings.Contains(out, "4 added") {
		t.Fatal(out)
	}
	plan(0)
	is("number/acc-turnover", nil, "draftTurnoverfalse false 0")

	// somebody approves it: that is no change for the files
	is("word/acc-backlog", map[string]any{"decision": "approve"}, "approvedBacklogtrue false 0")
	plan(0)

	// the files say something else: it waits beside what counts, and the files are as they should be
	entry("words/acc-backlog.yaml", "id: acc-backlog\ntitle: Backlog of orders\ndescription: Orders that are not delivered yet.\n")
	if out := plan(2); !strings.Contains(out, "0 to add, 1 to change, 0 to destroy") {
		t.Fatal(out)
	}
	apply()
	is("word/acc-backlog", nil, "approvedBacklogtrue false 1")
	plan(0)

	// a person writes something else, and as soon as it counts the files are behind
	is("word/acc-revenue", map[string]any{"title": "Sales"}, "draftSalesfalse false 0")
	plan(0)
	is("word/acc-backlog", map[string]any{"title": "Open orders"}, "draftOpen orderstrue false 1")
	plan(0)
	is("word/acc-backlog", map[string]any{"decision": "approve"}, "approvedOpen orderstrue false 1")
	plan(0) // what the files said still waits for somebody
	byHand(t, "mapEntry", map[string]any{"key": "word/acc-backlog", "turnDown": true})
	if out := plan(2); !strings.Contains(out, "Open orders") || !strings.Contains(out, "0 to add, 1 to change, 0 to destroy") {
		t.Fatal(out)
	}
	// exactly this was refused
	if out := p.good(1, "apply", "-no-color", "-auto-approve"); !strings.Contains(strings.Join(strings.Fields(out), " "), "Somebody said no to exactly this text") {
		t.Fatal(out)
	}
	entry("words/acc-backlog.yaml", "id: acc-backlog\ntitle: Open orders\ndescription: Orders that are not delivered yet.\n")
	apply()
	is("word/acc-backlog", nil, "approvedOpen orderstrue false 0")
	plan(0)

	// a mistake names the field, and nothing changes
	entry("words/acc-wrong.yaml", "id: acc-wrong\ntitle: Wrong\ndescription: It names a number that nobody has.\nstands_for: { number: nowhere }\n")
	if out := p.good(1, "apply", "-no-color", "-auto-approve"); !strings.Contains(strings.Join(strings.Fields(out), " "), `content.stands_for.number: The map has no number "nowhere"`) {
		t.Fatal(out)
	}
	_ = os.Remove(filepath.Join(p.dir, "map/ontology/words/acc-wrong.yaml"))

	// a folder that starts with what the map gave out: everything is taken over, and nothing of it changes
	entry("words/acc-revenue.yaml", "id: acc-revenue\ntitle: Sales\ndescription: What people call the turnover.\nstands_for: { number: acc-turnover }\n")
	apply()
	other := newPlace(t, "map-again")
	if err := os.CopyFS(filepath.Join(other.dir, "map"), os.DirFS(filepath.Join(p.dir, "map"))); err != nil {
		t.Fatal(err)
	}
	other.write("main.tf", needs+terraformOfTheGuide(t, 0))
	other.write("import.tf", terraformOfTheGuide(t, 1))
	if out := other.good(0, "apply", "-no-color", "-auto-approve"); !strings.Contains(out, "4 imported, 0 added, 0 changed, 0 destroyed") {
		t.Fatal(out)
	}
	if err := os.Remove(filepath.Join(other.dir, "import.tf")); err != nil {
		t.Fatal(err)
	}
	other.good(0, "plan", "-no-color", "-detailed-exitcode")
	plan(0)

	// the files go: what nobody approved is out, what a person wrote stays, and what counts waits for a person
	p.good(0, "destroy", "-no-color", "-auto-approve")
	is("object/acc-invoice", nil, "removedInvoicefalse false 0")
	is("word/acc-revenue", nil, "draftSalesfalse false 0")
	is("word/acc-backlog", nil, "approvedOpen orderstrue true 0")
	is("word/acc-backlog", map[string]any{"decision": "take_out"}, "removedOpen ordersfalse false 0")
}
