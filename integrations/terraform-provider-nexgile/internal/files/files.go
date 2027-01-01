package files

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"

	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/api"
	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/kinds"
)

// Platform is what is asked.
type Platform interface {
	Kinds(context.Context) ([]api.KindInfo, error)
	List(context.Context, string) ([]*api.Item, error)
}

// Written is one file.
type Written struct {
	Name string `json:"file"`
	Text string `json:"-"`
	// Count is how many settings it has.
	Count int `json:"settings"`
}

// NotRead is a kind that could not be read, and why.
type NotRead struct {
	Kind string `json:"kind"`
	Why  string `json:"why"`
}

// Options say what is written.
type Options struct {
	// Only these kinds, by the name of the resource or of the kind. Empty: all.
	Only []string
	// Managed: only what a token keeps in code already.
	Managed bool
	URL     string
	Org     string
	// For is another organisation that the files are for: they make everything there, and take nothing over.
	For     string
	Version string
}

type entry struct {
	kind  *kinds.Kind
	item  *api.Item
	label string
	// of people: their address, and whether they are only invited
	email string
}

const (
	members      = "members"
	invitations  = "invitations"
	repositories = "repositories"
)

// nameOf is the name of the file and of the resource of a kind, without `nexgile_`.
func nameOf(k *kinds.Kind) string {
	if k.Kind == invitations {
		return kinds.Of(members).Name
	}
	return k.Name
}

func wanted(only []string) ([]*kinds.Kind, error) {
	out := []*kinds.Kind{}
	unknown := slices.Clone(only)
	for _, k := range kinds.All() {
		if !k.CanMake() && !k.CanChange() {
			continue
		}
		is := func(name string) bool {
			name = strings.TrimPrefix(name, "nexgile_")
			return name == k.Kind || name == nameOf(k) || (k.Kind == invitations && name == members)
		}
		if len(only) == 0 || slices.ContainsFunc(only, is) {
			out = append(out, k)
		}
		unknown = slices.DeleteFunc(unknown, is)
	}
	if len(unknown) > 0 {
		return nil, fmt.Errorf("there is no resource %s", strings.Join(unknown, ", "))
	}
	return out, nil
}

// Make reads the organisation and gives the files. Of a kind that the token may not read it says so and goes on.
func Make(ctx context.Context, p Platform, o Options) ([]Written, []NotRead, error) {
	want, err := wanted(o.Only)
	if err != nil {
		return nil, nil, err
	}
	infos, err := p.Kinds(ctx)
	if err != nil {
		return nil, nil, err
	}
	isOn := map[string]bool{}
	for _, info := range infos {
		isOn[info.Kind] = info.IsOn
	}
	notRead := []NotRead{}
	entries := []*entry{}
	for _, k := range want {
		if !isOn[k.Kind] {
			if len(o.Only) > 0 {
				notRead = append(notRead, NotRead{k.Kind, "The organisation has this part of the platform not switched on."})
			}
			continue
		}
		items, err := p.List(ctx, k.Kind)
		if err != nil {
			var r *api.Refusal
			// a part of the platform that this token, or the plan of this organisation, has not: the rest is written. Everything else would go wrong for all of them
			if !errors.As(err, &r) || r.Status == http.StatusUnauthorized || r.Status == http.StatusTooManyRequests || r.Status >= http.StatusInternalServerError {
				return nil, nil, fmt.Errorf("%s: %w", k.Kind, err)
			}
			notRead = append(notRead, NotRead{k.Kind, err.Error()})
			continue
		}
		for _, item := range items {
			if o.Managed && item.ManagedByCode == nil {
				continue
			}
			if gone, _ := item.About["isExpired"].(bool); gone && k.Kind == invitations {
				continue
			}
			entries = append(entries, &entry{kind: k, item: item, email: emailOf(k, item)})
		}
	}
	name(entries)

	refs, repos := expressions(ctx, p, entries, isOn[repositories])
	texts := map[string][]string{}
	order := []string{}
	for _, e := range entries {
		if o.For != "" && e.kind.Kind == "git-connections" && e.item.Value["provider"] == "github" {
			notRead = append(notRead, NotRead{e.kind.Kind, "A person installs the GitHub app in the other organisation. Until then it sees no repository of " + e.is() + "."})
			continue
		}
		text, err := e.text(entries, refs, o.For != "")
		if err != nil {
			return nil, nil, fmt.Errorf("%s %s: %w", e.kind.Kind, e.item.ID, err)
		}
		file := nameOf(e.kind)
		if texts[file] == nil {
			order = append(order, file)
		}
		texts[file] = append(texts[file], text)
	}
	out := []Written{{Name: "provider.tf", Text: Pretty(head(o))}}
	for _, file := range order {
		out = append(out, Written{Name: file + ".tf", Text: Pretty(strings.Join(texts[file], "\n")), Count: len(texts[file])})
	}
	if blocks := repos(); len(blocks) > 0 {
		out = append(out, Written{Name: "repository.tf", Text: Pretty("# Repositories come from the Git server. The files only name them.\n" + strings.Join(blocks, "\n")), Count: len(blocks)})
	}
	return out, notRead, nil
}

