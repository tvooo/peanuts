import Foundation
import Testing
@testable import PeanutsCore

/// Against the real server, with data a TS client wrote: run by apps/web/test/ios.e2e.ts (`npm run test:ios`).
private let path = ProcessInfo.processInfo.environment["PEANUTS_E2E"]
private let input: JSON? = path.flatMap { try? String(contentsOfFile: $0, encoding: .utf8) }.flatMap(JSON.parse)

private func given(_ field: String) -> String { input![field]!.string! }

@MainActor
private func names(_ p: Peanuts) -> [String?] { p.ledgers.map(\.name) }

/// The figures the TS client computed for "Home", a copy of the starter sample.
@MainActor
private func expectFigures(_ p: Peanuts) throws {
    let home = try #require(input?["home"])
    let model = try #require(p.model(home["id"]!.string!))
    #expect(model.toBeBudgeted(month: model.month) == Int(home["ready"]!.safeInteger!))
    guard case .array(let balances)? = home["balances"], !balances.isEmpty else { Issue.record("No balances"); return }
    let want = balances.map { b -> String in
        guard case .array(let v) = b else { return "" }
        return "\(v[0].string!) \(v[1].safeInteger!) \(v[2].safeInteger!)"
    }
    #expect(model.accounts.map { "\($0.id) \(model.balance($0.id).balance) \(model.balance($0.id).cleared)" } == want)
}

private let expected: [String?] = {
    guard case .array(let items)? = input?["ledgers"] else { return [] }
    return items.map(\.string)
}()

/// Adds a transaction with a new payee and edits it, and moves money, deletes the move and undoes that, in "Home";
/// ios.e2e.ts checks what the web reads of them.
@MainActor
private func addsAndMoves(_ p: Peanuts) async throws {
    let space = try #require(input?["home"]?["id"]?.string)
    #expect(p.canWrite(space))
    let model = try #require(p.model(space))
    let account = try #require(model.accounts.first { $0.type == .budget && !$0.archived }).id
    let envelope = try #require(model.sections.first { !$0.envelopes.isEmpty }?.envelopes.first).id
    let entry = LedgerModel.NewEntry(account: account, date: model.today, payee: .new("Bäckerei"), envelope: envelope,
                                     amount: -1234, note: "e2e")
    let added = try p.add(entry, in: space).record
    var edited = try #require(p.model(space)?.entry(added))
    edited.amount = -2345
    #expect(try p.edit(added, to: edited, in: space) != nil)
    #expect(try p.edit(added, to: edited, in: space) == nil)
    let moved = try #require(try p.move(500, from: LedgerModel.inflow, to: envelope, month: model.month, note: "e2e", in: space)).record
    try p.undo(try p.delete(moved, in: space))
    let after = try #require(p.model(space))
    #expect(after.register(account).contains { $0.id == added && $0.amount == -2345 && $0.payee == "Bäckerei" })
    #expect(after.moves(envelope: envelope, month: model.month).contains { $0.id == moved && $0.amount == 500 })
    #expect(p.pending > 0)
    await p.sync()
    #expect(p.pending == 0)
}

@Suite(.serialized, .enabled(if: input != nil))
@MainActor
struct RealServer {
    @Test func pairsAndEnrollsByLink() async throws {
        let dir = URL(fileURLWithPath: path!).deletingLastPathComponent().appending(path: "ios")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let secrets = MemorySecretStore()
        let link = try #require(Enrollment.parse(given("link")))
        do {
            let p = try await Peanuts.open(directory: dir, secrets: secrets)
            try await p.pair(link: link, device: "iPhone")
            #expect(p.phase == .idle)
            #expect(p.setup == .ready)
            #expect(!p.linkFailed)
            #expect(p.fingerprint == given("fingerprint"))
            #expect(p.paired?.name == "Tim")
            #expect(names(p) == expected)
            #expect(p.ledgers.last?.id == given("waiting"))
            try expectFigures(p)
            #expect(p.pending == 0)
            try await addsAndMoves(p)
            // The code is used
            await #expect(throws: Peanuts.PairError.badCode) { try await p.pair(link: link, device: "iPhone") }
            await p.close()
        }
        // A launch reads with the identity under the device key
        let p = try await Peanuts.open(directory: dir, secrets: secrets)
        #expect(p.setup == .ready)
        #expect(names(p) == expected)
        await p.sync()
        #expect(p.setup == .ready)
        #expect(names(p) == expected)

        // A revoked token: unpaired, keeping data
        secrets.set("token", "0000")
        await p.sync()
        #expect(p.phase == .unpaired)
        #expect(names(p) == expected)
        await p.close()
    }

    @Test func pairsAndEnrollsByRecoveryKey() async throws {
        let secrets = MemorySecretStore()
        let p = try await Peanuts.open(directory: nil, secrets: secrets)
        await #expect(throws: Peanuts.PairError.noServer) { try await p.pair(code: given("code"), device: "iPad") }
        try p.setServer(URL(string: given("server")))
        await #expect(throws: Peanuts.PairError.badCode) { try await p.pair(code: "WRONG-CODE", device: "iPad") }
        try await p.pair(code: given("code"), device: "iPad")
        #expect(p.phase == .idle)
        #expect(p.setup == .enroll)
        #expect(names(p) == expected.map { _ in nil })
        #expect(try !p.enroll(recoveryKey: String(repeating: "0", count: 30)))
        #expect(try p.enroll(recoveryKey: given("recovery")))
        #expect(p.setup == .ready)
        #expect(names(p) == expected)
        await p.sync()
        #expect(p.pending == 0)

        // Paired as someone else: holds until the data is discarded
        try await p.pair(code: given("anaCode"), device: "iPad")
        #expect(p.phase == .wrongPerson)
        #expect(names(p) == expected)
        try p.discardLocalData()
        await p.sync()
        #expect(p.phase == .idle)
        #expect(p.owner?.name == "Ana")
        #expect(p.setup == .enroll)
        #expect(p.fingerprint == nil)
        #expect(!p.ledgers.contains { $0.name != nil })
        await p.close()
    }
}
