package files

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/integrations/terraform-provider-nexgile/internal/api"
)

// Usage of the command. No line is longer than 60 characters, so that a narrow window shows it as it is.
const Usage = `Writes the files of an organisation that exists: a block
for each setting, and an import block that takes it over.

  terraform-provider-nexgile write-files [options]

  --url URL    the platform, or NEXGILE_URL
  --org ORG    the organisation, or NEXGILE_ORG
  --dir DIR    where the files go (here: nexgile)
  --only LIST  only these, such as budget,secret
  --managed    only what is kept in code already
  --for OTHER  the files set up this organisation like ORG,
               and take nothing over
  --force      write over files that are there
  --json       say what was done as JSON

The token comes from NEXGILE_TOKEN. Reading is enough:
the scopes settings_<area>:read, and org:read when ORG
is a name.

Exit code: 0 done, 1 not done, 2 wrong options.
`

// Env is what the command has around it.
type Env struct {
	Get      func(string) string
	Out, Err io.Writer
	Version  string
	// Ask makes the client; tests exchange it.
	Ask func(url, org, token, version string) (Platform, error)
}

// Ask is the client of a run outside of tests.
func Ask(url, org, token, version string) (Platform, error) { return api.New(url, org, token, version) }

// Report is what `--json` prints.
type Report struct {
	OK      bool      `json:"ok"`
	Dir     string    `json:"dir,omitempty"`
	Files   []Written `json:"files"`
	NotRead []NotRead `json:"notRead"`
	Error   string    `json:"error,omitempty"`
}