func head(o Options) string {
	version := ""
	if o.Version != "" && o.Version != "dev" {
		// one before a release is taken only when it is named exactly
		of := "~> "
		if strings.Contains(o.Version, "-") {
			of = "= "
		}
		version = "      version = " + Text(of+o.Version) + "\n"
	}
	org := o.Org
	if o.For != "" {
		org = o.For
	}
	return "terraform {\n  required_providers {\n    nexgile = {\n      source = " + Text("nexgile-technologies-pvt-ltd/nexgile") + "\n" + version + "    }\n  }\n}\n\n" +
		Block(`provider "nexgile"`, []Attribute{{"url", Text(o.URL)}, {"organization", Text(org)}}, "The token comes from NEXGILE_TOKEN in the environment.")
}

func emailOf(k *kinds.Kind, item *api.Item) string {
	is := ""
	switch k.Kind {
	case members:
		is, _ = item.About["email"].(string)
	case invitations:
		is, _ = item.Value["email"].(string)
	}
	return is
}

// nameIn is what people know a setting by, and empty for one without a name.
func nameIn(k *kinds.Kind, item *api.Item) string {
	if k.Key == nil {
		return ""
	}
	if of := k.Key.OfAbout(); of != "" {
		is, _ := item.About[of].(string)
		return is
	}
	is, _ := item.Value[k.Key.From].(string)
	return is
}

// name gives every setting a label that no other one of its sort has, the same one each time.
func name(entries []*entry) {
	slices.SortStableFunc(entries, func(a, b *entry) int {
		if of := strings.Compare(nameOf(a.kind), nameOf(b.kind)); of != 0 {
			return of
		}
		if is := strings.Compare(a.is(), b.is()); is != 0 {
			return is
		}
		return strings.Compare(a.item.ID, b.item.ID)
	})
	used := map[string]bool{}
	for _, e := range entries {
		label := "this"
		if !e.kind.One {
			label = Label(e.is())
		}
		at := label
		for n := 2; used[nameOf(e.kind)+"."+at]; n++ {
			at = fmt.Sprintf("%s_%d", label, n)
		}
		used[nameOf(e.kind)+"."+at] = true
		e.label = at
	}
}

// is what the label is made of.
func (e *entry) is() string {
	if e.email != "" {
		return e.email
	}
	if name := nameIn(e.kind, e.item); name != "" {
		return name
	}
	// without a name: what tells it from the others, such as `person all month`
	words := []string{}
	for _, f := range e.kind.Fields {
		if is, ok := e.item.Value[f.Name].(string); ok && (len(f.Enum) > 0 || f.Name == "name" || strings.HasSuffix(f.Name, "Entry")) && len(words) < 3 {
			words = append(words, is)
		}
	}
	if len(words) == 0 {
		return e.kind.Name
	}
	return strings.Join(words, " ")
}

