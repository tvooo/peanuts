package main

import (
	"bufio"
	"bytes"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

const (
	s1     = "s_11111111111111111111111111111111"
	s2     = "s_22222222222222222222222222222222"
	t1     = "t_00000000000000000000000000000001"
	hlc1   = "1796169600000-0000-aaaaaaaaaaaaaaaa"
	nowMs  = int64(1796169600000)
	secret = "test-token"
)

type fixture struct {
	t    *testing.T
	db   *sql.DB
	srv  *server
	http *httptest.Server
	done chan struct{}
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	db, err := openDB(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	f := &fixture{t: t, db: db, done: make(chan struct{})}
	f.srv = newServer(db, f.done)
	f.srv.now = func() int64 { return nowMs }
	f.http = httptest.NewServer(f.srv.handler())
	f.exec("INSERT INTO persons VALUES ('p_1', 'Tim')")
	f.exec("INSERT INTO tokens (hash, person, device, client, created) VALUES (?, 'p_1', 'test', 'native', 0)", hash(secret))
	t.Cleanup(func() { close(f.done); f.http.Close(); db.Close() })
	return f
}

func (f *fixture) exec(query string, args ...any) {
	f.t.Helper()
	if _, err := f.db.Exec(query, args...); err != nil {
		f.t.Fatal(err)
	}
}

func (f *fixture) space(id, access string) {
	f.t.Helper()
	f.exec("INSERT INTO spaces VALUES (?, 'x', 0)", id)
	f.exec("INSERT INTO access VALUES ('p_1', ?, ?)", id, access)
}

func (f *fixture) do(method, path, body string, header map[string]string) (*http.Response, map[string]any) {
	f.t.Helper()
	req, _ := http.NewRequest(method, f.http.URL+path, strings.NewReader(body))
	for k, v := range header {
		req.Header.Set(k, v)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		f.t.Fatal(err)
	}
	defer res.Body.Close()
	var parsed map[string]any
	if err := json.NewDecoder(res.Body).Decode(&parsed); err != nil {
		f.t.Fatal(err)
	}
	return res, parsed
}

var bearer = map[string]string{"Authorization": "Bearer " + secret}

func TestVectors(t *testing.T) {
	data, err := os.ReadFile("../vectors/sync.json")
	if err != nil {
		t.Fatal(err)
	}
	var file struct {
		Cases []struct {
			ID, Kind string
			Server   struct {
				Database  string
				Time, Seq int64
				Access    map[string]string
				Stored    []cell
			}
			Requests []json.RawMessage
			Expect   json.RawMessage
		}
	}
	if err := json.Unmarshal(data, &file); err != nil {
		t.Fatal(err)
	}
	ran := 0
	for _, c := range file.Cases {
		if c.Kind != "server" {
			continue
		}
		ran++
		t.Run(c.ID, func(t *testing.T) {
			var expect []struct {
				Status int
				Body   map[string]any
			}
			if err := json.Unmarshal(c.Expect, &expect); err != nil {
				t.Fatal(err)
			}
			f := newFixture(t)
			f.srv.now = func() int64 { return c.Server.Time }
			f.exec("UPDATE meta SET database = ?, seq = ?", c.Server.Database, c.Server.Seq)
			for id, access := range c.Server.Access {
				f.space(id, access)
			}
			for _, x := range c.Server.Stored {
				f.exec("INSERT INTO cells VALUES (?, ?, ?, ?, ?, ?)", x.Space, x.Record, x.Field, x.Value, x.HLC, x.Seq)
			}
			for i, r := range c.Requests {
				res, body := f.do("POST", "/sync", string(r), bearer)
				if spaces, ok := body["spaces"].([]any); ok {
					for _, sp := range spaces {
						delete(sp.(map[string]any), "name")
						delete(sp.(map[string]any), "personal")
					}
				}
				if res.StatusCode != expect[i].Status || !reflect.DeepEqual(body, expect[i].Body) {
					t.Fatalf("request %d: got %d %.600v\nwant %d %.600v", i, res.StatusCode, body, expect[i].Status, expect[i].Body)
				}
			}
		})
	}
	if ran == 0 {
		t.Fatal("no vectors")
	}
}

func TestSyncErrors(t *testing.T) {
	f := newFixture(t)
	f.space(s1, "write")
	cellJSON := func(space, record, field, value, hlc string) string {
		b, _ := json.Marshal(map[string]string{"space": space, "record": record, "field": field, "value": value, "hlc": hlc})
		return string(b)
	}
	request := func(cells ...string) string {
		return `{"protocol":1,"database":null,"push":[` + strings.Join(cells, ",") + `],"cursors":{}}`
	}
	good := cellJSON(s1, t1, "title", "x", hlc1)
	many := make([]string, 501)
	for i := range many {
		many[i] = good
	}
	cases := []struct {
		name, body string
		status     int
		code       string
	}{
		{"not json", "{", 400, "bad_request"},
		{"no protocol", `{"push":[],"cursors":{}}`, 400, "bad_request"},
		{"protocol 2", `{"protocol":2,"push":[],"cursors":{}}`, 400, "unsupported_protocol"},
		{"no push", `{"protocol":1,"cursors":{}}`, 400, "bad_request"},
		{"no cursors", `{"protocol":1,"push":[]}`, 400, "bad_request"},
		{"negative cursor", `{"protocol":1,"push":[],"cursors":{"` + s1 + `":-1}}`, 400, "bad_request"},
		{"bad space", request(cellJSON("s_1", t1, "title", "x", hlc1)), 400, "bad_request"},
		{"bad record", request(cellJSON(s1, "a-b", "title", "x", hlc1)), 400, "bad_request"},
		{"bad field", request(cellJSON(s1, t1, "", "x", hlc1)), 400, "bad_request"},
		{"bad clock", request(cellJSON(s1, t1, "title", "x", strings.ToUpper(hlc1))), 400, "bad_request"},
		{"long value", request(cellJSON(s1, t1, "title", strings.Repeat("x", maxValue+1), hlc1)), 400, "bad_request"},
		{"501 cells", request(many...), 413, "too_large"},
		{"large body", request(good) + strings.Repeat(" ", maxBody), 413, "too_large"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			res, body := f.do("POST", "/sync", c.body, bearer)
			if res.StatusCode != c.status || body["error"] != c.code || body["serverTime"] != float64(nowMs) {
				t.Fatalf("got %d %v", res.StatusCode, body)
			}
		})
	}
	if res, body := f.do("POST", "/sync", request(cellJSON(s1, t1, "title", strings.Repeat("x", maxValue), hlc1)), bearer); res.StatusCode != 200 {
		t.Fatalf("largest value: %d %v", res.StatusCode, body)
	}
}

// fill stores cells alternating between s1 and s2, with seq from 1.
func (f *fixture) fill(n int, value string) {
	f.t.Helper()
	tx, err := f.db.Begin()
	if err != nil {
		f.t.Fatal(err)
	}
	defer tx.Rollback()
	for i := 1; i <= n; i++ {
		space := []string{s2, s1}[i%2]
		if _, err := tx.Exec("INSERT INTO cells VALUES (?, ?, 'title', ?, ?, ?)", space, fmt.Sprintf("t_%032x", i), value, hlc1, i); err != nil {
			f.t.Fatal(err)
		}
	}
	if _, err := tx.Exec("UPDATE meta SET seq = ?", n); err != nil {
		f.t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		f.t.Fatal(err)
	}
}

func TestPages(t *testing.T) {
	cases := []struct {
		name  string
		cells int
		value string
		pages []int
	}{
		{"full", 5001, "x", []int{5000, 1}},
		{"exact", 5000, "x", []int{5000}},
		{"cut by bytes", 150, strings.Repeat("x", maxValue), []int{65, 65, 20}},
		{"exact bytes", 64, strings.Repeat("x", maxValue), []int{64}},
		{"exact bytes and one more", 65, strings.Repeat("x", maxValue), []int{65}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := newFixture(t)
			f.space(s1, "write")
			f.space(s2, "write")
			f.fill(c.cells, c.value)
			cursors := map[string]float64{}
			seq := 0
			for i, want := range c.pages {
				b, _ := json.Marshal(map[string]any{"protocol": 1, "database": nil, "push": []any{}, "cursors": cursors})
				res, body := f.do("POST", "/sync", string(b), bearer)
				if res.StatusCode != 200 {
					t.Fatalf("page %d: %d %v", i, res.StatusCode, body["error"])
				}
				cells := body["cells"].([]any)
				if len(cells) != want || body["more"] != (i < len(c.pages)-1) {
					t.Fatalf("page %d: %d cells, more %v", i, len(cells), body["more"])
				}
				for _, x := range cells {
					seq++
					if x.(map[string]any)["seq"] != float64(seq) {
						t.Fatalf("page %d: seq %v, want %d", i, x.(map[string]any)["seq"], seq)
					}
					cursors[x.(map[string]any)["space"].(string)] = float64(seq)
				}
				for space, cursor := range cursors {
					if body["cursors"].(map[string]any)[space] != cursor {
						t.Fatalf("page %d: cursors %v, want %v", i, body["cursors"], cursors)
					}
				}
			}
		})
	}
}

