package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"net/url"
	"os"
	"strings"

	_ "modernc.org/sqlite"
)

const schema = `
CREATE TABLE meta (
  id       INTEGER PRIMARY KEY CHECK (id = 1),
  database TEXT NOT NULL,
  seq      INTEGER NOT NULL
);
CREATE TABLE cells (
  space  TEXT NOT NULL,
  record TEXT NOT NULL,
  field  TEXT NOT NULL,
  value  TEXT NOT NULL,
  hlc    TEXT NOT NULL,
  seq    INTEGER NOT NULL UNIQUE,
  PRIMARY KEY (space, record, field)
);
CREATE INDEX cells_by_space ON cells (space, seq);
CREATE TABLE persons (
  id   TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE
);
CREATE TABLE spaces (
  id       TEXT PRIMARY KEY,
  name     TEXT NOT NULL,
  personal INTEGER NOT NULL
);
CREATE TABLE access (
  person TEXT NOT NULL REFERENCES persons (id),
  space  TEXT NOT NULL REFERENCES spaces (id),
  access TEXT NOT NULL CHECK (access IN ('write', 'none')),
  PRIMARY KEY (person, space)
);
CREATE TABLE tokens (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  hash    TEXT NOT NULL UNIQUE,
  person  TEXT NOT NULL REFERENCES persons (id),
  device  TEXT NOT NULL,
  client  TEXT NOT NULL CHECK (client IN ('web', 'native')),
  created INTEGER NOT NULL
);
CREATE TABLE codes (
  hash    TEXT PRIMARY KEY,
  person  TEXT NOT NULL REFERENCES persons (id),
  expires INTEGER NOT NULL
);
-- IDs are reused after a restore, so the hash is part of the key.
CREATE TABLE revoked (
  id   INTEGER NOT NULL,
  hash TEXT NOT NULL,
  PRIMARY KEY (id, hash)
);
`

const schemaVersion = 1

func dsn(path string) string {
	q := url.Values{"_txlock": {"immediate"}}
	for _, p := range []string{"busy_timeout(5000)", "journal_mode(WAL)", "synchronous(FULL)", "foreign_keys(1)"} {
		q.Add("_pragma", p)
	}
	return (&url.URL{Scheme: "file", Opaque: (&url.URL{Path: path}).EscapedPath(), RawQuery: q.Encode()}).String()
}

func openDB(path string) (*sql.DB, error) {
	db, err := sql.Open("sqlite", dsn(path))
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if err := migrate(db); err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}

func migrate(db *sql.DB) error {
	return inTx(context.Background(), db, func(tx *sql.Tx) error {
		var version int
		if err := tx.QueryRow("PRAGMA user_version").Scan(&version); err != nil {
			return err
		}
		switch version {
		case schemaVersion:
			return nil
		case 0:
			if _, err := tx.Exec(schema); err != nil {
				return err
			}
			if _, err := tx.Exec("INSERT INTO meta VALUES (1, ?, 0)", randomHex(16)); err != nil {
				return err
			}
		default:
			return fmt.Errorf("unknown database version %d", version)
		}
		_, err := tx.Exec(fmt.Sprintf("PRAGMA user_version = %d", schemaVersion))
		return err
	})
}

func inTx(ctx context.Context, db *sql.DB, fn func(*sql.Tx) error) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := fn(tx); err != nil {
		return err
	}
	return tx.Commit()
}

func randomHex(n int) string {
	b := make([]byte, n)
	rand.Read(b)
	return hex.EncodeToString(b)
}

func hash(s string) string {
	h := sha256.Sum256([]byte(s))
	return hex.EncodeToString(h[:])
}

type space struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Personal bool   `json:"personal"`
	Access   string `json:"access"`
}

type querier interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

func spacesOf(ctx context.Context, q querier, person string) ([]space, error) {
	rows, err := q.QueryContext(ctx, `SELECT s.id, s.name, s.personal, a.access
		FROM access a JOIN spaces s ON s.id = a.space WHERE a.person = ? ORDER BY s.id`, person)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	spaces := []space{}
	for rows.Next() {
		var s space
		if err := rows.Scan(&s.ID, &s.Name, &s.Personal, &s.Access); err != nil {
			return nil, err
		}
		spaces = append(spaces, s)
	}
	return spaces, rows.Err()
}

func addPerson(db *sql.DB, name string) (person, personal string, err error) {
	person, personal = "p_"+randomHex(16), "s_"+randomHex(16)
	err = inTx(context.Background(), db, func(tx *sql.Tx) error {
		if _, err := tx.Exec("INSERT INTO persons VALUES (?, ?)", person, name); err != nil {
			return err
		}
		if _, err := tx.Exec("INSERT INTO spaces VALUES (?, ?, 1)", personal, name); err != nil {
			return err
		}
		_, err := tx.Exec("INSERT INTO access VALUES (?, ?, 'write')", person, personal)
		return err
	})
	return
}

func personByName(db *sql.DB, name string) (string, error) {
	var id string
	err := db.QueryRow("SELECT id FROM persons WHERE name = ? OR id = ?", name, name).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", fmt.Errorf("no person %q", name)
	}
	return id, err
}

func setAccess(db *sql.DB, spaceID, person, access string) error {
	if access != "write" && access != "none" {
		return errors.New(`access must be "write" or "none"`)
	}
	var personal bool
	err := db.QueryRow("SELECT personal FROM spaces WHERE id = ?", spaceID).Scan(&personal)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("no space %q", spaceID)
	}
	if err != nil {
		return err
	}
	if personal {
		return errors.New("a personal space can't be shared")
	}
	_, err = db.Exec(`INSERT INTO access VALUES (?, ?, ?)
		ON CONFLICT (person, space) DO UPDATE SET access = excluded.access`, person, spaceID, access)
	return err
}

