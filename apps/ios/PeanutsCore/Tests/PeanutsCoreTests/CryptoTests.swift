import CryptoKit
import Foundation
import Testing
@testable import PeanutsCore

/// Values made by packages/sync: scripts/ios-crypto-fixture.ts.
private let fixture: JSON = {
    let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appending(path: "crypto.json")
    return JSON.parse(try! String(contentsOf: url, encoding: .utf8))!
}()

private extension JSON {
    var items: [JSON] { if case .array(let a) = self { a } else { [] } }
    var data: Data { Base64URL.decode(string!)! }
}

private let tim = Identity(privateKey: fixture["tim"]!["privateKey"]!.data)!
private let ana = Identity(privateKey: fixture["ana"]!["privateKey"]!.data)!
private let personal = fixture["personal"]!.string!
private let ledger = fixture["ledger"]!.string!
private let hlc = "1765000000000-0000-fedcba9876543210"

/// A replica with the keys an identity holds, filled as the client fills it.
private final class World {
    let replica = Replica()
    let ring: LedgerKeys

    init(_ me: Identity = tim) {
        ring = LedgerKeys(me: me, replica: replica)
        ring.setPersonal(personal)
    }

    func put(_ c: Cell) {
        replica.put(c, Client.read(c, keys: ring))
        ring.changed([c.key], dropped: [])
    }

    /// Writes a value, sealed if its record isn't plain.
    func write(_ space: String, _ record: String, _ field: String, _ value: JSON) {
        let key = CellKey(space: space, record: record, field: field)
        let text = CellCrypto.isPlainRecord(record) ? value.text : try! CellCrypto.seal(key, hlc: hlc, text: value.text, with: ring.current(space)!)
        put(Cell(space: space, record: record, field: field, value: text, hlc: hlc))
    }

    func apply(_ writes: JSON) {
        for w in writes.items { write(w["space"]!.string!, w["record"]!.string!, w["field"]!.string!, w["value"]!) }
    }

    /// Verifies and approves Ana for the ledger, as the web app does.
    func trustAna(verify: Bool = true, approve: Bool = true) {
        if verify { write(personal, "v_\(ana.fingerprint)", "publicKey", .string(ana.encodedPublicKey)) }
        if approve { write(personal, approvalRecord(space: ledger, fingerprint: ana.fingerprint), "created", .number(1)) }
    }

    func cell(_ i: Int) -> Cell {
        let c = fixture["cells"]!.items[i]
        return Cell(space: c["space"]!.string!, record: c["record"]!.string!, field: c["field"]!.string!, value: c["value"]!.string!,
                    hlc: c["hlc"]!.string!)
    }

    func open(_ i: Int) -> String? { CellCrypto.open(cell(i), keys: ring) }
}

private func text(_ i: Int) -> String { fixture["cells"]!.items[i]["text"]!.string! }
private let ownKey = fixture["keys"]!.items[0]
private let anaKey = fixture["keys"]!.items[1]

@Suite struct CryptoTests {
    @Test func identity() {
        #expect(tim.encodedPublicKey == fixture["tim"]!["publicKey"]!.string)
        #expect(tim.fingerprint == fixture["tim"]!["fingerprint"]!.string)
        #expect(tim.personalKey.id == fixture["personalKey"]!["id"]!.string)
        #expect(tim.personalKey.bytes == fixture["personalKey"]!["bytes"]!.data)
    }

    @Test func personalSpace() {
        let w = World()
        #expect(w.open(2) == text(2))
        // Only the personal key opens it, and only there
        #expect(CellCrypto.open(w.cell(2), keys: World(ana).ring) == nil)
    }

    @Test func ownKeyOpens() {
        let w = World()
        #expect(w.open(0) == nil)
        w.apply(ownKey["writes"]!)
        #expect(w.open(0) == text(0))
        #expect(w.ring.current(ledger) == Key(id: ownKey["id"]!.string!, bytes: ownKey["bytes"]!.data))
    }

    @Test func memberKeyNeedsVerifiedAndApproved() {
        for (verify, approve) in [(false, false), (true, false), (false, true)] {
            let w = World()
            w.apply(anaKey["writes"]!)
            w.trustAna(verify: verify, approve: approve)
            #expect(w.open(1) == nil, "verify \(verify), approve \(approve)")
        }
        let w = World()
        w.apply(anaKey["writes"]!)
        w.trustAna()
        #expect(w.open(1) == text(1))
    }

    @Test func approvalLaterUnlocks() {
        let w = World()
        w.apply(anaKey["writes"]!)
        #expect(w.open(1) == nil)
        w.trustAna()
        #expect(w.open(1) == text(1))
    }