// The largest response of valid UTF-8: every value byte escaped to six.
func TestLargestPage(t *testing.T) {
	f := newFixture(t)
	f.space(s1, "write")
	f.space(s2, "write")
	f.fill(100, strings.Repeat("\x01", maxValue))
	req, _ := http.NewRequest("POST", f.http.URL+"/sync", strings.NewReader(`{"protocol":1,"database":null,"push":[],"cursors":{}}`))
	req.Header.Set("Authorization", bearer["Authorization"])
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	n, err := io.Copy(io.Discard, res.Body)
	if err != nil || n > 26<<20 {
		t.Fatalf("%d bytes, %v", n, err)
	}
}

func TestAuth(t *testing.T) {
	f := newFixture(t)
	empty := `{"protocol":1,"database":null,"push":[],"cursors":{}}`
	for name, header := range map[string]map[string]string{
		"none": {}, "bearer": {"Authorization": "Bearer nope"}, "cookie": {"Cookie": cookieName + "=nope"},
	} {
		if res, body := f.do("POST", "/sync", empty, header); res.StatusCode != 401 || body["error"] != "unauthorized" {
			t.Errorf("%s: %d %v", name, res.StatusCode, body)
		}
	}
	cross := map[string]string{"Authorization": bearer["Authorization"], "Sec-Fetch-Site": "cross-site"}
	if res, body := f.do("POST", "/sync", empty, cross); res.StatusCode != 403 || body["error"] != "cross_origin" {
		t.Errorf("cross-origin: %d %v", res.StatusCode, body)
	}
}

