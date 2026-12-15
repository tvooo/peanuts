import PeanutsCore
import SwiftUI

/// Until this iPhone holds the person's identity: pairing, then enrolling (docs/sync.md §8.5).
struct SetupView: View {
    @Environment(Peanuts.self) private var peanuts
    @State private var pairing = Pairing()

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Text("Peanuts").font(.pnPageTitle)
                content
                if let error = pairing.error {
                    Text(error).font(.pnBody).foregroundStyle(Color.pnNegativeInk)
                }
            }
            .padding(20)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Color.pnGround)
    }

    private var name: String { peanuts.paired?.name ?? "you" }

    @ViewBuilder private var content: some View {
        if peanuts.phase == .wrongPerson {
            wrongPerson
            Card { PairForm(pairing: pairing) }
        } else if !peanuts.isPaired || peanuts.phase == .unpaired {
            Card {
                Text("Pair this iPhone").font(.pnSection)
                Text(peanuts.phase == .unpaired
                     ? "This iPhone isn’t paired anymore. Pair it again."
                     : "On a device where Peanuts is set up, choose Add a device… under Sync on the page that lists your ledgers. Then scan the code it shows.")
                    .font(.pnBody).foregroundStyle(Color.pnInkMuted)
                PairForm(pairing: pairing)
            }
        } else {
            switch peanuts.setup {
            case .unknown: syncing
            case .missing: missing
            case .enroll, .ready: enroll
            }
        }
    }

    private var syncing: some View {
        Card {
            Text("Paired as \(name)").font(.pnSection)
            if let problem = peanuts.phase.problem {
                Text(problem).font(.pnBody).foregroundStyle(Color.pnIssueInk)
                Button("Try Again") { peanuts.requestSync() }.buttonStyle(SecondaryButtonStyle())
            } else {
                HStack(spacing: 8) {
                    ProgressView()
                    Text("Syncing…").font(.pnBody).foregroundStyle(Color.pnInkMuted)
                }
            }
        }
    }

    private var missing: some View {
        Card {
            Text("Set up Peanuts on the web first").font(.pnSection)
            Text("No device has set up Peanuts for \(name) yet. Open Peanuts in a browser, pair it, and store the recovery key it shows. Then come back.")
                .font(.pnBody).foregroundStyle(Color.pnInkMuted)
            Button("Check Again") { Task { await peanuts.sync() } }
                .buttonStyle(SecondaryButtonStyle())
                .disabled(peanuts.phase == .syncing)
        }
    }

    private var enroll: some View {
        Card {
            Text("Set up this iPhone for \(name)").font(.pnSection)
            Text(peanuts.linkFailed
                 ? "The code didn’t set up this iPhone: it was used or has expired. Enter your recovery key, or scan a new code."
                 : "Enter the recovery key you stored when you set up your first device.")
                .font(.pnBody).foregroundStyle(Color.pnInkMuted)
            VStack(alignment: .leading, spacing: 6) {
                Label12("Recovery key")
                TextField("XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XX", text: $pairing.recoveryKey)
                    .font(.system(.body, design: .monospaced))
                    .textInputAutocapitalization(.characters).autocorrectionDisabled()
                    .padding(.horizontal, 12)
                    .frame(minHeight: 44)
                    .background(Color.pnSurface, in: .rect(cornerRadius: 10))
                    .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Color.pnLineStrong))
                    .onSubmit { pairing.enroll(peanuts) }
            }
            Button("Set Up") { pairing.enroll(peanuts) }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(pairing.recoveryKey.trimmingCharacters(in: .whitespaces).isEmpty)
            PairForm(pairing: pairing)
        }
    }

    @State private var confirmDiscard = false

    private var wrongPerson: some View {
        Card {
            Text("Paired as someone else").font(.pnSection)
            Text("This iPhone holds \(peanuts.owner?.name ?? "someone")’s data but is paired as \(name). Syncing is paused. Pair again as \(peanuts.owner?.name ?? "them"), or discard the data.")
                .font(.pnBody).foregroundStyle(Color.pnInkMuted)
            Button("Discard \(peanuts.owner?.name ?? "Their")’s Data", role: .destructive) { confirmDiscard = true }
                .buttonStyle(SecondaryButtonStyle())
                .confirmationDialog("Discard the data on this iPhone?", isPresented: $confirmDiscard, titleVisibility: .visible) {
                    Button("Discard", role: .destructive) { try? peanuts.discardLocalData() }
                }
        }
    }
}
