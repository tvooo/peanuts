import Foundation
import SQLite3

public struct SpaceInfo: Hashable, Sendable, Codable {
    public var id: String
    public var name: String
    public var personal: Bool
    public var access: String

    public init(id: String, name: String = "", personal: Bool = false, access: String) {
        self.id = id
        self.name = name
        self.personal = personal
        self.access = access
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decodeIfPresent(String.self, forKey: .name) ?? ""
        personal = try c.decodeIfPresent(Bool.self, forKey: .personal) ?? false
        access = try c.decode(String.self, forKey: .access)
    }
}

public struct Person: Hashable, Sendable, Codable {
    public var id: String
    public var name: String

    public init(id: String, name: String) {
        self.id = id
        self.name = name
    }
}

struct OutboxEntry: Hashable {
    var key: CellKey
    var hlc: String
}

struct Meta: Codable, Equatable {
    var node: String
    var last: Clock
    var offset: Int64
    var database: String?
    var cursors: [String: Int64]
    /// As in the last response.
    var spaces: [SpaceInfo]
    /// The database changed, and losing access since then needs an answer from the user.
    var afterRestore: Bool
    /// Spaces without access that the user chose to keep.
    var kept: [String]
    /// Spaces to register with `POST /spaces`: local ones the server no longer listed after a restore.
    var register: [String]
    /// The first person this installation paired as, whose data it holds.
    var owner: Person?
    /// The person it is paired as now.
    var paired: Person?
    var server: String?
    /// The person's identity under the device key, once enrolled.
    var identity: SealedIdentity?

    static func empty() -> Meta {
        Meta(node: ID.newNode(), last: .zero, offset: 0, database: nil, cursors: [:], spaces: [], afterRestore: false, kept: [],
             register: [], owner: nil, paired: nil, server: nil, identity: nil)
    }
}

public struct StorageError: Error, CustomStringConvertible {
    public let description: String
}

/// Cells, outbox and meta in SQLite. Transactions are atomic and synchronous.
final class Storage: @unchecked Sendable {
    private var db: OpaquePointer?
    private var statements: [String: OpaquePointer] = [:]
    private var inTransaction = false
    private(set) var meta: Meta

    init(path: String) throws {
        let flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_NOMUTEX
        guard sqlite3_open_v2(path, &db, flags, nil) == SQLITE_OK else {
            let message = db.map { String(cString: sqlite3_errmsg($0)) } ?? "cannot open \(path)"
            sqlite3_close(db)
            throw StorageError(description: message)
        }
        meta = .empty()
        try exec("""
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            CREATE TABLE IF NOT EXISTS cells (
              space TEXT NOT NULL, record TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL, hlc TEXT NOT NULL,
              PRIMARY KEY (space, record, field)
            ) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS outbox (
              seq INTEGER PRIMARY KEY AUTOINCREMENT,
              space TEXT NOT NULL, record TEXT NOT NULL, field TEXT NOT NULL, hlc TEXT NOT NULL,
              UNIQUE (space, record, field)
            );
            CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            """)
        if let text = try one("SELECT value FROM meta WHERE key = 'meta'", [], { sqlite3_column_string($0, 0) }),
           let m = try? JSONDecoder().decode(Meta.self, from: Data(text.utf8)) {
            meta = m
        } else {
            try transaction { tx in tx.setMeta(.empty()) }
        }
    }

    deinit { close() }

    /// Closes the database; any use after throws.
    func close() {
        for s in statements.values { sqlite3_finalize(s) }
        statements = [:]
        sqlite3_close(db)
        db = nil
    }

    // MARK: SQL

    private func error() -> StorageError { StorageError(description: String(cString: sqlite3_errmsg(db))) }

    func exec(_ sql: String) throws {
        guard let db else { throw StorageError(description: "closed") }
        guard sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK else { throw error() }
    }

    private func statement(_ sql: String) throws -> OpaquePointer {
        if let s = statements[sql] {
            sqlite3_reset(s)
            sqlite3_clear_bindings(s)
            return s
        }
        guard let db else { throw StorageError(description: "closed") }
        var s: OpaquePointer?
        guard sqlite3_prepare_v3(db, sql, -1, UInt32(SQLITE_PREPARE_PERSISTENT), &s, nil) == SQLITE_OK, let s else { throw error() }
        statements[sql] = s
        return s
    }

    /// Runs a statement with text arguments, calling `row` for each result row.
    fileprivate func run(_ sql: String, _ args: [String] = [], row: (OpaquePointer) throws -> Void = { _ in }) throws {
        let s = try statement(sql)
        defer { sqlite3_reset(s) }
        for (i, a) in args.enumerated() {
            sqlite3_bind_text(s, Int32(i + 1), a, -1, SQLITE_TRANSIENT)
        }
        while true {
            let rc = sqlite3_step(s)
            if rc == SQLITE_DONE { return }
            guard rc == SQLITE_ROW else { throw error() }
            try row(s)
        }
    }

    fileprivate func one<T>(_ sql: String, _ args: [String] = [], _ read: (OpaquePointer) -> T) throws -> T? {
        var out: T?
        try run(sql, args) { s in if out == nil { out = read(s) } }
        return out
    }

    // MARK: Transactions

    /// Runs `body` in one transaction; rolls back if it throws.
    func transaction<T>(_ body: (Tx) throws -> T) throws -> T {
        precondition(!inTransaction, "nested transaction")
        inTransaction = true
        defer { inTransaction = false }
        let before = meta
        try exec("BEGIN IMMEDIATE")
        do {
            let tx = Tx(storage: self)
            let result = try body(tx)
            if tx.metaChanged {
                let data = try JSONEncoder().encode(meta)
                try run("INSERT OR REPLACE INTO meta (key, value) VALUES ('meta', ?)", [String(decoding: data, as: UTF8.self)])
            }
            try exec("COMMIT")
            return result
        } catch {
            try? exec("ROLLBACK")
            meta = before
            throw error
        }
    }

