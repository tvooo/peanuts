import CryptoKit
import Foundation

/// A 256-bit key and its ID, 32 lowercase hex digits.
public struct Key: Sendable, Equatable {
    public let id: String
    public let bytes: Data
}

/// Unpadded base64url, as `@scure/base`'s `base64urlnopad`.
enum Base64URL {
    static func encode(_ data: Data) -> String {
        var s = data.base64EncodedString()
        s = s.replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
        while s.hasSuffix("=") { s.removeLast() }
        return s
    }

    static func decode(_ text: String) -> Data? {
        let ok = text.utf8.allSatisfy {
            (0x30...0x39).contains($0) || (0x41...0x5A).contains($0) || (0x61...0x7A).contains($0) || $0 == 0x2D || $0 == 0x5F
        }
        let rest = text.utf8.count % 4
        guard ok, rest != 1 else { return nil }
        var s = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        if rest > 0 { s += String(repeating: "=", count: 4 - rest) }
        return Data(base64Encoded: s)
    }
}

enum Crypto {
    static func sha256(_ data: Data) -> Data { Data(SHA256.hash(data: data)) }

    static func hex(_ data: Data) -> String { data.map { String(format: "%02x", $0) }.joined() }

    static func random(_ count: Int) -> Data {
        var g = SystemRandomNumberGenerator()
        return Data((0..<count).map { _ in UInt8.random(in: 0...255, using: &g) })
    }

    /// `HKDF(ikm, info)` of docs/sync.md §8.1: HKDF-SHA256, an empty salt, 32 bytes.
    static func derive(_ ikm: Data, _ info: String) -> Data {
        HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: ikm), salt: Data(), info: Data(info.utf8),
                               outputByteCount: 32).withUnsafeBytes { Data($0) }
    }

    /// The X25519 shared secret; nil for a key that isn't one.
    static func agree(_ privateKey: Data, _ publicKey: Data) -> Data? {
        guard let me = try? Curve25519.KeyAgreement.PrivateKey(rawRepresentation: privateKey),
              let them = try? Curve25519.KeyAgreement.PublicKey(rawRepresentation: publicKey),
              let secret = try? me.sharedSecretFromKeyAgreement(with: them) else { return nil }
        return secret.withUnsafeBytes { Data($0) }
    }

    /// `seal(key, ad, plaintext)` of §8.1.
    static func sealBox(_ key: Data, _ ad: String, _ plaintext: Data) -> Box {
        let sealed = try! ChaChaPoly.seal(plaintext, using: SymmetricKey(data: key), authenticating: Data(ad.utf8))
        return Box(nonce: Base64URL.encode(Data(sealed.nonce)), box: Base64URL.encode(sealed.ciphertext + sealed.tag))
    }

    static func openBox(_ key: Data, _ ad: String, _ box: Box) -> Data? {
        guard let nonce = Base64URL.decode(box.nonce), nonce.count == 12, let body = Base64URL.decode(box.box), body.count >= 16,
              let sealed = try? ChaChaPoly.SealedBox(combined: nonce + body) else { return nil }
        return try? ChaChaPoly.open(sealed, using: SymmetricKey(data: key), authenticating: Data(ad.utf8))
    }
}

/// `{"nonce":"…","box":"…"}`, both unpadded base64url.
struct Box: Sendable, Equatable {
    var nonce: String
    var box: String

    init(nonce: String, box: String) {
        self.nonce = nonce
        self.box = box
    }

    init?(_ j: JSON?) {
        guard let nonce = j?["nonce"]?.string, let box = j?["box"]?.string else { return nil }
        self.init(nonce: nonce, box: box)
    }
}

/// Cell values, docs/sync.md §7.
enum CellCrypto {
    static let maxPlaintextBytes = 49000

    /// Identity, enrollment, member and key records, whose values aren't encrypted.
    static func isPlainRecord(_ record: String) -> Bool {
        record == "identity" || record.hasPrefix("e_") || record.hasPrefix("u_") || record.hasPrefix("k_")
    }

    private static func ad(_ space: String, _ record: String, _ field: String, _ hlc: String, _ keyId: String) -> Data {
        Data("peanuts/c1|\(space)|\(record)|\(field)|\(hlc)|\(keyId)".utf8)
    }