func TestPair(t *testing.T) {
	f := newFixture(t)
	f.space(s1, "write")
	code, _, err := addCode(t.Context(), f.db, "p_1", nowMs)
	if err != nil {
		t.Fatal(err)
	}
	pair := func(code, client string) (*http.Response, map[string]any) {
		return f.do("POST", "/pair", fmt.Sprintf(`{"code":%q,"device":"Mac","client":%q}`, code, client), nil)
	}
	res, body := pair(strings.ToLower(strings.ReplaceAll(code, "-", "")), "native")
	token, _ := body["token"].(string)
	if res.StatusCode != 200 || token == "" || len(res.Cookies()) != 0 {
		t.Fatalf("native: %d %v", res.StatusCode, body)
	}
	if res, body := pair(code, "native"); res.StatusCode != 403 || body["error"] != "bad_code" {
		t.Fatalf("second use: %d %v", res.StatusCode, body)
	}
	empty := `{"protocol":1,"database":null,"push":[],"cursors":{}}`
	if res, _ := f.do("POST", "/sync", empty, map[string]string{"Authorization": "Bearer " + token}); res.StatusCode != 200 {
		t.Fatal("paired token refused")
	}

	code, _, _ = addCode(t.Context(), f.db, "p_1", nowMs)
	res, body = pair(code, "web")
	if res.StatusCode != 200 || body["token"] != nil || len(res.Cookies()) != 1 {
		t.Fatalf("web: %d %v %v", res.StatusCode, body, res.Cookies())
	}
	c := res.Cookies()[0]
	if c.Name != cookieName || !c.Secure || !c.HttpOnly || c.SameSite != http.SameSiteStrictMode || c.Path != "/" || c.MaxAge != cookieMaxAge {
		t.Fatalf("cookie %+v", c)
	}
	res, _ = f.do("POST", "/sync", empty, map[string]string{"Cookie": c.Name + "=" + c.Value})
	if res.StatusCode != 200 || len(res.Cookies()) != 1 || res.Cookies()[0].Value != c.Value {
		t.Fatalf("cookie not renewed: %d", res.StatusCode)
	}

	code, _, _ = addCode(t.Context(), f.db, "p_1", nowMs-codeValidMs)
	if res, _ := pair(code, "native"); res.StatusCode != 403 {
		t.Fatal("expired code accepted")
	}
	for range maxAttempts {
		pair("AAAA-AAAA", "native")
	}
	if res, body := pair("AAAA-AAAA", "native"); res.StatusCode != 429 || body["error"] != "slow_down" {
		t.Fatalf("attempts: %d %v", res.StatusCode, body)
	}
	f.srv.now = func() int64 { return nowMs + 60000 }
	if res, _ := pair("AAAA-AAAA", "native"); res.StatusCode != 403 {
		t.Fatal("attempts not reset")
	}
}

