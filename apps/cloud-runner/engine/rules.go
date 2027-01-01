package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"syscall"
)

// What a workspace does not allow. The small machine is the wall: it has no right that a command of the workspace lacks, so
// nothing here holds up an attacker alone. These rules keep a container from the machine itself, on which the containers
// of other threads run too, and they say what would otherwise go wrong without a word.

const seeGuide = " See \"Docker in a workspace\" in the guides."

func notAllowed(what, why string) string {
	return "Not allowed in a workspace: " + what + ". " + why + seeGuide
}

type rule func(body []byte) string

// read reads what the rules look at. A body that has something else in such a place is refused: Docker may be less strict, and
// would do what no rule has seen.
func read(body []byte, v any) string {
	if len(bytes.TrimSpace(body)) == 0 {
		return ""
	}
	if err := json.Unmarshal(body, v); err != nil {
		return "The request cannot be read: " + err.Error()
	}
	return ""
}

var rules = []struct {
	path *regexp.Regexp
	rule rule
}{
	{regexp.MustCompile(`^(?:/v[0-9.]+)?/containers/create$`), containerRule},
	{regexp.MustCompile(`^(?:/v[0-9.]+)?/containers/[^/]+/exec$`), execRule},
	{regexp.MustCompile(`^(?:/v[0-9.]+)?/volumes/create$`), volumeRule},
	{regexp.MustCompile(`^(?:/v[0-9.]+)?/(?:swarm|services|plugins)(?:/|$)`), func([]byte) string {
		return notAllowed("swarm, services and plugins", "They are for servers. Use docker compose.")
	}},
}

func ruleFor(p string) rule {
	for _, r := range rules {
		if r.path.MatchString(p) {
			return r.rule
		}
	}
	return nil
}

// The Docker engine reads these with the same library, so names in other letters mean the same here and there.
type driver struct {
	Options map[string]string
}

type container struct {
	HostConfig struct {
		Privileged bool
		PidMode    string
		CapAdd     []string
		Devices    []json.RawMessage
		Binds      []string
		// `--cgroupns` and `--security-opt`
		CgroupnsMode string
		SecurityOpt  []string
		// `--device-cgroup-rule`, and an empty list for `--security-opt systempaths=unconfined`
		DeviceCgroupRules          []string
		MaskedPaths, ReadonlyPaths *[]string
		Mounts                     []struct {
			Type, Source  string
			VolumeOptions *struct{ DriverConfig *driver }
		}
	}
}

// Rights with which a program could take over the small machine
var machineRights = []string{"ALL", "SYS_ADMIN", "SYS_MODULE", "SYS_RAWIO", "SYS_BOOT", "BPF", "PERFMON", "DAC_READ_SEARCH"}

func containerRule(body []byte) string {
	var c container
	if why := read(body, &c); why != "" {
		return why
	}
	h := &c.HostConfig
	if h.Privileged {
		return notAllowed("--privileged", "The container would have the rights of the machine that all containers of the workspace share.")
	}
	if h.PidMode == "host" {
		return notAllowed("--pid=host", "The container would see the processes of all others.")
	}
	if len(h.Devices)+len(h.DeviceCgroupRules) > 0 {
		return notAllowed("--device", "There are no devices for containers here.")
	}
	for _, paths := range []*[]string{h.MaskedPaths, h.ReadonlyPaths} {
		if paths != nil && len(*paths) == 0 {
			return notAllowed("--security-opt systempaths=unconfined", "The container could change the machine that all containers of the workspace share.")
		}
	}
	if h.CgroupnsMode == "host" && slices.ContainsFunc(h.SecurityOpt, func(o string) bool { return strings.HasPrefix(o, "writable-cgroups") }) {
		return notAllowed("--security-opt writable-cgroups with --cgroupns=host", "The container could stop all others and take their memory.")
	}
	for _, right := range h.CapAdd {
		if slices.Contains(machineRights, strings.TrimPrefix(strings.ToUpper(right), "CAP_")) {
			return notAllowed("--cap-add="+right, "The container would have the rights of the machine that all containers of the workspace share.")
		}
	}
	for _, b := range h.Binds {
		if from, _, ok := strings.Cut(b, ":"); ok {
			if why := folderRule(from); why != "" {
				return why
			}
		}
	}
	for _, m := range h.Mounts {
		if m.Type == "bind" {
			if why := folderRule(m.Source); why != "" {
				return why
			}
		}
		if m.VolumeOptions != nil && m.VolumeOptions.DriverConfig != nil {
			if why := optionsRule(m.VolumeOptions.DriverConfig.Options); why != "" {
				return why
			}
		}
	}
	return ""
}

func execRule(body []byte) string {
	var e struct{ Privileged bool }
	if why := read(body, &e); why != "" {
		return why
	}
	if e.Privileged {
		return notAllowed("docker exec --privileged", "The command would have the rights of the machine that all containers of the workspace share.")
	}
	return ""
}

