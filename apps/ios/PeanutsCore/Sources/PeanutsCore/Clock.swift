import Foundation

/// Milliseconds and counter of a hybrid logical clock.
public struct Clock: Hashable, Sendable, Codable, Comparable {
    public var ms: Int64
    public var counter: Int

    public init(_ ms: Int64, _ counter: Int) {
        self.ms = ms
        self.counter = counter
    }

    public static let zero = Clock(0, 0)
    public static func < (a: Clock, b: Clock) -> Bool { (a.ms, a.counter) < (b.ms, b.counter) }

    init(hlc: String) {
        let u = Array(hlc.utf8)
        var ms: Int64 = 0
        for i in 0..<13 { ms = ms * 10 + Int64(u[i] - 0x30) }
        var c = 0
        for i in 14..<18 { c = c << 4 | hexValue(u[i]) }
        self.init(ms, c)
    }

    func hlc(node: String) -> String {
        let m = String(ms)
        let c = String(counter, radix: 16)
        return String(repeating: "0", count: max(0, 13 - m.count)) + m + "-"
            + String(repeating: "0", count: max(0, 4 - c.count)) + c + "-" + node
    }

    /// The next clock at wall time `wall`.
    func tick(wall: Int64) -> Clock {
        if wall > ms { return Clock(wall, 0) }
        return counter == 0xFFFF ? Clock(ms + 1, 0) : Clock(ms, counter + 1)
    }

    func observe(_ hlc: String) -> Clock { Swift.max(self, Clock(hlc: hlc)) }
}

private func hexValue(_ c: UInt8) -> Int {
    c <= 0x39 ? Int(c - 0x30) : Int(c - 0x61 + 10)
}

enum HLC {
    static let min = "0000000000000-0000-0000000000000000"
    static let maxAheadMs: Int64 = 300_000

    static func isValid(_ s: String) -> Bool {
        let u = Array(s.utf8)
        guard u.count == 35, u[13] == 0x2D, u[18] == 0x2D else { return false }
        for i in 0..<13 where !(0x30...0x39).contains(u[i]) { return false }
        for i in 14..<35 where i != 18 && !((0x30...0x39).contains(u[i]) || (0x61...0x66).contains(u[i])) { return false }
        return true
    }

    static func node(_ hlc: String) -> String { String(hlc.dropFirst(19)) }

    static func offset(device: Int64, server: Int64) -> Int64 {
        abs(server - device) > 60_000 ? server - device : 0
    }

    static func needsRestamp(_ hlc: String, node: String, serverTime: Int64) -> Bool {
        let ms = Clock(hlc: hlc).ms
        return ms > serverTime + maxAheadMs || (HLC.node(hlc) == node && ms > serverTime)
    }
}