func TestCodes(t *testing.T) {
	f := newFixture(t)
	if res, body := f.do("POST", "/codes", `{}`, nil); res.StatusCode != 401 || body["error"] != "unauthorized" {
		t.Fatalf("unpaired: %d %v", res.StatusCode, body)
	}
	res, body := f.do("POST", "/codes", `{}`, bearer)
	code, _ := body["code"].(string)
	if res.StatusCode != 200 || len(code) != 9 || body["expires"] != float64(nowMs+codeValidMs) {
		t.Fatalf("%d %v", res.StatusCode, body)
	}
	res, body = f.do("POST", "/pair", fmt.Sprintf(`{"code":%q,"device":"Phone","client":"native"}`, code), nil)
	if res.StatusCode != 200 || body["person"].(map[string]any)["id"] != "p_1" {
		t.Fatalf("pair: %d %v", res.StatusCode, body)
	}
	for i := range maxCodes {
		if res, _ := f.do("POST", "/codes", `{}`, bearer); res.StatusCode != 200 {
			t.Fatalf("code %d: %d", i, res.StatusCode)
		}
	}
	if res, body := f.do("POST", "/codes", `{}`, bearer); res.StatusCode != 429 || body["error"] != "slow_down" {
		t.Fatalf("too many: %d %v", res.StatusCode, body)
	}
	f.srv.now = func() int64 { return nowMs + codeValidMs }
	if res, _ := f.do("POST", "/codes", `{}`, bearer); res.StatusCode != 200 {
		t.Fatal("expired codes counted")
	}
}

