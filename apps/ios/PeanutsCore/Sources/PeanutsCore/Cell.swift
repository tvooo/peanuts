import Foundation

public struct CellKey: Hashable, Sendable, Codable {
    public var space: String
    public var record: String
    public var field: String

    public init(space: String, record: String, field: String) {
        self.space = space
        self.record = record
        self.field = field
    }
}

/// One field of one record. `value` is as stored and sent: ciphertext for encrypted cells.
public struct Cell: Hashable, Sendable, Codable {
    public var space: String
    public var record: String
    public var field: String
    public var value: String
    public var hlc: String

    public init(space: String, record: String, field: String, value: String, hlc: String) {
        self.space = space
        self.record = record
        self.field = field
        self.value = value
        self.hlc = hlc
    }

    public var key: CellKey { CellKey(space: space, record: record, field: field) }

    /// Whether this replaces `other`: the greater clock, then the greater value bytes.
    public func wins(over other: Cell?) -> Bool {
        guard let other else { return true }
        let c = compareASCII(hlc, other.hlc)
        return c != 0 ? c > 0 : compareUTF8(value, other.value) > 0
    }

    public static func == (a: Cell, b: Cell) -> Bool {
        a.space == b.space && a.record == b.record && a.field == b.field && a.hlc == b.hlc
            && a.value.utf8.elementsEqual(b.value.utf8)
    }

    public func hash(into h: inout Hasher) {
        h.combine(space)
        h.combine(record)
        h.combine(field)
        h.combine(hlc)
    }
}

let maxValueBytes = 65536

enum ID {
    static func newNode() -> String { randomHex(bytes: 8) }
    static func derived(_ prefix: String, _ input: String) -> String { "\(prefix)_\(sha256Hex(input).prefix(32))" }

    static func isId(_ prefix: String, _ v: String) -> Bool {
        let u = Array(v.utf8)
        guard u.count == prefix.utf8.count + 33, v.hasPrefix(prefix + "_") else { return false }
        return u[(prefix.utf8.count + 1)...].allSatisfy { (0x30...0x39).contains($0) || (0x61...0x66).contains($0) }
    }
}
