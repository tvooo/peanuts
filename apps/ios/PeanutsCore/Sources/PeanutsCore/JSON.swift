import CryptoKit
import Foundation

/// A parsed JSON value. Objects keep their key order.
enum JSON: Sendable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSON])
    case object([(String, JSON)])

    /// The last value of a key, as `JSON.parse` keeps it.
    subscript(key: String) -> JSON? {
        guard case .object(let pairs) = self else { return nil }
        return pairs.last(where: { $0.0 == key })?.1
    }

    var string: String? { if case .string(let s) = self { s } else { nil } }
    var bool: Bool? { if case .bool(let b) = self { b } else { nil } }
    var isObject: Bool { if case .object = self { true } else { false } }

    /// `Number.isSafeInteger`.
    var safeInteger: Int64? {
        guard case .number(let d) = self, d.isFinite, d.rounded() == d, abs(d) <= 9_007_199_254_740_991 else { return nil }
        return Int64(d)
    }
}

// MARK: Parsing

extension JSON {
    /// As `JSON.parse`; nil if the text isn't JSON.
    static func parse(_ text: String) -> JSON? {
        var text = text
        return text.withUTF8 { buf -> JSON? in
            var p = Parser(bytes: buf)
            p.skipSpace()
            guard let v = p.value() else { return nil }
            p.skipSpace()
            return p.at == buf.count ? v : nil
        }
    }
}

private struct Parser {
    let bytes: UnsafeBufferPointer<UInt8>
    var at = 0
    var depth = 0

    var peek: UInt8? { at < bytes.count ? bytes[at] : nil }

    mutating func skipSpace() {
        while let c = peek, c == 0x20 || c == 0x09 || c == 0x0A || c == 0x0D { at += 1 }
    }

    mutating func literal(_ word: StaticString) -> Bool {
        let n = word.utf8CodeUnitCount
        guard at + n <= bytes.count else { return false }
        let w = word.utf8Start
        for i in 0..<n where bytes[at + i] != w[i] { return false }
        at += n
        return true
    }

    mutating func value() -> JSON? {
        guard let c = peek else { return nil }
        switch c {
        case UInt8(ascii: "{"): return object()
        case UInt8(ascii: "["): return array()
        case UInt8(ascii: "\""): return string().map(JSON.string)
        case UInt8(ascii: "t"): return literal("true") ? .bool(true) : nil
        case UInt8(ascii: "f"): return literal("false") ? .bool(false) : nil
        case UInt8(ascii: "n"): return literal("null") ? .null : nil
        default: return number()
        }
    }

    mutating func object() -> JSON? {
        depth += 1
        defer { depth -= 1 }
        guard depth < 512 else { return nil }
        at += 1
        var pairs: [(String, JSON)] = []
        skipSpace()
        if peek == UInt8(ascii: "}") { at += 1; return .object(pairs) }
        while true {
            skipSpace()
            guard peek == UInt8(ascii: "\""), let key = string() else { return nil }
            skipSpace()
            guard peek == UInt8(ascii: ":") else { return nil }
            at += 1
            skipSpace()
            guard let v = value() else { return nil }
            pairs.append((key, v))
            skipSpace()
            switch peek {
            case UInt8(ascii: ","): at += 1
            case UInt8(ascii: "}"): at += 1; return .object(pairs)
            default: return nil
            }
        }
    }

    mutating func array() -> JSON? {
        depth += 1
        defer { depth -= 1 }
        guard depth < 512 else { return nil }
        at += 1
        var items: [JSON] = []
        skipSpace()
        if peek == UInt8(ascii: "]") { at += 1; return .array(items) }
        while true {
            skipSpace()
            guard let v = value() else { return nil }
            items.append(v)
            skipSpace()
            switch peek {
            case UInt8(ascii: ","): at += 1
            case UInt8(ascii: "]"): at += 1; return .array(items)
            default: return nil
            }
        }
    }

    mutating func hex4() -> UInt32? {
        guard at + 4 <= bytes.count else { return nil }
        var v: UInt32 = 0
        for _ in 0..<4 {
            let c = bytes[at]
            let d: UInt8
            switch c {
            case 0x30...0x39: d = c - 0x30
            case 0x41...0x46: d = c - 0x41 + 10
            case 0x61...0x66: d = c - 0x61 + 10
            default: return nil
            }
            v = v << 4 | UInt32(d)
            at += 1
        }
        return v
    }