// addSpace creates a space that isn't personal, with write for the person. If
// it exists, the person must have write.
func addSpace(ctx context.Context, db *sql.DB, person, id string) error {
	return inTx(ctx, db, func(tx *sql.Tx) error {
		res, err := tx.Exec("INSERT INTO spaces VALUES (?, '', 0) ON CONFLICT DO NOTHING", id)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 1 {
			_, err := tx.Exec("INSERT INTO access VALUES (?, ?, 'write')", person, id)
			return err
		}
		var access string
		err = tx.QueryRow("SELECT access FROM access WHERE person = ? AND space = ?", person, id).Scan(&access)
		if errors.Is(err, sql.ErrNoRows) || (err == nil && access != "write") {
			return errSpaceTaken
		}
		return err
	})
}

func backup(db *sql.DB, file string) error {
	if _, err := os.Stat(file); err == nil {
		return fmt.Errorf("%s exists", file)
	}
	if _, err := db.Exec("VACUUM INTO ?", file); err != nil {
		return err
	}
	return os.Chmod(file, 0o600)
}

func revoke(db *sql.DB, id int64) error {
	return inTx(context.Background(), db, func(tx *sql.Tx) error {
		res, err := tx.Exec("INSERT INTO revoked SELECT id, hash FROM tokens WHERE id = ?", id)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return fmt.Errorf("no device %d", id)
		}
		_, err = tx.Exec("DELETE FROM tokens WHERE id = ?", id)
		return err
	})
}

type device struct {
	id   int64
	hash string
}

type restored struct {
	replaced string
	// revocations is set if those of the replaced database could not be read.
	revocations error
}

// restore replaces the database at path with the backup under a new ID, with
// the revocations of both. It keeps the replaced one. The caller holds the
// server lock. At every point, path holds the old or the new database.
func restore(path, file string, now int64) (restored, error) {
	var result restored
	info, err := os.Stat(file)
	if err != nil {
		return result, err
	}
	if !info.Mode().IsRegular() {
		return result, fmt.Errorf("%s is not a file", file)
	}
	data, err := os.ReadFile(file)
	if err != nil {
		return result, err
	}
	if !strings.HasPrefix(string(data), "SQLite format 3\x00") {
		return result, fmt.Errorf("%s is not a SQLite database", file)
	}
	next := path + ".restoring"
	for _, f := range []string{next, next + "-wal", next + "-shm"} {
		if err := os.RemoveAll(f); err != nil {
			return result, err
		}
	}

	_, statErr := os.Stat(path)
	exists := statErr == nil
	var revoked []device
	if exists {
		revoked, result.revocations = readRevoked(path)
		if result.revocations == nil {
			// The last connection to close removes it.
			if _, err := os.Stat(path + "-wal"); err == nil {
				return result, fmt.Errorf("%s is in use", path)
			}
		}
	} else if !errors.Is(statErr, os.ErrNotExist) {
		return result, statErr
	} else {
		result.revocations = errors.New("no database to replace")
	}

	if err := os.WriteFile(next, data, 0o600); err != nil {
		return result, err
	}
	if err := prepareRestored(next, revoked); err != nil {
		os.Remove(next)
		return result, fmt.Errorf("%s: %w", file, err)
	}
	kept := fmt.Sprintf("%s.replaced-%d", path, now)
	if exists {
		if err := os.Link(path, kept); err != nil {
			return result, err
		}
		result.replaced = kept
	}
	for _, suffix := range []string{"-wal", "-shm"} {
		if err := os.Rename(path+suffix, kept+suffix); err != nil && !errors.Is(err, os.ErrNotExist) {
			return result, err
		}
	}
	return result, os.Rename(next, path)
}

func prepareRestored(path string, revoked []device) error {
	db, err := sql.Open("sqlite", dsn(path))
	if err != nil {
		return err
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	var version int
	if err := db.QueryRow("PRAGMA user_version").Scan(&version); err != nil {
		return err
	}
	if version < 1 || version > schemaVersion {
		return fmt.Errorf("not a backup of this server (version %d)", version)
	}
	var check string
	if err := db.QueryRow("PRAGMA integrity_check").Scan(&check); err != nil || check != "ok" {
		return errors.Join(err, fmt.Errorf("integrity check: %s", check))
	}
	if err := migrate(db); err != nil {
		return err
	}
	err = inTx(context.Background(), db, func(tx *sql.Tx) error {
		for _, d := range revoked {
			if _, err := tx.Exec("INSERT OR IGNORE INTO revoked VALUES (?, ?)", d.id, d.hash); err != nil {
				return err
			}
			if _, err := tx.Exec("DELETE FROM tokens WHERE id = ? AND hash = ?", d.id, d.hash); err != nil {
				return err
			}
		}
		_, err := tx.Exec("UPDATE meta SET database = ?; DELETE FROM codes;", randomHex(16))
		return err
	})
	if err != nil {
		return err
	}
	_, err = db.Exec("PRAGMA wal_checkpoint(TRUNCATE)")
	return err
}

// readRevoked also checkpoints the database.
func readRevoked(path string) ([]device, error) {
	db, err := sql.Open("sqlite", dsn(path))
	if err != nil {
		return nil, err
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	rows, err := db.Query("SELECT id, hash FROM revoked")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var revoked []device
	for rows.Next() {
		var d device
		if err := rows.Scan(&d.id, &d.hash); err != nil {
			return nil, err
		}
		revoked = append(revoked, d)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	_, err = db.Exec("PRAGMA wal_checkpoint(TRUNCATE)")
	return revoked, err
}
