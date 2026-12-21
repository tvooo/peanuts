// Command peanuts-server stores and forwards cells; see docs/sync.md.
package main

import (
	"context"
	"database/sql"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"
)

const usage = `usage: peanuts-server [-db file] <command>

  serve [-addr 127.0.0.1:8090]
  people                         lists people
  people add <name>              also creates the personal space
  codes <person>                 prints a pairing code
  access <space> <person> write|none
  devices                        lists paired devices
  revoke <device>
  backup <file>
  restore <file>                 server must be stopped
`

var errUsage = errors.New("usage")

func main() {
	err := run(os.Args[1:])
	if errors.Is(err, errUsage) {
		fmt.Fprint(os.Stderr, usage)
		os.Exit(2)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(args []string) error {
	flags := flag.NewFlagSet("peanuts-server", flag.ContinueOnError)
	flags.Usage = func() {}
	path := flags.String("db", "peanuts.db", "")
	if flags.Parse(args) != nil || flags.NArg() == 0 {
		return errUsage
	}
	command, rest := flags.Arg(0), flags.Args()[1:]

	if command == "restore" {
		if len(rest) != 1 {
			return errUsage
		}
		unlock, err := lock(*path)
		if err != nil {
			return err
		}
		defer unlock()
		result, err := restore(*path, rest[0], time.Now().UnixMilli())
		if err != nil {
			return err
		}
		return reportRestored(*path, result)
	}
	if command == "serve" {
		return serve(*path, rest)
	}
	if _, err := os.Stat(*path); err != nil && !(command == "people" && len(rest) > 0 && rest[0] == "add") {
		return fmt.Errorf("no database %s; `people add` creates it", *path)
	}
	db, err := openDB(*path)
	if err != nil {
		return err
	}
	defer db.Close()
	return manage(db, append([]string{command}, rest...))
}

func manage(db *sql.DB, args []string) error {
	command, args := args[0], args[1:]
	if command == "people" && len(args) > 0 {
		command, args = "people "+args[0], args[1:]
	}
	switch {
	case command == "people" && len(args) == 0:
		return list(db, "SELECT id, name FROM persons ORDER BY name")
	case command == "people add" && len(args) == 1:
		person, personal, err := addPerson(db, args[0])
		if err == nil {
			fmt.Printf("person %s\nspace %s\n", person, personal)
		}
		return err
	case command == "codes" && len(args) == 1:
		person, err := personByName(db, args[0])
		if err != nil {
			return err
		}
		code, _, err := addCode(context.Background(), db, person, time.Now().UnixMilli())
		if err == nil {
			fmt.Println(code)
		}
		return err
	case command == "access" && len(args) == 3:
		person, err := personByName(db, args[1])
		if err != nil {
			return err
		}
		return setAccess(db, args[0], person, args[2])
	case command == "devices" && len(args) == 0:
		return listDevices(db)
	case command == "revoke" && len(args) == 1:
		id, err := strconv.ParseInt(args[0], 10, 64)
		if err != nil {
			return errUsage
		}
		return revoke(db, id)
	case command == "backup" && len(args) == 1:
		return backup(db, args[0])
	}
	return errUsage
}

func reportRestored(path string, result restored) error {
	if result.replaced != "" {
		fmt.Println("replaced database kept as", result.replaced)
	}
	if result.revocations != nil {
		fmt.Printf("revocations since the backup are unknown (%v); revoke those devices again\n", result.revocations)
	}
	db, err := openDB(path)
	if err != nil {
		return err
	}
	defer db.Close()
	fmt.Println("active devices:")
	return listDevices(db)
}

func listDevices(db *sql.DB) error {
	return list(db, `SELECT t.id, p.name, t.device, t.client FROM tokens t
		JOIN persons p ON p.id = t.person ORDER BY t.id`)
}

func list(db *sql.DB, query string) error {
	rows, err := db.Query(query)
	if err != nil {
		return err
	}
	defer rows.Close()
	columns, err := rows.Columns()
	if err != nil {
		return err
	}
	values := make([]string, len(columns))
	into := make([]any, len(columns))
	for i := range values {
		into[i] = &values[i]
	}
	for rows.Next() {
		if err := rows.Scan(into...); err != nil {
			return err
		}
		for i, v := range values {
			if i > 0 {
				fmt.Print("\t")
			}
			fmt.Print(v)
		}
		fmt.Println()
	}
	return rows.Err()
}

// lock keeps serve and restore apart.
func lock(path string) (func(), error) {
	f, err := os.OpenFile(path+".lock", os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}
	if err := syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		f.Close()
		return nil, fmt.Errorf("%s is in use by a running server or restore", path)
	}
	return func() { f.Close() }, nil
}

func serve(path string, args []string) error {
	flags := flag.NewFlagSet("serve", flag.ContinueOnError)
	flags.Usage = func() {}
	addr := flags.String("addr", "127.0.0.1:8090", "")
	if flags.Parse(args) != nil || flags.NArg() != 0 {
		return errUsage
	}
	unlock, err := lock(path)
	if err != nil {
		return err
	}
	defer unlock()
	db, err := openDB(path)
	if err != nil {
		return err
	}
	defer db.Close()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	srv := &http.Server{
		Handler:           newServer(db, ctx.Done()).handler(),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       time.Minute,
		IdleTimeout:       2 * time.Minute,
	}
	listener, err := net.Listen("tcp", *addr)
	if err != nil {
		return err
	}
	log.Printf("listening on %s", listener.Addr())
	failed := make(chan error, 1)
	go func() { failed <- srv.Serve(listener) }()
	select {
	case err := <-failed:
		return err
	case <-ctx.Done():
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	return srv.Shutdown(shutdown)
}