func TestSpaces(t *testing.T) {
	f := newFixture(t)
	f.exec("INSERT INTO persons VALUES ('p_2', 'Ana')")
	f.exec("INSERT INTO tokens (hash, person, device, client, created) VALUES (?, 'p_2', 'test', 'native', 0)", hash("other"))
	other := map[string]string{"Authorization": "Bearer other"}
	create := func(id string, header map[string]string) (int, any) {
		res, body := f.do("POST", "/spaces", fmt.Sprintf(`{"id":%q}`, id), header)
		if body["error"] != nil {
			return res.StatusCode, body["error"]
		}
		return res.StatusCode, body["id"]
	}
	for _, c := range []struct {
		id     string
		header map[string]string
		status int
		result any
	}{
		{s1, nil, 401, "unauthorized"},
		{"s_x", bearer, 400, "bad_request"},
		{s1, bearer, 200, s1},
		{s1, bearer, 200, s1},
		{s1, other, 409, "space_taken"},
	} {
		if status, result := create(c.id, c.header); status != c.status || result != c.result {
			t.Errorf("%s: %d %v", c.id, status, result)
		}
	}
	_, body := f.do("POST", "/sync", `{"protocol":1,"database":null,"push":[],"cursors":{}}`, bearer)
	want := []any{map[string]any{"id": s1, "name": "", "personal": false, "access": "write"}}
	if !reflect.DeepEqual(body["spaces"], want) {
		t.Fatalf("spaces %v", body["spaces"])
	}
	f.exec("UPDATE access SET access = 'none'")
	if status, result := create(s1, bearer); status != 409 || result != "space_taken" {
		t.Fatalf("without access: %d %v", status, result)
	}
}

func (f *fixture) stream() (next func() string, closed func() bool) {
	f.t.Helper()
	req, _ := http.NewRequest("GET", f.http.URL+"/events", nil)
	req.Header.Set("Authorization", "Bearer "+secret)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		f.t.Fatal(err)
	}
	f.t.Cleanup(func() { res.Body.Close() })
	lines := make(chan string, 16)
	go func() {
		defer close(lines)
		for sc := bufio.NewScanner(res.Body); sc.Scan(); {
			if sc.Text() != "" {
				lines <- sc.Text()
			}
		}
	}()
	receive := func() (string, bool) {
		select {
		case l, ok := <-lines:
			return l, ok
		case <-time.After(recheck + 3*time.Second):
			f.t.Fatal("stream is silent")
			return "", false
		}
	}
	return func() string { l, _ := receive(); return l }, func() bool { _, ok := receive(); return !ok }
}

func TestEvents(t *testing.T) {
	event := func(seq int) string { return fmt.Sprintf(`data: {"space":"%s","seq":%d}`, s1, seq) }
	start := func(t *testing.T) (*fixture, func() string, func() bool) {
		f := newFixture(t)
		f.space(s1, "write")
		next, closed := f.stream()
		if got := next(); got != event(0) {
			t.Fatalf("on connect: %q", got)
		}
		return f, next, closed
	}
	t.Run("change", func(t *testing.T) {
		f, next, _ := start(t)
		f.do("POST", "/sync", `{"protocol":1,"database":null,"cursors":{},"push":[{"space":"`+s1+`","record":"`+t1+`","field":"title","value":"x","hlc":"`+hlc1+`"}]}`, bearer)
		if got := next(); got != event(1) {
			t.Fatalf("after push: %q", got)
		}
	})
	t.Run("access", func(t *testing.T) {
		f, next, closed := start(t)
		f.exec("UPDATE access SET access = 'none'")
		if got := []string{next(), next()}; got[0] != "event: end" || got[1] != "data: {}" {
			t.Fatalf("final event: %q", got)
		}
		if !closed() {
			t.Fatal("stream stayed open")
		}
	})
	t.Run("revoked", func(t *testing.T) {
		f, next, closed := start(t)
		f.exec("DELETE FROM tokens")
		if got := []string{next(), next()}; got[0] != "event: end" || got[1] != "data: {}" {
			t.Fatalf("final event: %q", got)
		}
		if !closed() {
			t.Fatal("stream stayed open")
		}
	})
}

