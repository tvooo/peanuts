/// A cell as the replica holds it: the wire value, and its parsed plaintext unless it didn't decrypt or parse.
struct Entry: Sendable {
    var hlc: String
    var wire: String
    var value: JSON?
}

/// Merged cells in memory, with their plaintext. Used from one isolation domain at a time.
final class Replica: @unchecked Sendable {
    private var spaces: [String: [String: [String: Entry]]] = [:]
    /// Cells that didn't decrypt or parse, to read again when a key arrives.
    private(set) var unreadable: Set<CellKey> = []
    private var depth = 0
    private var notified = 0
    /// Changes with every change of a cell.
    private(set) var version = 0
    /// Called after each change, or once per batch.
    var onChange: (() -> Void)?

    func put(_ c: Cell, _ value: JSON?) {
        spaces[c.space, default: [:]][c.record, default: [:]][c.field] = Entry(hlc: c.hlc, wire: c.value, value: value)
        if value == nil { unreadable.insert(c.key) } else if !unreadable.isEmpty { unreadable.remove(c.key) }
        changed()
    }

    func entry(_ k: CellKey) -> Entry? { spaces[k.space]?[k.record]?[k.field] }

    func cell(_ k: CellKey) -> Cell? {
        entry(k).map { Cell(space: k.space, record: k.record, field: k.field, value: $0.wire, hlc: $0.hlc) }
    }

    /// The parsed value of a cell; nil if absent or unreadable.
    func value(_ space: String, _ record: String, _ field: String) -> JSON? {
        spaces[space]?[record]?[field]?.value
    }

    func record(_ space: String, _ record: String) -> [String: Entry]? { spaces[space]?[record] }

    /// A space's records, by ID, then field.
    func records(_ space: String) -> [String: [String: Entry]] { spaces[space] ?? [:] }

    func has(_ space: String, _ record: String) -> Bool { spaces[space]?[record] != nil }

    /// Record IDs of a space, those of a type prefix if given.
    func recordIds(_ space: String, prefix: String? = nil) -> [String] {
        guard let records = spaces[space] else { return [] }
        guard let prefix else { return Array(records.keys) }
        let p = prefix + "_"
        return records.keys.filter { $0.hasPrefix(p) }
    }

    var spaceIds: [String] { spaces.keys.sorted() }

    func dropSpace(_ space: String) {
        guard spaces.removeValue(forKey: space) != nil else { return }
        unreadable = unreadable.filter { $0.space != space }
        changed()
    }

    func removeAll() {
        guard !spaces.isEmpty else { return }
        spaces.removeAll()
        unreadable.removeAll()
        changed()
    }

    var count: Int { spaces.values.reduce(0) { $0 + $1.values.reduce(0) { $0 + $1.count } } }

    /// Makes changes that `onChange` sees as one.
    func batch<T>(_ fn: () throws -> T) rethrows -> T {
        depth += 1
        defer {
            depth -= 1
            notify()
        }
        return try fn()
    }

    private func changed() {
        version += 1
        notify()
    }

    private func notify() {
        if depth > 0 || notified == version { return }
        notified = version
        onChange?()
    }
}
