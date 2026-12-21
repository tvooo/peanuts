import Foundation
import Testing
@testable import PeanutsCore

/// Written by apps/web/test/ios-golden.ts (`npm run ios:golden`): cells, and what the web's `Ledger` computes from them.
private let goldenDir = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appending(path: "golden")
private let space = "s_" + String(repeating: "0", count: 32)
/// anon-budget.json's, kept out of git with it.
private let hasAnon = FileManager.default.fileExists(atPath: goldenDir.appending(path: "anon.json").path)

private extension JSON {
    var items: [JSON] { if case .array(let a) = self { a } else { [] } }
    subscript(i: Int) -> JSON { items[i] }
    var int: Int { Int(safeInteger!) }
    var pairs: [(String, JSON)] { if case .object(let p) = self { p } else { [] } }
}

/// A golden ledger, with records added.
private func load(_ name: String, adding extra: [(String, JSON)] = []) throws -> (JSON, LedgerModel) {
    let g = try #require(JSON.parse(try String(contentsOf: goldenDir.appending(path: "\(name).json"), encoding: .utf8)))
    let untouched = Set(g["untouched"]!.items.compactMap(\.string))
    let replica = Replica()
    replica.batch {
        for (record, fields) in g["records"]!.pairs + extra {
            let hlc = untouched.contains(record) ? HLC.min : "1765000000000-0000-0123456789abcdef"
            for (field, value) in fields.pairs {
                replica.put(Cell(space: space, record: record, field: field, value: value.text, hlc: hlc), value)
            }
        }
    }
    return (g, try #require(LedgerModel(replica, space: space, today: g["today"]!.string!)))
}

/// Where the model differs from the golden figures.
private func differences(_ g: JSON, _ m: LedgerModel) -> [String] {
    var out: [String] = []
    func check<T: Equatable>(_ what: String, _ got: T, _ want: T) {
        if got != want { out.append("\(what): got \(got), want \(want)") }
    }
    check("name", m.name, g["name"]!.string!)
    check("hidden", m.hidden.sorted(), g["hidden"]!.items.map { $0.string! })
    check("orphans", m.orphans, g["orphans"]!.int)

    check("accounts", m.accounts.map(\.id), g["accounts"]!.items.map { $0[0].string! })
    for a in g["accounts"]!.items {
        let id = a[0].string!
        let got = m.account(id)
        check("account \(id)", [got?.name ?? "-", got?.type.rawValue ?? "-", "\(got?.archived ?? false)"],
              [a[1].string!, a[2].string!, "\(a[3].bool!)"])
        let b = m.balance(id)
        check("balance \(id)", [b.balance, b.cleared], [a[4].int, a[5].int])
        check("uncategorized \(id)", [m.uncategorized(id), m.register(id).count(where: \.uncategorized)], [a[6].int, a[6].int])
    }

    let sections = m.sections.map { s in [s.group?.id ?? "-", s.name] + s.envelopes.flatMap { [$0.id, $0.name] } }
    let wantSections = g["sections"]!.items.map { s in
        [s[0].string ?? "-", s[1].string!] + s[2].items.flatMap { [$0[0].string!, $0[1].string!] }
    }
    check("sections", sections, wantSections)
    check("archived", m.archivedEnvelopes.map(\.id), g["archived"]!.items.map { $0.string! })

    let envelopes = g["envelopes"]!.items.map { $0.string! }
    check("envelopes", m.envelopes.map(\.id).filter { $0 != LedgerModel.inflow }, envelopes)
    for (month, v) in g["budget"]!.pairs {
        let index = PlainDate.month(.string(month))!
        check("\(month) to be budgeted", m.toBeBudgeted(month: index), v[0].int)
        let figures = m.figures(month: index)
        if let inflow = figures[LedgerModel.inflow] {
            check("\(month) inflow", [inflow.activity, inflow.available], v[1].items.map(\.int))
        }
        let b = m.breakdown(month: index)
        let previous = m.figures(month: index - 1)[LedgerModel.inflow]?.available
        check("\(month) breakdown", [b?.rollover, b?.inflow, b?.assigned, b?.future, b?.available],
              [previous, figures[LedgerModel.inflow]?.activity, v[2][0].int, v[2][1].int, v[0].int])
        for (i, id) in envelopes.enumerated() {
            let f = figures[id]
            check("\(month) \(id)", [f?.assigned, f?.activity, f?.available], v[3][i].items.map { Optional($0.int) })
        }
        for id in envelopes + [LedgerModel.inflow] where figures[id] != nil {
            check("\(month) \(id) activity rows", m.activity(envelope: id, month: index).reduce(0) { $0 + $1.amount },
                  figures[id]!.activity)
        }
    }

    let details = m.envelopes.filter { $0.id != LedgerModel.inflow }.map { e in
        [e.id, e.note, m.goal(envelope: e.id).map { "\($0.id) \($0.kind.rawValue) \($0.target)" } ?? "-"]
    }
    check("details", details, g["details"]!.items.map { d in
        [d[0].string!, d[1].string!, d[2].items.isEmpty ? "-" : "\(d[2][0].string!) \(d[2][1].string!) \(d[2][2].int)"]
    })
    check("savings", m.savingsGoals.map(\.id), g["savings"]!.items.map { $0.string! })
    check("favorites", m.favorites.map(\.id), g["favorites"]!.items.map { $0.string! })
    // An entry saved as it was read changes nothing, from either side of a transfer
    for t in m.transactions {
        check("edit \(t.id) unchanged", m.writes(editing: t.id, to: m.entry(t.id)!, now: 0)?.writes.count, 0)
    }
    for x in m.transfers {
        for side in [x.from, x.to] {
            check("edit \(x.id) from \(side) unchanged", m.writes(editing: x.id, to: m.entry(x.id, account: side)!, now: 0)?.writes.count, 0)
        }
    }
    check("payees", m.allPayees.map { "\($0.id) \($0.name) \(m.lastEnvelope(payee: $0.id) ?? "-")" }.sorted(),
          g["payees"]!.items.map { "\($0[0].string!) \($0[1].string!) \($0[2].string ?? "-")" })
    for (month, list) in g["moves"]!.pairs {
        let index = PlainDate.month(.string(month))!
        var want: [String: [String]] = [:]
        for e in list.items {
            want[e[0].string!] = e[1].items.map { "\($0[0].string!) \($0[1].string ?? "-") \($0[2].int) \($0[3].string!) \($0[4].int)" }
        }
        for id in envelopes {
            let got = m.moves(envelope: id, month: index).map { "\($0.id) \($0.other ?? "-") \($0.amount) \($0.note) \($0.created)" }
            check("\(month) \(id) moves", got, want[id] ?? [])
        }
    }

    let rows = { (r: [String]) in r.joined(separator: " | ") }
    var want: [String: [String]] = [:]
    for r in g["register"]!.items {
        let fields = [r[1].string!, r[2].string ?? "-", r[3].string!, r[4].string!, r[5].string!, "\(r[6].int)", "\(r[7].bool!)",
                      "\(r[8].bool!)"]
        want[r[0].string!, default: []].append(rows(fields))
    }
    for a in m.accounts {
        let got = m.register(a.id).map { r in
            rows([r.id, r.date ?? "-", r.payee, r.envelope, r.note, "\(r.amount)", "\(r.cleared)", "\(r.incomplete)"])
        }
        let expected = want[a.id] ?? []
        if got != expected {
            let first = zip(got, expected).first { $0 != $1 }
            out.append("register \(a.id): \(got.count) rows, want \(expected.count); first difference: \(first.map { "\($0.0) ≠ \($0.1)" } ?? "-")")
        }
    }
    return out
}

@Suite struct LedgerTests {
    @Test(arguments: ["starter", "solo", "household", "edge"])
    func golden(_ name: String) throws {
        let (g, model) = try load(name)
        let found = differences(g, model)
        #expect(found.isEmpty, "\(found.count) differences: \(found.prefix(10).joined(separator: "\n"))")
    }

    @Test(.enabled(if: hasAnon))
    func anon() throws {
        let (g, model) = try load("anon")
        let found = differences(g, model)
        #expect(found.isEmpty, "\(found.count) differences: \(found.prefix(10).joined(separator: "\n"))")
    }

    /// Entries, moves, envelopes and groups make the cells the web makes for them.
    @Test func made() throws {
        let (_, model) = try load("starter")
        let cases = try #require(JSON.parse(try String(contentsOf: goldenDir.appending(path: "made.json"), encoding: .utf8)))
        #expect(cases["cases"]!.items.count == 18)
        let cells = { (writes: [Write]) in writes.map { "\($0.key.record) \($0.key.field) \($0.value.text)" }.sorted() }
        let golden = { (cells: JSON?) in (cells?.items ?? []).map { "\($0[0].string!) \($0[1].string!) \($0[2].text)" }.sorted() }
        for c in cases["cases"]!.items {
            let ids = Dictionary(uniqueKeysWithValues: c["ids"]!.pairs.map { ($0.0, $0.1.string!) })
            let newId = { (prefix: String) in ids[prefix]! }
            let now = c["now"]!.int
            let made: [Write]?
            var undo: [Write]?
            if c["kind"]!.string == "move" {
                made = model.writes(move: c["amount"]!.int, from: c["from"]!.string!, to: c["to"]!.string!,
                                    month: PlainDate.month(c["month"])!, note: c["note"]!.string!, by: c["by"]!.string,
                                    now: now, newId: newId)?.writes
            } else if c["kind"]!.string == "delete" {
                (made, undo) = model.writes(deleting: c["record"]!.string!)
            } else if c["kind"]!.string == "envelope" {
                made = model.writes(newEnvelope: c["label"]!.string!, group: c["group"]!.string, now: now, newId: newId).writes
            } else if c["kind"]!.string == "group" {
                made = model.writes(newGroup: c["label"]!.string!, now: now, newId: newId).writes
            } else if c["kind"]!.string == "favorite" {
                (made, undo) = try #require(model.writes(favorite: c["favorite"]!.bool!, envelope: c["record"]!.string!))
            } else {
                let p = c["payee"]!
                let payee: LedgerModel.NewEntry.Payee =
                    if let id = p["existing"]?.string { .existing(id) }
                    else if let name = p["new"]?.string { .new(name) }
                    else if let id = p["account"]?.string { .account(id) }
                    else { .none }
                let entry = LedgerModel.NewEntry(account: c["account"]!.string!, date: c["date"]!.string!, payee: payee,
                                                 envelope: c["envelope"]!.string, amount: c["amount"]!.int,
                                                 note: c["note"]!.string!, cleared: c["cleared"]!.bool!)
                if c["kind"]!.string == "edit" {
                    let edited = model.writes(editing: c["record"]!.string!, to: entry, now: now, newId: newId)
                    (made, undo) = (edited?.writes, edited?.undo)
                } else {
                    made = model.writes(entry, now: now, newId: newId).writes
                }
            }
            #expect(cells(made ?? []) == golden(c["writes"]), "\(c["name"]!.string!)")
            #expect(cells(undo ?? []) == golden(c["undo"]), "\(c["name"]!.string!) undo")
            #expect((made ?? []).allSatisfy { $0.key.space == model.space })
        }
    }

    /// An envelope that doesn't count is kept when the sheet, not showing it, gives none.
    @Test func keepsEnvelopesThatDontCount() throws {
        let (g, starter) = try load("starter")
        let pension = try #require(starter.accounts.first { $0.type == .tracking }).id
        let giro = try #require(starter.accounts.first { $0.type == .budget && !$0.archived }).id
        let wallet = try #require(starter.accounts.first { $0.type == .budget && $0.id != giro }).id
        let envelope = try #require(starter.sections.first?.envelopes.first).id
        let t = "t_" + String(repeating: "a", count: 32)
        let x = "x_" + String(repeating: "b", count: 32)
        let posting = JSON.object([("envelope", .string(envelope)), ("amount", .int(-100)), ("note", .string(""))])
        let (_, model) = try load("starter", adding: [
            (t, .object([("account", .string(pension)), ("date", g["today"]!), ("postings", .array([posting])), ("created", .int(1))])),
            (x, .object([("date", g["today"]!), ("from", .string(giro)), ("to", .string(wallet)), ("amount", .int(100)),
                         ("envelope", .string(envelope)), ("created", .int(1))])),
        ])
        for record in [t, x] {
            var entry = try #require(model.entry(record))
            #expect(entry.envelope == envelope)
            entry.envelope = nil
            #expect(model.writes(editing: record, to: entry, now: 0)?.writes.count == 0, "\(record)")
        }
    }

    @Test func frequentPayees() throws {
        let (_, model) = try load("household")
        let top = model.frequentPayees(limit: 5)
        #expect(top.count == 5)
        #expect(Set(top.map(\.id)).count == 5)
        let used = Set(model.transactions.compactMap(\.payee))
        #expect(top.allSatisfy { used.contains($0.id) })
    }

    @Test func currency() {
        #expect(formatCurrency(0) == "0,00 €")
        #expect(formatCurrency(5) == "0,05 €")
        #expect(formatCurrency(-123_456) == "-1.234,56 €")
        #expect(formatCurrency(100_000_000) == "1.000.000,00 €")
        #expect(formatCurrency(-99) == "-0,99 €")
    }

    @Test func plainDates() {
        #expect(PlainDate.date(.string("2024-02-29")) == "2024-02-29")
        #expect(PlainDate.date(.string("2026-02-29")) == nil)
        #expect(PlainDate.date(.string("0099-01-01")) == nil)
        #expect(PlainDate.month(.string("0050-03")) == 1950 * 12 + 2)
        #expect(PlainDate.string(PlainDate.day("2026-12-09")) == "2026-12-09")
        #expect(PlainDate.weekday(PlainDate.day("2026-12-07")) == 1)
        #expect(PlainDate.monthString(2026 * 12 + 11) == "2026-12")
    }
}
