// The provider for Terraform and OpenTofu, and the command that writes the files of an organisation that exists.
package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"os/signal"

	"github.com/hashicorp/terraform-plugin-framework/providerserver"

	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/files"
	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/provider"
)

// version is set when a release is built.
var version = "dev"

// address is where Terraform and OpenTofu look for the provider.
const address = "registry.terraform.io/nexgile-technologies-pvt-ltd/nexgile"

func main() {
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "write-files":
			ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
			code := files.Run(ctx, os.Args[2:], files.Env{Get: os.Getenv, Out: os.Stdout, Err: os.Stderr, Version: version, Ask: files.Ask})
			stop()
			os.Exit(code)
		case "version", "--version":
			fmt.Println(version)
			return
		case "help", "--help", "-h":
			fmt.Print(files.Usage)
			return
		}
	}
	debug := flag.Bool("debug", false, "wait for a debugger")
	flag.Parse()
	if err := providerserver.Serve(context.Background(), provider.New(version), providerserver.ServeOpts{Address: address, Debug: *debug, ProtocolVersion: 6}); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
