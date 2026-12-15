import Foundation
import Testing
@testable import PeanutsCore

private let vectorsDir = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    .appending(path: "../../../vectors").standardized

private let files = ["clock", "merge", "order", "ids", "clock-ahead", "sync"]

private let loaded: [String: [JSON]] = {
    var out: [String: [JSON]] = [:]
    for f in files {
        let text = try! String(contentsOf: vectorsDir.appending(path: "\(f).json"), encoding: .utf8)
        guard case .array(let cases)? = JSON.parse(text)!["cases"] else { fatalError("bad \(f)") }
        out[f] = cases
    }
    return out
}()

struct Vector: Sendable, CustomTestStringConvertible {
    let file: String
    let id: String
    var testDescription: String { "\(file)#\(id)" }
    var json: JSON { loaded[file]!.first { $0["id"]?.string == id }! }
}

/// The Go server's kind.
private let skipped: Set<String> = ["server"]

private let all: [Vector] = files.flatMap { f in
    loaded[f]!.filter { !skipped.contains($0["kind"]!.string!) }.map { Vector(file: f, id: $0["id"]!.string!) }
}

// MARK: Helpers

private extension JSON {
    var array: [JSON] { if case .array(let a) = self { a } else { [] } }
    var int: Int64 { safeInteger! }
    var stringOrNil: String? { string }
}

private func cell(_ j: JSON) -> Cell {
    Cell(space: j["space"]!.string!, record: j["record"]!.string!, field: j["field"]!.string!, value: j["value"]!.string!,
         hlc: j["hlc"]!.string!)
}

private func cells(_ j: JSON?) -> [Cell] { (j?.array ?? []).map(cell) }

private struct Plain: Hashable, Comparable, CustomStringConvertible {
    let key: String
    let value: String
    let hlc: String
    static func < (a: Plain, b: Plain) -> Bool { a.key < b.key }
    var description: String { "\(key)=\(value)@\(hlc)" }
}

private func asSet(_ cs: [Cell]) -> [Plain] {
    cs.map { Plain(key: "\($0.space)/\($0.record)/\($0.field)", value: $0.value, hlc: $0.hlc) }.sorted()
}

/// Merges cells in the order given.
private func merged(_ cs: [Cell]) -> [Cell] {
    var out: [CellKey: Cell] = [:]
    for c in cs where c.wins(over: out[c.key]) { out[c.key] = c }
    return Array(out.values)
}

private func clock(_ j: JSON) -> Clock { Clock(j.array[0].int, Int(j.array[1].int)) }

// MARK: Tests

@Suite struct Vectors {
    @Test(arguments: all)
    @MainActor
    func vector(_ v: Vector) async throws {
        let c = v.json
        let expect = c["expect"]
        switch c["kind"]!.string! {
        case "tick":
            let last = clock(c["last"]!).tick(wall: c["wall"]!.int)
            #expect(last == clock(expect!["last"]!))
            #expect(last.hlc(node: c["node"]!.string!) == expect!["hlc"]!.string!)
        case "observe":
            #expect(clock(c["last"]!).observe(c["hlc"]!.string!) == clock(expect!))
        case "offset":
            #expect(HLC.offset(device: c["device"]!.int, server: c["server"]!.int) == expect!.int)
        case "hlcValid":
            #expect(HLC.isValid(c["hlc"]!.string!) == expect!.bool!)
        case "compare":
            #expect(compareASCII(c["a"]!.string!, c["b"]!.string!) == Int(expect!.int))
        case "merge":
            let input = cells(c["cells"])
            for order in [input, input.reversed()] {
                #expect(asSet(merged(order)) == asSet(cells(expect!["cells"])))
            }
        case "between":
            #expect(OrderKey.between(c["a"]!.stringOrNil, c["b"]!.stringOrNil) == expect!.string!)
        case "keyValid":
            #expect(OrderKey.isValid(c["key"]!.string!) == expect!.bool!)
        case "id":
            #expect(ID.derived(c["prefix"]!.string!, c["input"]!.string!) == expect!.string!)
        case "clockAhead":
            var local = Dictionary(merged(cells(c["local"]) + cells(c["pulled"])).map { ($0.key, $0) }, uniquingKeysWith: { $1 })
            let queued = c["outbox"]!.array.map { k in
                local[CellKey(space: k.array[0].string!, record: k.array[1].string!, field: k.array[2].string!)]!
            }
            let greatest = cells(c["pulled"]).reduce(Clock.zero) { $0.observe($1.hlc) }
            let (last, restamped) = restampCells(queued, node: c["node"]!.string!, greatestPulled: greatest,
                                                 serverTime: c["serverTime"]!.int)
            for cell in restamped { local[cell.key] = cell }
            #expect(last == clock(expect!["last"]!))
            #expect(asSet(Array(local.values)) == asSet(cells(expect!["local"])))
            #expect(queued.map { local[$0.key]! } == cells(expect!["push"]))
        case "databaseChanged":
            let storage = try Storage(path: ":memory:")
            let local = cells(c["local"])
            try storage.transaction { tx in
                for cell in local { try tx.put(cell) }
                var m = tx.meta
                m.database = String(repeating: "e", count: 32)
                m.cursors = [local[0].space: 9]
                tx.setMeta(m)
            }
            let replica = Replica()
            Client.fill(replica, local, keys: NoKeys(), personal: nil) { _ in }
            var requests: [SyncRequest] = []
            let client = Client(storage: storage, replica: replica, keys: NoKeys(), transport: { request in
                requests.append(request)
                if requests.count > 1 { throw URLError(.notConnectedToInternet) }
                return (409, SyncAnswer(error: "database_changed", serverTime: 1, database: String(repeating: "d", count: 32)))
            }, now: { 1 })
            _ = await client.sync()
            #expect(requests.count >= 2)
            #expect(requests[1].database == String(repeating: "d", count: 32))
            #expect(requests[1].cursors == expect!["cursors"]!.objectCursors)
            #expect(asSet(requests[1].push) == asSet(cells(expect!["outbox"])))
        case let kind:
            Issue.record("unknown kind \(kind)")
        }
    }

    @Test func count() {
        #expect(all.count > 60)
    }
}

private extension JSON {
    var objectCursors: [String: Int64] {
        guard case .object(let pairs) = self else { return [:] }
        return Dictionary(uniqueKeysWithValues: pairs.map { ($0.0, $0.1.int) })
    }
}
