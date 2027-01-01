package main

import (
	"bytes"
	"errors"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestOpenPortsAreReadAndTold(t *testing.T) {
	proc, ports := t.TempDir(), t.TempDir()
	const head = "  sl  local_address rem_address   st\n"
	write := func(name, text string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(proc, name), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	// 1 to 3 are the machine's own; 01 is a connection, not somebody who listens
	write("tcp", head+"   0: 00000000:1538 00000000:0000 0A x\n   1: 0200 13C6:0001 0 0A\n   2: 0100007F:1F90 0100007F:9999 01 x\n   3: 0200C6C6:0002 00000000:0000 0A x\n\n")
	write("tcp6", head+"   0: 00000000000000000000000000000000:1538 0:0 0A x\n   1: 00000000000000000000000000000000:0050 0:0 0A x\n")
	if got := openPorts(proc); !slices.Equal(got, []int{80, 5432}) {
		t.Fatalf("%v", got)
	}
	if got := openPorts(filepath.Join(proc, "none")); len(got) != 0 {
		t.Fatalf("%v", got)
	}

	var said bytes.Buffer
	m := &machine{s: settings{Ports: ports}, out: &lines{w: &said}, ports: map[int]bool{}}
	list := func() string {
		names := []string{}
		all, _ := os.ReadDir(ports)
		for _, one := range all {
			names = append(names, one.Name())
		}
		return strings.Join(names, " ")
	}
	for _, c := range []struct {
		now   []int
		isNew bool
		files string
	}{{[]int{80, 5432}, true, "5432 80"}, {[]int{80, 5432}, false, "5432 80"}, {[]int{80}, false, "80"}, {[]int{81}, true, "81"}, {nil, false, ""}} {
		if got := m.openPorts(c.now); got != c.isNew || list() != c.files {
			t.Fatalf("%v: %v, files %q", c.now, got, list())
		}
	}
	if !strings.HasPrefix(said.String(), `{"event":"ports","ports":[80,5432]}`) {
		t.Fatalf("%s", said.String())
	}
}

func TestLinesThatAreNoJSONAreLeftOut(t *testing.T) {
	var got []int
	eachLine(strings.NewReader("{\"stop\":1}\nnonsense\n\n{\"stop\":2}"), func(o order) { got = append(got, o.Stop) })
	if !slices.Equal(got, []int{1, 2}) {
		t.Fatalf("%v", got)
	}
}

func TestTheEndOfTheConsoleIsKept(t *testing.T) {
	c := &tail{max: 5}
	for _, part := range []string{"abc", "defgh", "i"} {
		_, _ = c.Write([]byte(part))
	}
	if c.String() != "efghi" {
		t.Fatalf("%q", c)
	}
}

func TestHowTheKernelEndedIsSaid(t *testing.T) {
	for command, want := range map[string]string{
		"exit 0":        "the small machine ended",
		"exit 3":        "the small machine ended\nkernel: exit status 3",
		"kill -SEGV $$": "the small machine ended\nkernel: signal: segmentation fault",
		"kill -KILL $$": "most likely the workspace had no memory left\nkernel: signal: killed",
	} {
		if got := endedBy("the small machine ended", exec.Command("sh", "-c", command).Run()).Error(); !strings.HasPrefix(got, want) || strings.Count(got, "\n") != strings.Count(want, "\n") {
			t.Errorf("%s: %q", command, got)
		}
	}
}

func TestSettingsAreNeeded(t *testing.T) {
	for _, in := range []string{"", "{}", "no json\n", `{"proxy":"ftp://x"}` + "\n"} {
		var said bytes.Buffer
		if err := runMachine(strings.NewReader(in), &said); err == nil {
			t.Errorf("%q was taken", in)
		}
	}
	var said bytes.Buffer
	_ = runMachine(strings.NewReader(`{"proxy":"ftp://x"}`+"\n"), &said)
	if !strings.Contains(said.String(), `"event":"failed"`) || !strings.HasSuffix(said.String(), "{\"event\":\"ended\"}\n") {
		t.Fatalf("%s", said.String())
	}
}

func TestTheDiskIsMadeOnceAndGrows(t *testing.T) {
	for _, name := range []string{"mke2fs", "e2fsck", "resize2fs"} {
		if _, err := exec.LookPath(name); err != nil {
			if _, err := os.Stat("/usr/sbin/" + name); err != nil {
				t.Skipf("no %s here", name)
			}
		}
	}
	file := filepath.Join(t.TempDir(), "docker.img")
	size := func() int64 {
		t.Helper()
		info, err := os.Stat(file)
		if err != nil {
			t.Fatal(err)
		}
		return info.Size()
	}
	const mb = 1 << 20
	// What a kill during its making left behind
	if err := os.WriteFile(file+".new", []byte("half"), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct{ asked, want int64 }{{256 * mb, 256 * mb}, {512 * mb, 512 * mb}, {32 * mb, 512 * mb}} {
		if err := prepareDisk(file, c.asked); err != nil {
			t.Fatal(err)
		}
		if size() != c.want {
			t.Fatalf("asked for %d MB, got %d MB", c.asked/mb, size()/mb)
		}
	}
	if err := tool("e2fsck", "-f", "-n", file); err != nil {
		t.Fatal(err)
	}
	// Its first block is gone, and the copies of it stay: that can be repaired
	if f, err := os.OpenFile(file, os.O_WRONLY, 0); err != nil {
		t.Fatal(err)
	} else {
		_, _ = f.Write(make([]byte, 4096))
		f.Close()
	}
	if err := prepareDisk(file, 64*mb); err != nil {
		t.Fatalf("a disk that can be repaired: %v", err)
	}
	if err := os.WriteFile(file, bytes.Repeat([]byte{7}, 4096), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := prepareDisk(file, 64*mb); !errors.Is(err, errBroken) {
		t.Fatalf("a broken disk was taken: %v", err)
	}
}

func TestJoinedConnectionsEndOneAfterTheOther(t *testing.T) {
	pair := func() (net.Conn, net.Conn) {
		t.Helper()
		l, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		defer l.Close()
		a, err := net.Dial("tcp", l.Addr().String())
		if err != nil {
			t.Fatal(err)
		}
		b, err := l.Accept()
		if err != nil {
			t.Fatal(err)
		}
		return a, b
	}
	person, one := pair()
	two, program := pair()
	done := make(chan struct{})
	go func() { join(&prefixed{Conn: one, rest: []byte("first ")}, two); close(done) }()
	_, _ = person.Write([]byte("then"))
	_ = closeWrite(person)
	b := new(bytes.Buffer)
	if _, err := b.ReadFrom(program); err != nil || b.String() != "first then" {
		t.Fatalf("%q %v", b, err)
	}
	_, _ = program.Write([]byte("answer"))
	program.Close()
	b.Reset()
	if _, err := b.ReadFrom(person); err != nil || b.String() != "answer" {
		t.Fatalf("%q %v", b, err)
	}
	<-done
}

func TestOnlyTheOutsideIsLetIn(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	let := make(chan error, 1)
	go func() { _, err := (fromOutside{l}).Accept(); let <- err }()
	c, err := net.Dial("tcp", l.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	if n, err := c.Read(make([]byte, 1)); n != 0 || err == nil {
		t.Fatal("somebody from inside was let in")
	}
	l.Close()
	if err := <-let; err == nil {
		t.Fatal("somebody from inside was let in")
	}
}