func TestBackupRestore(t *testing.T) {
	dir := t.TempDir()
	path, file := filepath.Join(dir, "db"), filepath.Join(dir, "backup")
	db, err := openDB(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := addPerson(db, "Tim"); err != nil {
		t.Fatal(err)
	}
	id := func(db *sql.DB) (database string, persons int) {
		if err := db.QueryRow("SELECT database, (SELECT count(*) FROM persons) FROM meta").Scan(&database, &persons); err != nil {
			t.Fatal(err)
		}
		return
	}
	before, _ := id(db)
	if err := backup(db, file); err != nil {
		t.Fatal(err)
	}
	if backup(db, file) == nil {
		t.Fatal("backup overwrote a file")
	}
	if _, _, err := addPerson(db, "Later"); err != nil {
		t.Fatal(err)
	}

	unlock, err := lock(path)
	if err != nil {
		t.Fatal(err)
	}
	if run([]string{"-db", path, "restore", file}) == nil {
		t.Fatal("restored while a server holds the lock")
	}
	unlock()
	db.Close()

	junk := filepath.Join(dir, "junk")
	os.WriteFile(junk, []byte("junk"), 0o600)
	if run([]string{"-db", path, "restore", junk}) == nil {
		t.Fatal("restored junk")
	}
	if err := run([]string{"-db", path, "restore", file}); err != nil {
		t.Fatal(err)
	}
	db, err = openDB(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if after, persons := id(db); after == before || persons != 1 {
		t.Fatalf("after restore: same ID %v, %d persons", after == before, persons)
	}
	kept, _ := filepath.Glob(path + ".replaced-*")
	if len(kept) != 1 {
		t.Fatalf("replaced database: %v", kept)
	}
}

// output returns what fn prints.
func output(t *testing.T, fn func() error) string {
	t.Helper()
	file, err := os.Create(filepath.Join(t.TempDir(), "out"))
	if err != nil {
		t.Fatal(err)
	}
	stdout := os.Stdout
	os.Stdout = file
	err = fn()
	os.Stdout = stdout
	file.Close()
	if err != nil {
		t.Fatal(err)
	}
	out, _ := os.ReadFile(file.Name())
	return string(out)
}

func TestRestoreRevocations(t *testing.T) {
	setup := func(t *testing.T) (path, file string) {
		dir := t.TempDir()
		path, file = filepath.Join(dir, "db"), filepath.Join(dir, "backup")
		db, err := openDB(path)
		if err != nil {
			t.Fatal(err)
		}
		defer db.Close()
		person, _, err := addPerson(db, "Tim")
		if err != nil {
			t.Fatal(err)
		}
		add := func(name string) {
			if _, err := db.Exec("INSERT INTO tokens (hash, person, device, client, created) VALUES (?, ?, ?, 'native', 0)",
				hash(name), person, name); err != nil {
				t.Fatal(err)
			}
		}
		add("phone")
		add("laptop")
		if err := backup(db, file); err != nil {
			t.Fatal(err)
		}
		add("tablet")
		if err := manage(db, []string{"revoke", "1"}); err != nil {
			t.Fatal(err)
		}
		return path, file
	}
	restoring := func(t *testing.T, path, file string) string {
		return output(t, func() error { return run([]string{"-db", path, "restore", file}) })
	}
	status := func(t *testing.T, path, token string) int {
		db, err := openDB(path)
		if err != nil {
			t.Fatal(err)
		}
		defer db.Close()
		srv := newServer(db, nil)
		req := httptest.NewRequest("POST", "/sync", strings.NewReader(`{"cursors":{},"push":[]}`))
		req.Header.Set("Authorization", "Bearer "+token)
		res := httptest.NewRecorder()
		srv.handler().ServeHTTP(res, req)
		return res.Code
	}

	t.Run("carried over", func(t *testing.T) {
		path, file := setup(t)
		out := restoring(t, path, file)
		if strings.Contains(out, "unknown") || strings.Contains(out, "phone") || !strings.Contains(out, "2\tTim\tlaptop\tnative") {
			t.Fatal(out)
		}
		if got := status(t, path, "phone"); got != http.StatusUnauthorized {
			t.Fatalf("revoked device: %d", got)
		}
		if got := status(t, path, "laptop"); got == http.StatusUnauthorized {
			t.Fatal("active device refused")
		}
		// Revocations survive a second restore.
		if out := restoring(t, path, file); strings.Contains(out, "phone") {
			t.Fatal(out)
		}
	})
	t.Run("reused ID", func(t *testing.T) {
		path, file := setup(t)
		db, _ := openDB(path)
		db.Exec("DELETE FROM revoked")
		db.Exec("INSERT INTO revoked VALUES (1, 'other')")
		db.Close()
		if out := restoring(t, path, file); !strings.Contains(out, "phone") {
			t.Fatal(out)
		}
	})
	t.Run("unreadable", func(t *testing.T) {
		path, file := setup(t)
		junk := []byte(strings.Repeat("junk", 5000))
		os.WriteFile(path, junk, 0o600)
		os.WriteFile(path+"-wal", junk, 0o600)
		out := restoring(t, path, file)
		if !strings.Contains(out, "revocations since the backup are unknown") || !strings.Contains(out, "phone") {
			t.Fatal(out)
		}
		kept, _ := filepath.Glob(path + ".replaced-*[0-9]")
		if len(kept) != 1 {
			t.Fatal(kept)
		}
		if got, _ := os.ReadFile(kept[0]); !bytes.Equal(got, junk) {
			t.Fatal("replaced file changed")
		}
		if got := status(t, path, "laptop"); got == http.StatusUnauthorized {
			t.Fatal("active device refused")
		}
	})
	t.Run("missing", func(t *testing.T) {
		path, file := setup(t)
		os.Remove(path)
		if out := restoring(t, path, file); !strings.Contains(out, "no database to replace") {
			t.Fatal(out)
		}
	})
	t.Run("in use", func(t *testing.T) {
		path, file := setup(t)
		db, _ := openDB(path)
		defer db.Close()
		if run([]string{"-db", path, "restore", file}) == nil {
			t.Fatal("restored over an open database")
		}
		if got := status(t, path, "phone"); got != http.StatusUnauthorized {
			t.Fatalf("after a refused restore: %d", got)
		}
	})
}

func TestManage(t *testing.T) {
	db, err := openDB(filepath.Join(t.TempDir(), "db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := manage(db, []string{"people", "add", "Tim"}); err != nil {
		t.Fatal(err)
	}
	person := mustPerson(t, db)
	if err := addSpace(t.Context(), db, person, s1); err != nil {
		t.Fatal(err)
	}
	for _, args := range [][]string{
		{"people"}, {"access", s1, "Tim", "none"}, {"access", s1, "Tim", "write"}, {"codes", "Tim"}, {"devices"},
	} {
		if err := manage(db, args); err != nil {
			t.Errorf("%v: %v", args, err)
		}
	}
	var personalSpace string
	db.QueryRow("SELECT id FROM spaces WHERE personal").Scan(&personalSpace)
	for _, args := range [][]string{
		{"nope"}, {"people", "list"}, {"people", "add", "Tim"}, {"access", s1, "Tim", "read"},
		{"access", "s_x", "Tim", "write"}, {"access", personalSpace, "Tim", "none"}, {"codes", "Nobody"}, {"revoke", "1"},
	} {
		if manage(db, args) == nil {
			t.Errorf("%v: no error", args)
		}
	}
	spaces, err := spacesOf(t.Context(), db, person)
	if err != nil || len(spaces) != 2 {
		t.Fatalf("%v %v", spaces, err)
	}
	personal := bytes.Count([]byte(fmt.Sprint(spaces)), []byte("true"))
	if personal != 1 {
		t.Fatalf("personal spaces: %d", personal)
	}
}

func mustPerson(t *testing.T, db *sql.DB) string {
	id, err := personByName(db, "Tim")
	if err != nil {
		t.Fatal(err)
	}
	return id
}