    mutating func string() -> String? {
        at += 1
        let start = at
        // Fast path: no escapes.
        while let c = peek, c != UInt8(ascii: "\""), c != UInt8(ascii: "\\"), c >= 0x20 { at += 1 }
        if peek == UInt8(ascii: "\"") {
            let s = String(decoding: UnsafeBufferPointer(rebasing: bytes[start..<at]), as: UTF8.self)
            at += 1
            return s
        }
        var out = Array(bytes[start..<at])
        while let c = peek {
            if c == UInt8(ascii: "\"") {
                at += 1
                return String(decoding: out, as: UTF8.self)
            }
            if c < 0x20 { return nil }
            if c != UInt8(ascii: "\\") {
                out.append(c)
                at += 1
                continue
            }
            at += 1
            guard let e = peek else { return nil }
            at += 1
            switch e {
            case UInt8(ascii: "\""): out.append(0x22)
            case UInt8(ascii: "\\"): out.append(0x5C)
            case UInt8(ascii: "/"): out.append(0x2F)
            case UInt8(ascii: "b"): out.append(0x08)
            case UInt8(ascii: "f"): out.append(0x0C)
            case UInt8(ascii: "n"): out.append(0x0A)
            case UInt8(ascii: "r"): out.append(0x0D)
            case UInt8(ascii: "t"): out.append(0x09)
            case UInt8(ascii: "u"):
                guard var u = hex4() else { return nil }
                if (0xD800...0xDBFF).contains(u), at + 6 <= bytes.count, bytes[at] == UInt8(ascii: "\\"),
                   bytes[at + 1] == UInt8(ascii: "u") {
                    let back = at
                    at += 2
                    if let low = hex4(), (0xDC00...0xDFFF).contains(low) {
                        u = 0x10000 + ((u - 0xD800) << 10) + (low - 0xDC00)
                    } else {
                        at = back
                    }
                }
                // Unpaired surrogates can't be held in a Swift string.
                let scalar = Unicode.Scalar(u) ?? "\u{FFFD}"
                out.append(contentsOf: Array(String(Character(scalar)).utf8))
            default: return nil
            }
        }
        return nil
    }

    mutating func number() -> JSON? {
        let start = at
        if peek == UInt8(ascii: "-") { at += 1 }
        guard let first = peek, (0x30...0x39).contains(first) else { return nil }
        at += 1
        if first != 0x30 { while let c = peek, (0x30...0x39).contains(c) { at += 1 } }
        if peek == UInt8(ascii: ".") {
            at += 1
            guard let c = peek, (0x30...0x39).contains(c) else { return nil }
            while let c = peek, (0x30...0x39).contains(c) { at += 1 }
        }
        if peek == UInt8(ascii: "e") || peek == UInt8(ascii: "E") {
            at += 1
            if peek == UInt8(ascii: "+") || peek == UInt8(ascii: "-") { at += 1 }
            guard let c = peek, (0x30...0x39).contains(c) else { return nil }
            while let c = peek, (0x30...0x39).contains(c) { at += 1 }
        }
        let text = String(decoding: UnsafeBufferPointer(rebasing: bytes[start..<at]), as: UTF8.self)
        return Double(text).map(JSON.number)
    }
}

// MARK: Encoding

extension JSON {
    /// As `JSON.stringify`: no whitespace, keys in order.
    var text: String {
        var out = ""
        write(to: &out)
        return out
    }

    private func write(to out: inout String) {
        switch self {
        case .null: out += "null"
        case .bool(let b): out += b ? "true" : "false"
        case .number(let d):
            if d.rounded() == d, abs(d) < 1e21 { out += String(Int64(d)) } else { out += "\(d)" }
        case .string(let s): JSON.quote(s, into: &out)
        case .array(let items):
            out += "["
            for (i, v) in items.enumerated() {
                if i > 0 { out += "," }
                v.write(to: &out)
            }
            out += "]"
        case .object(let pairs):
            out += "{"
            for (i, (k, v)) in pairs.enumerated() {
                if i > 0 { out += "," }
                JSON.quote(k, into: &out)
                out += ":"
                v.write(to: &out)
            }
            out += "}"
        }
    }

    private static let hex = Array("0123456789abcdef")

    static func quote(_ s: String, into out: inout String) {
        out += "\""
        for u in s.unicodeScalars {
            switch u {
            case "\"": out += "\\\""
            case "\\": out += "\\\\"
            case "\u{08}": out += "\\b"
            case "\u{0C}": out += "\\f"
            case "\n": out += "\\n"
            case "\r": out += "\\r"
            case "\t": out += "\\t"
            default:
                if u.value < 0x20 {
                    out += "\\u00"
                    out.append(hex[Int(u.value >> 4)])
                    out.append(hex[Int(u.value & 0xF)])
                } else {
                    out.unicodeScalars.append(u)
                }
            }
        }
        out += "\""
    }

    static func int(_ v: Int64) -> JSON { .number(Double(v)) }
    static func int(_ v: Int) -> JSON { .number(Double(v)) }
}

// MARK: Bytes

/// Compares by UTF-8 bytes.
func compareUTF8(_ a: String, _ b: String) -> Int {
    var i = a.utf8.makeIterator()
    var j = b.utf8.makeIterator()
    while true {
        switch (i.next(), j.next()) {
        case (nil, nil): return 0
        case (nil, _): return -1
        case (_, nil): return 1
        case let (x?, y?): if x != y { return x < y ? -1 : 1 }
        }
    }
}

/// Byte order for ASCII strings such as IDs, clocks, dates and order keys.
@inline(__always)
func compareASCII(_ a: String, _ b: String) -> Int {
    a == b ? 0 : a < b ? -1 : 1
}

func sha256Hex(_ s: String) -> String {
    SHA256.hash(data: Data(s.utf8)).map { String(format: "%02x", $0) }.joined()
}

func randomHex(bytes: Int) -> String {
    var g = SystemRandomNumberGenerator()
    return (0..<bytes).map { _ in String(format: "%02x", UInt8.random(in: 0...255, using: &g)) }.joined()
}
