import PeanutsCore
import SwiftUI

struct SettingsView: View {
    @Environment(Peanuts.self) private var peanuts
    @Environment(\.dismiss) private var dismiss
    @State private var pairing = Pairing()
    @State private var confirmDiscard = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    row("Status", peanuts.phase.label)
                    row("Paired as", peanuts.paired?.name ?? "–")
                    row("Server", peanuts.serverURL?.host() ?? "–")
                    if peanuts.pending > 0 { row("Not sent", "\(peanuts.pending)") }
                    if let problem = peanuts.phase.problem {
                        Text(problem).font(.pnBody).foregroundStyle(Color.pnIssueInk)
                    }
                    Button("Sync Now") { Task { await peanuts.sync() } }
                        .disabled(!peanuts.isPaired || peanuts.phase == .syncing)
                } header: {
                    Label12("Sync")
                }
                if peanuts.phase == .wrongPerson {
                    Section {
                        Button("Discard \(peanuts.owner?.name ?? "Their")’s Data", role: .destructive) { confirmDiscard = true }
                    } footer: {
                        Text("This iPhone holds \(peanuts.owner?.name ?? "someone")’s data but is paired as \(peanuts.paired?.name ?? "someone else").")
                    }
                }
                if let fingerprint = peanuts.fingerprint {
                    Section {
                        Text(fingerprint.chunked(4)).font(.system(.body, design: .monospaced))
                    } header: {
                        Label12("Your fingerprint")
                    }
                }
                Section {
                    PairForm(pairing: pairing)
                    if let error = pairing.error {
                        Text(error).font(.pnBody).foregroundStyle(Color.pnNegativeInk)
                    }
                } header: {
                    Label12("Pair again")
                }
            }
            .scrollContentBackground(.hidden)
            .background(Color.pnGround)
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .confirmationDialog("Discard the data on this iPhone?", isPresented: $confirmDiscard, titleVisibility: .visible) {
                Button("Discard", role: .destructive) {
                    try? peanuts.discardLocalData()
                    dismiss()
                }
            }
        }
    }

    private func row(_ label: String, _ value: String) -> some View {
        LabeledContent(label) { Text(value).foregroundStyle(Color.pnInkMuted) }.font(.pnBody)
    }
}

private extension String {
    func chunked(_ size: Int) -> String {
        stride(from: 0, to: count, by: size).map { i in
            let start = index(startIndex, offsetBy: i)
            return String(self[start..<(index(start, offsetBy: size, limitedBy: endIndex) ?? endIndex)])
        }.joined(separator: " ")
    }
}
