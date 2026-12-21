import PeanutsCore
import SwiftUI
import UIKit

/// The pairing and setup forms' state.
@Observable
final class Pairing {
    var server = ""
    /// A code, or a link pasted in its place.
    var code = ""
    var device = UIDevice.current.name
    var recoveryKey = ""
    var busy = false
    var error: String?

    /// `https://` is assumed without a scheme; a trailing slash is dropped.
    static func url(_ text: String) -> URL? {
        var t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if t.isEmpty { return nil }
        if !t.contains("://") { t = "https://" + t }
        while t.hasSuffix("/") { t.removeLast() }
        guard let u = URL(string: t), let scheme = u.scheme?.lowercased(), scheme == "http" || scheme == "https",
              let host = u.host(), !host.isEmpty else { return nil }
        return u
    }

    func load(_ peanuts: Peanuts) {
        if server.isEmpty { server = peanuts.serverURL?.absoluteString ?? "" }
    }

    private var deviceName: String {
        let name = device.trimmingCharacters(in: .whitespacesAndNewlines)
        return name.isEmpty ? UIDevice.current.name : name
    }

    /// Pairs and enrolls with a scanned or pasted link.
    func pair(link: Enrollment.Link, _ peanuts: Peanuts) async {
        // A code works once: a second attempt with it would fail and hide the first one's result
        guard !busy else { return }
        error = nil
        busy = true
        defer { busy = false }
        do {
            try await peanuts.pair(link: link, device: deviceName)
            server = link.server.absoluteString
            code = ""
        } catch {
            self.error = Self.message(error)
        }
    }

    /// Pairs with the server and code typed, or with a pasted link.
    func pair(_ peanuts: Peanuts) async {
        guard !busy else { return }
        if let link = Enrollment.parse(code.trimmingCharacters(in: .whitespacesAndNewlines)) {
            await pair(link: link, peanuts)
            return
        }
        error = nil
        guard let url = Self.url(server) else {
            error = "That isn’t a server address."
            return
        }
        server = url.absoluteString
        busy = true
        defer { busy = false }
        do {
            if url != peanuts.serverURL { try peanuts.setServer(url) }
            try await peanuts.pair(code: code, device: deviceName)
            code = ""
        } catch let e as Peanuts.PairError {
            error = Self.message(e)
        } catch {
            self.error = "\(error)"
        }
    }

    func enroll(_ peanuts: Peanuts) {
        error = nil
        do {
            if try peanuts.enroll(recoveryKey: recoveryKey) {
                recoveryKey = ""
                peanuts.requestSync()
            } else {
                error = "That isn’t your recovery key."
            }
        } catch {
            self.error = "\(error)"
        }
    }

    private static func message(_ error: Peanuts.PairError) -> String {
        switch error {
        case .badCode: errorText("bad_code")
        case .slowDown: errorText("slow_down")
        case .network: errorText("network")
        case .noServer: "Enter the server first."
        case .other(let e): errorText(e)
        }
    }
}

/// Scans a code from "Add a device…" and pairs with it, or pairs with a typed server and code.
struct PairForm: View {
    @Environment(Peanuts.self) private var peanuts
    @Bindable var pairing: Pairing
    @State private var scanning = false
    @State private var typing = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            field("Name of this iPhone") {
                TextField("Name of this iPhone", text: $pairing.device).textInputAutocapitalization(.words)
            }
            Button {
                scanning = true
            } label: {
                SwiftUI.Label("Scan Code", systemImage: "qrcode.viewfinder")
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(pairing.busy || !ScannerView.isAvailable)
            if !ScannerView.isAvailable {
                Text("The camera isn’t available. Allow camera access in Settings, or enter a code below.")
                    .font(.footnote).foregroundStyle(Color.pnInkMuted)
            }
            DisclosureGroup("Enter a code instead", isExpanded: $typing) {
                VStack(alignment: .leading, spacing: 12) {
                    field("Server") {
                        TextField(text: $pairing.server, prompt: Text(verbatim: "https://peanuts.example.com")) { Text("Server") }
                            .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                    }
                    field("Code or link") {
                        TextField("Code or link", text: $pairing.code)
                            .textInputAutocapitalization(.characters).autocorrectionDisabled()
                    }
                    Text("A code from Add a device… or from peanuts-server codes <person>. You’ll then enter your recovery key.")
                        .font(.footnote).foregroundStyle(Color.pnInkMuted)
                    Button {
                        Task { await pairing.pair(peanuts) }
                    } label: {
                        HStack {
                            Text("Pair")
                            if pairing.busy { ProgressView().tint(Color.pnInk) }
                        }
                    }
                    .buttonStyle(SecondaryButtonStyle())
                    .disabled(pairing.busy || pairing.code.trimmingCharacters(in: .whitespaces).isEmpty)
                }
                .padding(.top, 12)
            }
            .tint(Color.pnInk)
        }
        .onAppear { pairing.load(peanuts) }
        .sheet(isPresented: $scanning) {
            ScanSheet { link in
                scanning = false
                Task { await pairing.pair(link: link, peanuts) }
            }
        }
    }

    private func field(_ label: String, @ViewBuilder _ input: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Label12(label)
            input()
                .font(.pnBody)
                .padding(.horizontal, 12)
                .frame(minHeight: 44)
                .background(Color.pnSurface, in: .rect(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Color.pnLineStrong))
        }
    }
}

/// The camera, until it sees a Peanuts link.
struct ScanSheet: View {
    let found: (Enrollment.Link) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var wrong = false
    /// The scanner reports a code again while the sheet closes; only the first counts.
    @State private var done = false

    var body: some View {
        NavigationStack {
            ScannerView { text in
                guard !done else { return }
                if let link = Enrollment.parse(text) {
                    done = true
                    found(link)
                } else {
                    wrong = true
                }
            }
            .ignoresSafeArea(edges: .bottom)
            .overlay(alignment: .bottom) {
                Text(wrong ? "That isn’t a code from Add a device…" : "Point the camera at the code from Add a device…")
                    .font(.pnBody)
                    .padding(.horizontal, 16).padding(.vertical, 10)
                    .background(.regularMaterial, in: .capsule)
                    .padding(.bottom, 40)
            }
            .navigationTitle("Scan Code")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            }
        }
    }
}
