package provider

import (
	"fmt"
	"strings"
	"testing"

	"github.com/hashicorp/terraform-plugin-framework/diag"

	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/api"
	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/kinds"
)

func named(names ...string) []*api.Item {
	out := make([]*api.Item, len(names))
	for i, name := range names {
		out[i] = &api.Item{ID: fmt.Sprintf("id-%d", i), Value: map[string]any{"name": name}}
	}
	return out
}

// A name in a file is one setting, in whatever letters. Where it is none or several, the words say what there is.
func TestFindingByName(t *testing.T) {
	k := kinds.Of("groups")
	for _, c := range []struct {
		names []string
		name  string
		want  string
		wrong string
	}{
		{[]string{"Shop", "Office"}, "office", "id-1", ""},
		{[]string{"Shop", "Office"}, "Cellar", "", `there is none with name = "Cellar". There are: Office, Shop`},
		{nil, "Cellar", "", `there is none with name = "Cellar"`},
		{[]string{"Shop", "Office", "SHOP"}, "shop", "", `several have name = "shop". Give the id of one: id-0, id-2`},
	} {
		item, err := byName(k, named(c.names...), c.name)
		if (err == nil) != (c.wrong == "") || (err != nil && err.Error() != c.wrong) || (err == nil && item.ID != c.want) {
			t.Errorf("%q in %q: %v, %v", c.name, c.names, item, err)
		}
	}
	many := make([]string, 23)
	for i := range many {
		many[i] = fmt.Sprintf("Group %02d", i)
	}
	if _, err := byName(k, named(many...), "Shop"); !strings.HasSuffix(err.Error(), "Group 18, Group 19 and 3 more") {
		t.Error(err)
	}
}

func TestNamesOfAll(t *testing.T) {
	var diags diag.Diagnostics
	all, ids := namesOf(kinds.Of("groups"), named("Shop", "Office", "Shop"), &diags)
	if len(all) != 3 || len(ids) != 1 || ids["Office"] != "id-1" {
		t.Errorf("%v %v", all, ids)
	}
	if diags.WarningsCount() != 1 || !strings.Contains(diags[0].Detail(), `"Shop"`) {
		t.Error(diags)
	}
}