    /// The key ID of a wire value, unchecked: an unknown ID finds no key.
    static func keyId(of value: String) -> String? {
        let u = Array(value.utf8.prefix(36))
        guard u.count == 36, value.hasPrefix("c1."), u[35] == 0x2E else { return nil }
        return String(decoding: u[3..<35], as: UTF8.self)
    }

    /// The wire value of a cell whose plaintext is `text`.
    static func seal(_ key: CellKey, hlc: String, text: String, with k: Key) throws -> String {
        guard text.utf8.count <= maxPlaintextBytes else {
            throw StorageError(description: "\(key.field) is longer than \(maxPlaintextBytes) bytes")
        }
        let sealed = try ChaChaPoly.seal(Data(text.utf8), using: SymmetricKey(data: k.bytes),
                                         authenticating: ad(key.space, key.record, key.field, hlc, k.id))
        return "c1.\(k.id).\(Base64URL.encode(sealed.combined))"
    }

    /// The plaintext of a cell's wire value; nil if it doesn't decrypt.
    static func open(_ c: Cell, keys: some KeyRing) -> String? {
        guard let id = keyId(of: c.value), let bytes = keys.get(id, space: c.space),
              let payload = Base64URL.decode(String(decoding: c.value.utf8.dropFirst(36), as: UTF8.self)), payload.count >= 28,
              let sealed = try? ChaChaPoly.SealedBox(combined: payload),
              let plain = try? ChaChaPoly.open(sealed, using: SymmetricKey(data: bytes),
                                               authenticating: ad(c.space, c.record, c.field, c.hlc, id)) else { return nil }
        return String(data: plain, encoding: .utf8)
    }
}

/// The keys a device holds.
public protocol KeyRing: AnyObject, Sendable {
    /// The key new values in a space are written with.
    func current(_ space: String) -> Key?
    /// A held key of a space, by ID.
    func get(_ id: String, space: String) -> Data?
}

/// A person's X25519 keypair, docs/sync.md §8.2.
public struct Identity: Sendable, Equatable {
    public let privateKey: Data
    public let publicKey: Data
    public let fingerprint: String

    public init?(privateKey: Data) {
        guard privateKey.count == 32, let k = try? Curve25519.KeyAgreement.PrivateKey(rawRepresentation: privateKey) else {
            return nil
        }
        self.privateKey = privateKey
        publicKey = k.publicKey.rawRepresentation
        fingerprint = Identity.fingerprint(of: publicKey)
    }

    /// The first 32 hex digits of SHA-256 of the public key.
    public static func fingerprint(of publicKey: Data) -> String { String(Crypto.hex(Crypto.sha256(publicKey)).prefix(32)) }

    public var encodedPublicKey: String { Base64URL.encode(publicKey) }

    /// The key of the person's own space.
    var personalKey: Key {
        Key(id: String(sha256Hex("personal|\(fingerprint)").prefix(32)), bytes: Crypto.derive(privateKey, "peanuts/personal"))
    }
}

/// A public key in unpadded base64url; nil unless 32 bytes.
func decodeKey(_ j: JSON?) -> Data? {
    guard let text = j?.string, let bytes = Base64URL.decode(text), bytes.count == 32 else { return nil }
    return bytes
}

/// The private key under the device key, as the device keeps it (docs/sync.md §8.2).
struct SealedIdentity: Codable, Equatable {
    var publicKey: String
    /// AES-GCM nonce ‖ ciphertext ‖ tag, base64.
    var data: String

    init(_ identity: Identity, deviceKey: SymmetricKey) {
        publicKey = identity.encodedPublicKey
        let sealed = try! AES.GCM.seal(identity.privateKey, using: deviceKey, authenticating: Self.ad(publicKey))
        data = sealed.combined!.base64EncodedString()
    }

    func open(_ deviceKey: SymmetricKey) -> Identity? {
        guard let combined = Data(base64Encoded: data), let box = try? AES.GCM.SealedBox(combined: combined),
              let plain = try? AES.GCM.open(box, using: deviceKey, authenticating: Self.ad(publicKey)),
              let identity = Identity(privateKey: plain), identity.encodedPublicKey == publicKey else { return nil }
        return identity
    }

    private static func ad(_ publicKey: String) -> Data { Data("peanuts/device|\(publicKey)".utf8) }
}

/// A number as JavaScript writes it in a template string, for associated data.
func jsNumber(_ d: Double) -> String {
    if d.rounded() == d, abs(d) < 1e21 { return String(Int64(d)) }
    return "\(d)"
}