// Run does what `write-files` was asked, and gives the exit code.
func Run(ctx context.Context, args []string, env Env) int {
	flags := flag.NewFlagSet("write-files", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	url := flags.String("url", env.Get("NEXGILE_URL"), "")
	org := flags.String("org", env.Get("NEXGILE_ORG"), "")
	dir := flags.String("dir", "nexgile", "")
	only := flags.String("only", "", "")
	managed := flags.Bool("managed", false, "")
	other := flags.String("for", "", "")
	force := flags.Bool("force", false, "")
	asJSON := flags.Bool("json", false, "")
	err := flags.Parse(args)
	say := func(report Report, code int) int {
		if *asJSON {
			if report.Files == nil {
				report.Files = []Written{}
			}
			if report.NotRead == nil {
				report.NotRead = []NotRead{}
			}
			text, _ := json.MarshalIndent(report, "", "  ")
			if _, err := fmt.Fprintln(env.Out, string(text)); err != nil {
				return 1
			}
		} else if report.Error != "" {
			fmt.Fprint(env.Err, Wrap(report.Error, 60))
		}
		return code
	}
	if errors.Is(err, flag.ErrHelp) {
		fmt.Fprint(env.Out, Usage)
		return 0
	}
	wrong := func(words string) int {
		if !*asJSON {
			defer fmt.Fprint(env.Err, "\n"+Usage)
		}
		return say(Report{Error: words}, 2)
	}
	switch {
	case err != nil:
		return wrong(err.Error())
	case flags.NArg() > 0:
		return wrong(fmt.Sprintf("%q is no option.", flags.Arg(0)))
	case *url == "":
		return wrong("The address of the platform is missing: --url or NEXGILE_URL.")
	case *org == "":
		return wrong("The organisation is missing: --org or NEXGILE_ORG.")
	case env.Get("NEXGILE_TOKEN") == "":
		return wrong("The token is missing: NEXGILE_TOKEN in the environment.")
	case *other != "" && *other == *org:
		return wrong("--for names the organisation that is read. Name another one, or leave --for out.")
	case *dir == "":
		return wrong("The folder is missing: --dir.")
	}
	options := Options{Managed: *managed, URL: strings.TrimRight(*url, "/"), Org: *org, For: *other, Version: env.Version}
	for _, name := range strings.Split(*only, ",") {
		if name = strings.TrimSpace(name); name != "" {
			options.Only = append(options.Only, name)
		}
	}
	if _, err := wanted(options.Only); err != nil {
		return wrong(err.Error())
	}
	platform, err := env.Ask(*url, *org, env.Get("NEXGILE_TOKEN"), env.Version)
	if err != nil {
		return wrong(err.Error())
	}
	written, notRead, err := Make(ctx, platform, options)
	if err != nil {
		return say(Report{Error: "The organisation could not be read. " + err.Error(), NotRead: notRead}, 1)
	}
	count := 0
	for _, file := range written {
		count += file.Count
	}
	if count == 0 && len(notRead) > 0 {
		return say(Report{Error: "Nothing could be read. " + notRead[0].Kind + ": " + notRead[0].Why, NotRead: notRead}, 1)
	}
	if err := Put(*dir, written, *force); err != nil {
		return say(Report{Error: err.Error(), NotRead: notRead}, 1)
	}
	if !*asJSON {
		for _, file := range written {
			line := file.Name
			if file.Count > 0 {
				line = fmt.Sprintf("%-32s %5d", file.Name, file.Count)
			}
			if _, err := fmt.Fprintln(env.Out, line); err != nil {
				return 1
			}
		}
		// the path is on a line of its own, whole, so that it can be copied
		where := *dir
		if whole, err := filepath.Abs(where); err == nil {
			where = whole
		}
		next := "Look at them, then: terraform init, terraform plan. A plan with nothing but imports says that the files are right."
		if *other != "" {
			next = "Look at them and add the secrets, then, with a token of " + *other + ": terraform init, terraform plan, terraform apply."
		}
		fmt.Fprintf(env.Out, "\n%d settings are in\n%s\n\n%s", count, where, Wrap(next, 60))
		for _, kind := range notRead {
			fmt.Fprint(env.Err, "\n"+Wrap("Not read: "+kind.Kind+". "+kind.Why, 60))
		}
	}
	return say(Report{OK: true, Dir: *dir, Files: written, NotRead: notRead}, 0)
}

// Put writes the files, all of them or none: when one is there already with another text, nothing is touched.
func Put(dir string, files []Written, force bool) error {
	there := []string{}
	for _, file := range files {
		is, err := os.ReadFile(filepath.Join(dir, file.Name))
		if err == nil && string(is) != file.Text {
			there = append(there, file.Name)
		} else if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return fmt.Errorf("%s cannot be read: %w", filepath.Join(dir, file.Name), err)
		}
	}
	if len(there) > 0 && !force {
		return fmt.Errorf("%s has these files already, and they say something else: %s. Nothing was written. --dir writes to another folder, --force writes over them", dir, strings.Join(there, ", "))
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("the folder %s cannot be made: %w", dir, err)
	}
	// first beside their place, so that a full disk leaves no half of a file
	done := []string{}
	defer func() {
		for _, name := range done {
			_ = os.Remove(name)
		}
	}()
	for _, file := range files {
		f, err := os.CreateTemp(dir, "."+file.Name+".*")
		if err != nil {
			return fmt.Errorf("%s cannot be written: %w", dir, err)
		}
		done = append(done, f.Name())
		_, err = f.WriteString(file.Text)
		if err = errors.Join(err, f.Chmod(0o644), f.Close()); err != nil {
			return fmt.Errorf("%s cannot be written: %w", filepath.Join(dir, file.Name), err)
		}
	}
	for i, file := range files {
		if err := os.Rename(done[i], filepath.Join(dir, file.Name)); err != nil {
			return fmt.Errorf("%s cannot be written: %w", filepath.Join(dir, file.Name), err)
		}
	}
	return nil
}

// Wrap breaks a text so that no line is longer, unless one word is.
func Wrap(text string, long int) string {
	var out strings.Builder
	for _, line := range strings.Split(text, "\n") {
		at := 0
		for _, word := range strings.Fields(line) {
			size := len([]rune(word))
			if at > 0 && at+1+size > long {
				out.WriteByte('\n')
				at = 0
			} else if at > 0 {
				out.WriteByte(' ')
				at++
			}
			out.WriteString(word)
			at += size
		}
		out.WriteByte('\n')
	}
	return out.String()
}