func expressions(ctx context.Context, p Platform, entries []*entry, hasRepositories bool) (Refs, func() []string) {
	byID := map[string]string{}
	for _, e := range entries {
		attribute := ".id"
		if e.kind.Kind == members {
			attribute = ".user_id"
		}
		if e.kind.Kind != invitations {
			byID[e.kind.Kind+"/"+e.item.ID] = "nexgile_" + nameOf(e.kind) + "." + e.label + attribute
		}
	}
	var repos map[string]string
	labels := map[string]string{}
	refs := func(kind, id string) string {
		if kind != repositories {
			return byID[kind+"/"+id]
		}
		if repos == nil {
			repos = map[string]string{}
			if hasRepositories {
				if items, err := p.List(ctx, repositories); err == nil {
					names := map[string]int{}
					for _, item := range items {
						names[nameIn(kinds.Of(repositories), item)]++
					}
					for _, item := range items {
						// one name on two servers does not say which it is
						if name := nameIn(kinds.Of(repositories), item); names[name] == 1 {
							repos[item.ID] = name
						}
					}
				}
			}
		}
		name := repos[id]
		if name == "" {
			return ""
		}
		if labels[name] == "" {
			label := Label(name)
			for n := 2; slices.Contains(values(labels), label); n++ {
				label = fmt.Sprintf("%s_%d", Label(name), n)
			}
			labels[name] = label
		}
		return "data.nexgile_repository." + labels[name] + ".id"
	}
	return refs, func() []string {
		out := []string{}
		for name, label := range labels {
			out = append(out, Block(`data "nexgile_repository" "`+label+`"`, []Attribute{{"full_name", Text(name)}}))
		}
		slices.Sort(out)
		return out
	}
}

func values(of map[string]string) []string {
	out := []string{}
	for _, v := range of {
		out = append(out, v)
	}
	return out
}

func (e *entry) text(all []*entry, refs Refs, isForAnother bool) (string, error) {
	id := e.item.ID
	var attributes []Attribute
	comments := []string{}
	if e.email != "" {
		id = strings.ToLower(e.email)
		attributes = []Attribute{{"email", Text(e.email)}}
		role, _ := e.item.Value["role"].(string)
		attributes = append(attributes, Attribute{"role", Text(role)})
		if isForAnother && role == "owner" {
			comments = append(comments, "Owners are made on the page Members. Who is none yet in the other organisation: make them one there first, or write admin here.")
		}
		if day, _ := e.item.Value["endsOn"].(string); day != "" {
			attributes = append(attributes, Attribute{"ends_on", Text(day)})
		}
		for _, f := range e.kind.Fields {
			if is, _ := e.item.Value[f.Name].(bool); is {
				attributes = append(attributes, Attribute{f.As, "true"})
			}
		}
	} else {
		var err error
		if attributes, err = Attributes(e.kind, e.item.Value, refs); err != nil {
			return "", err
		}
		if !e.kind.CanMake() && !e.kind.One {
			attributes = append(which(e, all), slices.DeleteFunc(attributes, func(a Attribute) bool { return a.As == e.kind.Key.As })...)
		}
		if isForAnother && e.kind.Kind == "organization" {
			attributes = slices.DeleteFunc(attributes, func(a Attribute) bool { return a.As == "slug" })
			comments = append(comments, "slug: every organisation has its own.")
		}
		unset := []string{}
		for _, f := range e.kind.Fields {
			if is, found := e.item.Value[f.Name]; !e.kind.CanMake() && f.Nullable && found && is == nil {
				unset = append(unset, f.As)
			}
			if f.Secret {
				comments = append(comments, fmt.Sprintf("%s: the platform gives it to nobody. Write it here, or as %s_wo, to set it anew.", f.As, f.As))
			}
		}
		if len(unset) > 0 {
			comments = append(comments, "Not set: "+strings.Join(unset, ", ")+".")
		}
	}
	resource := "nexgile_" + nameOf(e.kind)
	block := Block(fmt.Sprintf("resource %q %q", resource, e.label), attributes, comments...)
	if isForAnother {
		return block, nil
	}
	return Block("import", []Attribute{{"to", resource + "." + e.label}, {"id", Text(id)}}) + "\n" + block, nil
}

// which says of a setting that is there from the start which one it is: by its name, or by its id when several have that name.
func which(e *entry, all []*entry) []Attribute {
	is := nameIn(e.kind, e.item)
	same := 0
	for _, other := range all {
		if other.kind == e.kind && strings.EqualFold(nameIn(other.kind, other.item), is) {
			same++
		}
	}
	name := Attribute{e.kind.Key.As, Text(is)}
	if is != "" && same == 1 {
		return []Attribute{name}
	}
	if e.kind.Key.OfAbout() == "" {
		return []Attribute{{"id", Text(e.item.ID)}, name}
	}
	return []Attribute{{"id", Text(e.item.ID)}}
}
