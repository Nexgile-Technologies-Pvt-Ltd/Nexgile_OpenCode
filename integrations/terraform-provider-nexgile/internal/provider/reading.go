package provider

import (
	"context"
	"fmt"
	"strings"

	"github.com/hashicorp/terraform-plugin-framework/datasource"
	"github.com/hashicorp/terraform-plugin-framework/datasource/schema"
	"github.com/hashicorp/terraform-plugin-framework/diag"
	"github.com/hashicorp/terraform-plugin-framework/types"
	"github.com/hashicorp/terraform-plugin-go/tftypes"

	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/api"
	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/kinds"
	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/shape"
)

// Attributes that only a data source has.
const (
	attrDetails = "details"
	attrOrg     = "organization_id"
	attrPerson  = "user_id"
	attrIDs     = "ids"
	attrAll     = "all"
)

// one reads one setting, whoever made it.
type one struct {
	kind   *kinds.Kind
	client *api.Client
}

// several reads the names and ids of all of a kind.
type several struct {
	kind   *kinds.Kind
	client *api.Client
}

var (
	_ datasource.DataSourceWithConfigure      = &one{}
	_ datasource.DataSourceWithValidateConfig = &one{}
	_ datasource.DataSourceWithConfigure      = &several{}
)

// PluralOf is how the data source of all of a kind is called.
func pluralOf(k *kinds.Kind) string { return strings.ReplaceAll(k.Kind, "-", "_") }

// isPerson: the resource of the same name has the id of the person as `user_id`, and its `id` is the address.
func (d *one) isPerson() bool { return d.kind.Kind == "members" }

func (d *one) Metadata(_ context.Context, _ datasource.MetadataRequest, resp *datasource.MetadataResponse) {
	resp.TypeName = "nexgile_" + d.kind.Name
}

func (d *one) Schema(_ context.Context, _ datasource.SchemaRequest, resp *datasource.SchemaResponse) {
	out := reading(d.kind.Fields)
	id := schema.StringAttribute{Computed: true, MarkdownDescription: kinds.Beside("id")}
	if !d.kind.One {
		id.Optional = true
		if key := d.kind.Key; key != nil {
			id.MarkdownDescription = kinds.Beside("idOrKey", "key", key.As)
			out[key.As] = schema.StringAttribute{Optional: true, Computed: true, MarkdownDescription: kinds.Beside("key")}
		} else {
			id.Required, id.Optional, id.Computed = true, false, false
		}
	}
	out[attrID] = id
	out[attrDetails] = schema.DynamicAttribute{Computed: true, MarkdownDescription: kinds.Beside("details")}
	if d.isPerson() {
		out[attrPerson] = schema.StringAttribute{Computed: true, MarkdownDescription: kinds.Beside("person")}
	}
	if d.kind.One {
		out[attrOrg] = schema.StringAttribute{Computed: true, MarkdownDescription: kinds.Beside("organization")}
	}
	resp.Schema = schema.Schema{MarkdownDescription: d.kind.Title + ", as it is now.", Attributes: out}
}

func (d *one) Configure(_ context.Context, req datasource.ConfigureRequest, _ *datasource.ConfigureResponse) {
	if c, ok := req.ProviderData.(*api.Client); ok {
		d.client = c
	}
}

func (d *one) ValidateConfig(_ context.Context, req datasource.ValidateConfigRequest, resp *datasource.ValidateConfigResponse) {
	config := rowOf(req.Config.Raw)
	if d.kind.One || d.kind.Key == nil {
		return
	}
	if config.has(attrID) == config.has(d.kind.Key.As) {
		resp.Diagnostics.AddError("Which one?", fmt.Sprintf("nexgile_%s needs `%s` or `id`, and not both.", d.kind.Name, d.kind.Key.As))
	}
}

func (d *one) Read(ctx context.Context, req datasource.ReadRequest, resp *datasource.ReadResponse) {
	config := rowOf(req.Config.Raw)
	name := ""
	if d.kind.Key != nil {
		name = config.text(d.kind.Key.As)
	}
	item, err := (&setting{kind: d.kind, client: d.client}).find(ctx, config.text(attrID), name)
	if err != nil {
		refusal(&resp.Diagnostics, d.kind, err, "It could not be read")
		return
	}
	out := row{}
	for _, f := range readable(d.kind.Fields) {
		if out[f.As], err = shape.DecodeField(f, item.Value); err != nil {
			resp.Diagnostics.AddError("The answer of the platform", err.Error())
			return
		}
	}
	out[attrID] = text(item.ID)
	if key := d.kind.Key; key != nil && !d.kind.One {
		// a data source has to keep what it was asked for
		out[key.As] = text(nameOf(d.kind, item))
		if name != "" {
			out[key.As] = text(name)
		}
	}
	if d.isPerson() {
		out[attrPerson] = text(item.ID)
	}
	if d.kind.One {
		org, err := d.client.Org(ctx)
		if err != nil {
			refusal(&resp.Diagnostics, d.kind, err, "It could not be read")
			return
		}
		out[attrOrg] = text(org)
	}
	out[attrDetails] = shape.DecodeAbout(item.About)
	resp.State.Raw = tftypes.NewValue(req.Config.Raw.Type(), map[string]tftypes.Value(out))
}

func (d *several) Metadata(_ context.Context, _ datasource.MetadataRequest, resp *datasource.MetadataResponse) {
	resp.TypeName = "nexgile_" + pluralOf(d.kind)
}

func (d *several) Schema(_ context.Context, _ datasource.SchemaRequest, resp *datasource.SchemaResponse) {
	out := map[string]schema.Attribute{
		attrAll: schema.ListAttribute{Computed: true, ElementType: types.StringType, MarkdownDescription: kinds.Beside("all")},
	}
	if d.kind.Key != nil {
		out[attrIDs] = schema.MapAttribute{Computed: true, ElementType: types.StringType, MarkdownDescription: kinds.Beside("ids", "key", d.kind.Key.As)}
	}
	resp.Schema = schema.Schema{MarkdownDescription: d.kind.Title + ": all that there are, by their names.", Attributes: out}
}

func (d *several) Configure(_ context.Context, req datasource.ConfigureRequest, _ *datasource.ConfigureResponse) {
	if c, ok := req.ProviderData.(*api.Client); ok {
		d.client = c
	}
}

func (d *several) Read(ctx context.Context, req datasource.ReadRequest, resp *datasource.ReadResponse) {
	items, err := d.client.List(ctx, d.kind.Kind)
	if err != nil {
		refusal(&resp.Diagnostics, d.kind, err, "They could not be read")
		return
	}
	all, ids := namesOf(d.kind, items, &resp.Diagnostics)
	resp.Diagnostics.Append(resp.State.SetAttribute(ctx, at(attrAll), all)...)
	if d.kind.Key != nil {
		resp.Diagnostics.Append(resp.State.SetAttribute(ctx, at(attrIDs), ids)...)
	}
}

func namesOf(k *kinds.Kind, items []*api.Item, diags *diag.Diagnostics) ([]string, map[string]string) {
	all, ids, twice := []string{}, map[string]string{}, map[string]bool{}
	for _, item := range items {
		all = append(all, item.ID)
		if k.Key == nil {
			continue
		}
		name := nameOf(k, item)
		if _, found := ids[name]; found {
			twice[name] = true
		}
		ids[name] = item.ID
	}
	for name := range twice {
		delete(ids, name)
		diags.AddWarning("Several have one name", fmt.Sprintf("More than one of nexgile_%s has the %s %q. It is left out of `ids`: take the id from the page.", pluralOf(k), k.Key.As, name))
	}
	return all, ids
}
