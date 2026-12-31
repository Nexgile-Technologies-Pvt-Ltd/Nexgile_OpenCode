// Package provider is the provider for Terraform and OpenTofu: the settings of an organisation as files.
package provider

import (
	"context"
	"os"

	"github.com/hashicorp/terraform-plugin-framework/datasource"
	"github.com/hashicorp/terraform-plugin-framework/path"
	"github.com/hashicorp/terraform-plugin-framework/provider"
	"github.com/hashicorp/terraform-plugin-framework/provider/schema"
	"github.com/hashicorp/terraform-plugin-framework/resource"
	"github.com/hashicorp/terraform-plugin-framework/types"

	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/api"
	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/kinds"
)

// What the environment can say in place of the file.
const (
	EnvURL   = "NEXGILE_URL"
	EnvOrg   = "NEXGILE_ORG"
	EnvToken = "NEXGILE_TOKEN"
)

type nexgile struct{ version string }

// New gives the provider in this version.
func New(version string) func() provider.Provider {
	return func() provider.Provider { return &nexgile{version: version} }
}

func at(name string) path.Path { return path.Root(name) }

func (p *nexgile) Metadata(_ context.Context, _ provider.MetadataRequest, resp *provider.MetadataResponse) {
	resp.TypeName, resp.Version = "nexgile", p.version
}

func (p *nexgile) Schema(_ context.Context, _ provider.SchemaRequest, resp *provider.SchemaResponse) {
	resp.Schema = schema.Schema{
		MarkdownDescription: "The settings of an organisation of Nexgile as files.",
		Attributes: map[string]schema.Attribute{
			"url":          schema.StringAttribute{Optional: true, MarkdownDescription: "The address of the platform, such as `https://app.example.com`. Or `" + EnvURL + "` in the environment."},
			"organization": schema.StringAttribute{Optional: true, MarkdownDescription: "The organisation: its name in the address of the page, or its id. Or `" + EnvOrg + "` in the environment."},
			"token":        schema.StringAttribute{Optional: true, Sensitive: true, MarkdownDescription: "An API token (Settings, API tokens) with the scopes of what the files set, and `org:read` when `organization` is a name. Better `" + EnvToken + "` in the environment than a file."},
		},
	}
}

func (p *nexgile) Configure(ctx context.Context, req provider.ConfigureRequest, resp *provider.ConfigureResponse) {
	var file struct {
		URL          types.String `tfsdk:"url"`
		Organization types.String `tfsdk:"organization"`
		Token        types.String `tfsdk:"token"`
	}
	resp.Diagnostics.Append(req.Config.Get(ctx, &file)...)
	if resp.Diagnostics.HasError() {
		return
	}
	is := func(name string, value types.String, env string) string {
		if value.IsUnknown() {
			resp.Diagnostics.AddAttributeError(at(name), "It is not known yet", "The provider needs `"+name+"` before it can plan. Give it as text or as "+env+" in the environment.")
			return "?"
		}
		if value.ValueString() != "" {
			return value.ValueString()
		}
		if env := os.Getenv(env); env != "" {
			return env
		}
		resp.Diagnostics.AddAttributeError(at(name), "It is missing", "Give `"+name+"` in the provider's block, or "+env+" in the environment.")
		return "?"
	}
	url, org, token := is("url", file.URL, EnvURL), is("organization", file.Organization, EnvOrg), is("token", file.Token, EnvToken)
	if resp.Diagnostics.HasError() {
		return
	}
	client, err := api.New(url, org, token, p.version)
	if err != nil {
		resp.Diagnostics.AddError("The provider's block", err.Error())
		return
	}
	resp.ResourceData, resp.DataSourceData = client, client
}

// IsResource: people are one resource, though the platform has members and invitations; and what nobody can set is only read.
func IsResource(k *kinds.Kind) bool {
	return k.Kind != membersKind && k.Kind != invitationsKind && (k.CanMake() || k.CanChange())
}

func (p *nexgile) Resources(context.Context) []func() resource.Resource {
	out := []func() resource.Resource{func() resource.Resource { return &member{} }}
	for _, k := range kinds.All() {
		if IsResource(k) {
			out = append(out, func() resource.Resource { return &setting{kind: k} })
		}
	}
	return out
}

func (p *nexgile) DataSources(context.Context) []func() datasource.DataSource {
	out := []func() datasource.DataSource{}
	for _, k := range kinds.All() {
		out = append(out, func() datasource.DataSource { return &one{kind: k} })
		if !k.One {
			out = append(out, func() datasource.DataSource { return &several{kind: k} })
		}
	}
	return out
}