    fileprivate func setMetaInMemory(_ m: Meta) { meta = m }

    /// All cells, for loading.
    func allCells() throws -> [Cell] {
        var out: [Cell] = []
        try run("SELECT space, record, field, value, hlc FROM cells") { s in
            out.append(Cell(space: sqlite3_column_string(s, 0), record: sqlite3_column_string(s, 1),
                            field: sqlite3_column_string(s, 2), value: sqlite3_column_string(s, 3),
                            hlc: sqlite3_column_string(s, 4)))
        }
        return out
    }

    func outboxCount() throws -> Int {
        try one("SELECT COUNT(*) FROM outbox") { Int(sqlite3_column_int64($0, 0)) } ?? 0
    }

    /// Removes all data; keeps nothing of the meta but what is given.
    func reset(_ m: Meta) throws {
        try transaction { tx in
            try run("DELETE FROM cells")
            try run("DELETE FROM outbox")
            tx.setMeta(m)
        }
    }
}

/// Within a transaction.
struct Tx {
    fileprivate let storage: Storage
    fileprivate final class Flag { var on = false }
    private let changed = Flag()
    var metaChanged: Bool { changed.on }

    fileprivate init(storage: Storage) { self.storage = storage }

    func get(_ k: CellKey) throws -> Cell? {
        try storage.one("SELECT value, hlc FROM cells WHERE space = ? AND record = ? AND field = ?",
                        [k.space, k.record, k.field]) { s in
            Cell(space: k.space, record: k.record, field: k.field, value: sqlite3_column_string(s, 0),
                 hlc: sqlite3_column_string(s, 1))
        }
    }

    func hasRecord(_ space: String, _ record: String) throws -> Bool {
        try storage.one("SELECT 1 FROM cells WHERE space = ? AND record = ? LIMIT 1", [space, record]) { _ in true } ?? false
    }

    func all() throws -> [Cell] { try storage.allCells() }

    func put(_ c: Cell) throws {
        try storage.run("INSERT OR REPLACE INTO cells (space, record, field, value, hlc) VALUES (?, ?, ?, ?, ?)",
                        [c.space, c.record, c.field, c.value, c.hlc])
    }

    /// Removes a space's cells and outbox entries.
    func dropSpace(_ space: String) throws {
        try storage.run("DELETE FROM cells WHERE space = ?", [space])
        try storage.run("DELETE FROM outbox WHERE space = ?", [space])
    }

    /// In insertion order.
    func outbox() throws -> [OutboxEntry] {
        var out: [OutboxEntry] = []
        try storage.run("SELECT space, record, field, hlc FROM outbox ORDER BY seq") { s in
            out.append(OutboxEntry(key: CellKey(space: sqlite3_column_string(s, 0), record: sqlite3_column_string(s, 1),
                                                field: sqlite3_column_string(s, 2)),
                                   hlc: sqlite3_column_string(s, 3)))
        }
        return out
    }

    /// Outbox cells in insertion order, for pushing.
    func queuedCells(skip: (String) -> Bool, limit: Int, bytes: Int) throws -> [Cell] {
        var out: [Cell] = []
        var size = 0
        let sql = """
            SELECT c.space, c.record, c.field, c.value, c.hlc FROM outbox o
            JOIN cells c ON c.space = o.space AND c.record = o.record AND c.field = o.field ORDER BY o.seq
            """
        struct Full: Error {}
        do {
            try storage.run(sql) { s in
                let space = sqlite3_column_string(s, 0)
                if skip(space) { return }
                let c = Cell(space: space, record: sqlite3_column_string(s, 1), field: sqlite3_column_string(s, 2),
                             value: sqlite3_column_string(s, 3), hlc: sqlite3_column_string(s, 4))
                size += c.space.utf8.count + c.record.utf8.count + c.field.utf8.count + c.value.utf8.count * 2 + 100
                if !out.isEmpty && size > bytes { throw Full() }
                out.append(c)
                if out.count == limit { throw Full() }
            }
        } catch is Full {}
        return out
    }

    /// Adds an entry at the end, moving it there if its key is present.
    func enqueue(_ e: OutboxEntry) throws {
        try dequeue(e.key)
        try storage.run("INSERT INTO outbox (space, record, field, hlc) VALUES (?, ?, ?, ?)",
                        [e.key.space, e.key.record, e.key.field, e.hlc])
    }

    /// Changes an entry's clock in place.
    func reclock(_ k: CellKey, _ hlc: String) throws {
        try storage.run("UPDATE outbox SET hlc = ? WHERE space = ? AND record = ? AND field = ?", [hlc, k.space, k.record, k.field])
    }

    func dequeue(_ k: CellKey) throws {
        try storage.run("DELETE FROM outbox WHERE space = ? AND record = ? AND field = ?", [k.space, k.record, k.field])
    }

    var meta: Meta { storage.meta }

    func setMeta(_ m: Meta) {
        storage.setMetaInMemory(m)
        changed.on = true
    }
}

private let SQLITE_TRANSIENT = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

private func sqlite3_column_string(_ s: OpaquePointer, _ i: Int32) -> String {
    guard let p = sqlite3_column_text(s, i) else { return "" }
    return String(decoding: UnsafeBufferPointer(start: p, count: Int(sqlite3_column_bytes(s, i))), as: UTF8.self)
}
