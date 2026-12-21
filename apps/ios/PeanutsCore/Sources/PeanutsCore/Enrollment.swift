import Foundation

/// Taking the person's identity onto this device, docs/sync.md §8.2 and §8.5.
public enum Enrollment {
    private static let alphabet = Array("0123456789ABCDEFGHJKMNPQRSTVWXYZ")

    /// The characters of a typed recovery key; nil if it can't be one.
    public static func normalizeRecoveryKey(_ input: String) -> String? {
        var code = ""
        for ch in input.uppercased() {
            switch ch {
            case " ", "\t", "\n", "-": continue
            case "I", "L": code.append("1")
            case "O": code.append("0")
            default: code.append(ch)
            }
        }
        return code.count == 30 && code.allSatisfy(alphabet.contains) ? code : nil
    }

    /// The public key in a personal space's `identity` record.
    static func identityPublicKey(_ replica: Replica, _ space: String) -> String? {
        replica.value(space, "identity", "publicKey")?.string
    }

    /// The identity of a personal space, unlocked with its recovery key.
    static func recover(_ replica: Replica, space: String, code: String) -> Identity? {
        guard let publicKey = identityPublicKey(replica, space), let sealed = Box(replica.value(space, "identity", "recovery")) else {
            return nil
        }
        let key = Crypto.derive(Data(code.utf8), "peanuts/recovery")
        return checked(Crypto.openBox(key, "peanuts/identity|\(space)|\(publicKey)", sealed), publicKey)
    }

    static func record(secret: Data) -> String { "e_\(Crypto.hex(Crypto.sha256(secret)).prefix(32))" }

    /// The identity an enrollment holds, if it's the personal space's, with the enrollment's record.
    static func open(_ replica: Replica, space: String, secret: Data) -> (identity: Identity, record: String)? {
        let record = record(secret: secret)
        guard let publicKey = identityPublicKey(replica, space), let sealed = Box(replica.value(space, record, "identity")),
              let identity = checked(Crypto.openBox(Crypto.derive(secret, "peanuts/enroll"), "peanuts/enroll|\(space)|\(record)", sealed),
                                     publicKey) else { return nil }
        return (identity, record)
    }

    private static func checked(_ privateKey: Data?, _ publicKey: String) -> Identity? {
        guard let privateKey, let identity = Identity(privateKey: privateKey), identity.encodedPublicKey == publicKey else { return nil }
        return identity
    }

    /// What the web app's "Add a device…" link holds: `https://<host>/…#enroll=<code>.<secret>`.
    public struct Link: Sendable, Equatable {
        /// The server, at the link's origin: the web app and its API share it.
        public var server: URL
        public var code: String
        public var secret: Data
    }

    public static func parse(_ text: String) -> Link? {
        guard let url = URL(string: text.trimmingCharacters(in: .whitespacesAndNewlines)),
              let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http", let host = url.host(), !host.isEmpty,
              let fragment = url.fragment(), fragment.hasPrefix("enroll=") else { return nil }
        let parts = fragment.dropFirst(7).split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 2, !parts[0].isEmpty,
              parts[0].utf8.allSatisfy({ (0x30...0x39).contains($0) || (0x41...0x5A).contains($0) || (0x61...0x7A).contains($0) || $0 == 0x2D }),
              parts[1].utf8.count == 43, let secret = Base64URL.decode(String(parts[1])), secret.count == 32 else { return nil }
        var origin = URLComponents()
        origin.scheme = scheme
        origin.host = host
        origin.port = url.port
        guard let server = origin.url else { return nil }
        return Link(server: server, code: String(parts[0]), secret: secret)
    }
}
