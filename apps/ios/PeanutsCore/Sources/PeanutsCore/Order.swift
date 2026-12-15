/// Order keys, docs/sync.md §9.6.
public enum OrderKey {
    private static let digits = Array("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz".utf8)
    private static let heads = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz".utf8)
    private static let zero = UInt8(ascii: "0")
    private static let smallest = [UInt8(ascii: "A")] + Array(repeating: zero, count: 26)

    private static let value: [Int] = {
        var v = [Int](repeating: -1, count: 256)
        for (i, d) in digits.enumerated() { v[Int(d)] = i }
        return v
    }()

    private static func headIndex(_ h: UInt8) -> Int? {
        switch h {
        case 0x41...0x5A: Int(h - 0x41)
        case 0x61...0x7A: Int(h - 0x61) + 26
        default: nil
        }
    }

    private static func intLength(_ h: UInt8) -> Int {
        let i = headIndex(h)!
        return i < 26 ? 26 - i + 1 : i - 26 + 2
    }

    public static func isValid(_ s: String) -> Bool {
        let u = Array(s.utf8)
        guard u.count >= 2, headIndex(u[0]) != nil, u.dropFirst().allSatisfy({ value[Int($0)] >= 0 }) else { return false }
        let n = intLength(u[0])
        return u.count >= n && !(u.count > n && u.last == zero) && u != smallest
    }

    /// A key between `a` and `b`, `a < b`; nil is an open end.
    public static func between(_ a: String?, _ b: String?) -> String {
        String(decoding: between(a.map { Array($0.utf8) }, b.map { Array($0.utf8) }), as: UTF8.self)
    }

    private static func between(_ a: [UInt8]?, _ b: [UInt8]?) -> [UInt8] {
        switch (a, b) {
        case (nil, nil):
            return [UInt8(ascii: "a"), zero]
        case (nil, let b?):
            let ib = Array(b.prefix(intLength(b[0])))
            let fb = Array(b.dropFirst(ib.count))
            if ib == smallest { return ib + mid([], fb[...]) }
            if ib.lexicographicallyPrecedes(b) { return ib }
            guard let d = dec(ib) else { preconditionFailure("cannot decrement any more") }
            return d
        case (let a?, nil):
            let ia = Array(a.prefix(intLength(a[0])))
            if let i = inc(ia) { return i }
            return ia + mid(a.dropFirst(ia.count), nil)
        case (let a?, let b?):
            let ia = Array(a.prefix(intLength(a[0])))
            let ib = Array(b.prefix(intLength(b[0])))
            if ia == ib { return ia + mid(a.dropFirst(ia.count), b.dropFirst(ib.count)) }
            guard let i = inc(ia) else { preconditionFailure("cannot increment any more") }
            if i.lexicographicallyPrecedes(b) { return i }
            return ia + mid(a.dropFirst(ia.count), nil)
        }
    }

    private static func mid(_ a: ArraySlice<UInt8>, _ b: ArraySlice<UInt8>?) -> [UInt8] {
        if let b, !b.isEmpty {
            var n = 0
            while n < b.count, (n < a.count ? a[a.startIndex + n] : zero) == b[b.startIndex + n] { n += 1 }
            if n > 0 {
                return Array(b.prefix(n)) + mid(a.dropFirst(n), b.dropFirst(n))
            }
        }
        let x = a.first.map { value[Int($0)] } ?? 0
        let y = b.flatMap { $0.first.map { value[Int($0)] } } ?? digits.count
        if y - x > 1 { return [digits[(x + y + 1) / 2]] }
        if let b, b.count > 1 { return [b.first!] }
        return [digits[x]] + mid(a.dropFirst(), nil)
    }

    private static func inc(_ x: [UInt8]) -> [UInt8]? {
        var out = x
        for i in stride(from: x.count - 1, through: 1, by: -1) {
            let d = value[Int(x[i])] + 1
            if d < digits.count {
                out[i] = digits[d]
                return out
            }
            out[i] = zero
        }
        let h = headIndex(x[0])!
        if h == heads.count - 1 { return nil }
        let head = heads[h + 1]
        let delta = intLength(head) - intLength(x[0])
        let rest = Array(out.dropFirst())
        return [head] + (delta > 0 ? rest + [zero] : delta < 0 ? Array(rest.dropFirst()) : rest)
    }

    private static func dec(_ x: [UInt8]) -> [UInt8]? {
        let last = digits[digits.count - 1]
        var out = x
        for i in stride(from: x.count - 1, through: 1, by: -1) {
            let d = value[Int(x[i])] - 1
            if d >= 0 {
                out[i] = digits[d]
                return out
            }
            out[i] = last
        }
        let h = headIndex(x[0])!
        if h == 0 { return nil }
        let head = heads[h - 1]
        let delta = intLength(head) - intLength(x[0])
        let rest = Array(out.dropFirst())
        return [head] + (delta > 0 ? rest + [last] : delta < 0 ? Array(rest.dropFirst()) : rest)
    }

    /// Keys so that an item lands at `index` of `siblings` (shown order, without the item):
    /// the item's key and new keys for the fewest siblings that make room.
    static func at<T>(_ siblings: [(item: T, key: String?)], _ index: Int) -> (key: String, siblings: [(item: T, key: String)]) {
        let n = siblings.count
        func key(_ i: Int) -> String? { i >= 0 && i < n ? siblings[i].key : nil }
        func usable(_ from: Int, _ to: Int) -> (a: String?, b: String?)? {
            let a = from < 0 ? nil : key(from)
            let b = to >= n ? nil : key(to)
            if (from >= 0 && a == nil) || (to < n && b == nil) { return nil }
            if let a, let b, a >= b { return nil }
            return (a, b)
        }
        for width in 0...n {
            for before in 0...width {
                let from = index - 1 - before
                let to = index + width - before
                if from < -1 || to > n { continue }
                guard let room = usable(from, to) else { continue }
                var written: [(item: T, key: String)] = []
                var own = ""
                var last = room.a
                var i = from + 1
                while i <= to {
                    if i == index {
                        own = between(last, room.b)
                        last = own
                    }
                    if i < to {
                        let k = between(last, room.b)
                        last = k
                        written.append((siblings[i].item, k))
                    }
                    i += 1
                }
                return (own, written)
            }
        }
        preconditionFailure("rewriting every key always makes room")
    }
}