    @Test func currentKey() {
        let w = World()
        w.apply(ownKey["writes"]!)
        w.apply(anaKey["writes"]!)
        // Not approved: Ana's key is not held, so can't lead
        #expect(w.ring.current(ledger)?.id == ownKey["id"]!.string)
        w.trustAna()
        #expect(w.ring.current(ledger)?.id == anaKey["id"]!.string)
        #expect(w.ring.keysOf(ledger).count == 2)
        w.write(ledger, "u_\(ana.fingerprint)", "removed", .number(2))
        #expect(w.ring.current(ledger)?.id == ownKey["id"]!.string)
        // Still opens what Ana wrote
        #expect(w.open(1) == text(1))
    }

    @Test func excludesRemove() {
        let w = World()
        w.apply(anaKey["writes"]!)
        w.trustAna()
        #expect(w.ring.removed(ledger, "0123456789abcdef0123456789abcdef"))
        #expect(!w.ring.removed(ledger, ana.fingerprint))
    }

    @Test func tamperedWrapFields() {
        let record = "k_\(anaKey["id"]!.string!)"
        for (field, value) in [("created", JSON.number(1765000000002)), ("excludes", JSON.array([]))] {
            let w = World()
            w.apply(anaKey["writes"]!)
            w.trustAna()
            w.write(ledger, record, field, value)
            #expect(w.open(1) == nil, "\(field)")
        }
    }

    @Test func roundTrip() throws {
        let w = World()
        w.apply(ownKey["writes"]!)
        let key = CellKey(space: ledger, record: "a_x", field: "name")
        let sealed = try CellCrypto.seal(key, hlc: hlc, text: "\"Bank\"", with: w.ring.current(ledger)!)
        #expect(sealed.hasPrefix("c1.\(ownKey["id"]!.string!)."))
        #expect(CellCrypto.open(Cell(space: ledger, record: "a_x", field: "name", value: sealed, hlc: hlc), keys: w.ring) == "\"Bank\"")
        // The clock, place and key ID are bound
        #expect(CellCrypto.open(Cell(space: ledger, record: "a_x", field: "note", value: sealed, hlc: hlc), keys: w.ring) == nil)
        #expect(CellCrypto.open(Cell(space: ledger, record: "a_x", field: "name", value: sealed,
                                     hlc: "1765000000001-0000-fedcba9876543210"), keys: w.ring) == nil)
    }

    @Test func recovery() {
        let code = fixture["recovery"]!["code"]!.string!
        #expect(Enrollment.normalizeRecoveryKey(fixture["recovery"]!["typed"]!.string!) == code)
        #expect(Enrollment.normalizeRecoveryKey("0123") == nil)
        #expect(Enrollment.normalizeRecoveryKey(String(code.dropLast()) + "U") == nil)
        let w = World(ana)
        w.apply(fixture["recovery"]!["writes"]!)
        #expect(Enrollment.identityPublicKey(w.replica, personal) == tim.encodedPublicKey)
        #expect(Enrollment.recover(w.replica, space: personal, code: code) == tim)
        #expect(Enrollment.recover(w.replica, space: personal, code: String(code.dropLast()) + "Y") == nil)
    }

    @Test func enrollment() {
        let w = World(ana)
        w.apply(fixture["recovery"]!["writes"]!)
        w.apply(fixture["enrollment"]!["writes"]!)
        let secret = fixture["enrollment"]!["secret"]!.data
        let opened = Enrollment.open(w.replica, space: personal, secret: secret)
        #expect(opened?.identity == tim)
        #expect(opened?.record == fixture["enrollment"]!["record"]!.string)
        #expect(Enrollment.open(w.replica, space: personal, secret: Data(repeating: 1, count: 32)) == nil)
        // Used
        w.write(personal, opened!.record, "identity", .null)
        #expect(Enrollment.open(w.replica, space: personal, secret: secret) == nil)
    }

    @Test func link() {
        let link = Enrollment.parse(fixture["link"]!.string!)
        #expect(link?.server.absoluteString == "https://peanuts.example.com:8443")
        #expect(link?.code == "ABCD-EFGH")
        #expect(link?.secret == fixture["enrollment"]!["secret"]!.data)
        #expect(Enrollment.parse("https://peanuts.example.com/#enroll=ABCD") == nil)
        #expect(Enrollment.parse("ftp://peanuts.example.com/#enroll=ABCD-EFGH.\(String(repeating: "A", count: 43))") == nil)
        #expect(Enrollment.parse("https://peanuts.example.com/#enroll=ABCD-EFGH.\(String(repeating: "A", count: 42))") == nil)
    }

    @Test func sealedIdentity() {
        let key = SymmetricKey(size: .bits256)
        let sealed = SealedIdentity(tim, deviceKey: key)
        #expect(sealed.open(key) == tim)
        #expect(sealed.open(SymmetricKey(size: .bits256)) == nil)
    }
}