func volumeRule(body []byte) string {
	var v struct{ DriverOpts map[string]string }
	if why := read(body, &v); why != "" {
		return why
	}
	return optionsRule(v.DriverOpts)
}

// optionsRule: a volume of the kind "local" is what `mount` makes of its options: a folder of the machine, or a file system of
// any type, and some types show the machine without naming a folder (proc, hostfs).
func optionsRule(options map[string]string) string {
	kind, device := options["type"], options["device"]
	// With it the type does not count
	if slices.ContainsFunc(strings.Split(options["o"], ","), func(o string) bool { return o == "bind" || o == "rbind" }) {
		if device == "" {
			return ""
		}
		if !strings.HasPrefix(device, "/") {
			// Docker's own folder, from which it begins
			device = "/" + device
		}
		return folderRule(device)
	}
	if kind == "" || kind == "tmpfs" {
		return ""
	}
	return notAllowed("a volume of the type "+kind, "A volume is one of Docker's own, of the type tmpfs, or a folder of the project (type=none, o=bind).")
}

// The folders of the machine's own, and those that are not the ones that the person sees
var machineFolders = []string{"/proc", "/sys", "/dev", "/run", "/var/run", "/boot", engineFolder}

func folderRule(from string) string {
	if !strings.HasPrefix(from, "/") {
		// A volume's name
		return ""
	}
	folder := path.Clean(from)
	if folder == dockerSocket || folder == "/var"+dockerSocket {
		return ""
	}
	if why := placeRule(folder); why != "" {
		return why
	}
	// Docker takes the path as it is from a volume, and without its `..` from a container
	for _, p := range []string{folder, from} {
		if real := leadsTo(p); real != folder && real != dockerSocket {
			if why := placeRule(real); why != "" {
				return why
			}
		}
	}
	return ""
}

// leadsTo is where a path ends behind the links in it. Docker makes what is not there yet.
func leadsTo(p string) string {
	rest := ""
	for at := p; at != ""; {
		if real, err := filepath.EvalSymlinks(at); err == nil {
			return path.Join(real, rest)
		}
		i := strings.LastIndex(at, "/")
		at, rest = at[:i], path.Join(at[i+1:], rest)
	}
	return path.Clean(p)
}

func placeRule(folder string) string {
	if folder == "/" {
		return notAllowed("a mount of /", "Mount the folder of the project.")
	}
	in := func(parent string) bool { return folder == parent || strings.HasPrefix(folder, parent+"/") }
	if in("/tmp") || in("/var/tmp") {
		return "A container cannot use " + folder + ": every command of the workspace has a /tmp of its own, which Docker does not see. Put the files into the folder of the project." + seeGuide
	}
	if slices.ContainsFunc(machineFolders, in) || slices.ContainsFunc(hiddenFolders(), in) {
		return notAllowed("a mount of "+folder, "Mount the folder of the project.")
	}
	return ""
}

// putsOnDisk is what fills the disk: images, builds and new containers.
var putsOnDisk = regexp.MustCompile(`^(?:/v[0-9.]+)?/(?:images/(?:create|load)|build|containers/create|session)$`)

// room is the free space of the workspace's disk and of Docker's own on it, in bytes; negative while nobody knows it.
type room struct{ workspace, docker int64 }

const (
	workspaceKept = 1 << 30
	workspaceLeft = 512 << 20 // what programs in containers leave of the workspace's disk (keepBack)
	dockerKept    = 200 << 20
)

// noRoom keeps Docker from filling the workspace's disk: the small machine would be told of a write that failed, long after
// the program that wrote it went on, and its own disk would be broken. A full disk of Docker's own does no harm; the
// sentence says which disk it is.
func noRoom(p string, r room) string {
	if !putsOnDisk.MatchString(p) {
		return ""
	}
	if r.workspace >= 0 && r.workspace < workspaceKept {
		return fmt.Sprintf("The disk of the workspace is almost full: %d MB are left, and Docker needs 1 GB. Delete what nobody needs (docker system prune), or take a larger disk.", r.workspace>>20)
	}
	if r.docker >= 0 && r.docker < dockerKept {
		return fmt.Sprintf("Docker's part of the workspace's disk is full: %d MB are left. Delete what nobody needs: docker system prune --all --volumes.", r.docker>>20)
	}
	return ""
}

const hideVariable = "NEXGILE_ENGINE_HIDE"

// hiddenFolders: where Docker's disk lies as a file. `machine` names it to the kernel, which hands it on to `guest`.
func hiddenFolders() []string {
	if folder := os.Getenv(hideVariable); folder != "" {
		return []string{folder}
	}
	return nil
}

func freeSpace(file string) (int64, error) {
	var fs syscall.Statfs_t
	if err := syscall.Statfs(file, &fs); err != nil {
		return 0, err
	}
	return int64(fs.Bavail) * fs.Bsize, nil
}
