import PeanutsCore
import SwiftUI
import UIKit

/// What the add sheet starts with.
struct AddPrefill: Identifiable, Equatable {
    let id = UUID()
    var account: String?
    var envelope: String?
}

/// An entry to edit; a transfer as seen from `account`.
struct EditRequest: Identifiable, Equatable {
    let id = UUID()
    let record: String
    var account: String?
}

/// What the move sheet starts with.
struct MovePrefill: Identifiable, Equatable {
    let id = UUID()
    let month: Int
    var from: String?
    var to: String?
    var amount = 0
}

/// What the new-envelope sheet makes: an envelope in a group (nil: No group), or a group.
struct NewBudgetRequest: Identifiable, Equatable {
    enum Kind { case envelope, group }
    let id = UUID()
    let kind: Kind
    var group: String?
}

/// Opens the entry, move and new-envelope sheets, and offers to undo a change.
struct Entering: Equatable {
    let add: (AddPrefill) -> Void
    let move: (MovePrefill) -> Void
    let edit: (EditRequest) -> Void
    let create: (NewBudgetRequest) -> Void
    /// Shows that something changed, to undo: "Deleted".
    let done: (Peanuts.Change, String) -> Void

    /// One ledger's are all alike.
    nonisolated static func == (a: Entering, b: Entering) -> Bool { true }
}

extension EnvironmentValues {
    /// Nil where this iPhone can't change the ledger.
    @Entry var entering: Entering?
}

/// A plain date (`2026-12-09`) in this iPhone's calendar.
func plainDate(_ date: Date) -> String {
    let c = Calendar.current.dateComponents([.year, .month, .day], from: date)
    return String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!)
}

/// A plain date as a date in this iPhone's calendar.
func dateOf(_ plain: String) -> Date {
    let p = plain.split(separator: "-").map { Int($0)! }
    return Calendar.current.date(from: DateComponents(year: p[0], month: p[1], day: p[2]))!
}

/// The month index (year × 12 + month − 1) of a date in this iPhone's calendar.
func monthIndex(_ date: Date) -> Int {
    let c = Calendar.current.dateComponents([.year, .month], from: date)
    return c.year! * 12 + c.month! - 1
}

extension LedgerModel {
    /// What an envelope has to spend in a month; for To Be Budgeted, what's left to assign.
    func available(_ envelope: String, month: Int) -> Int {
        envelope == LedgerModel.inflow ? toBeBudgeted(month: month) : figures(month: month)[envelope]?.available ?? 0
    }

    func envelopeName(_ id: String) -> String {
        id == LedgerModel.inflow ? "Available to budget" : envelope(id)?.name ?? "Unknown envelope"
    }

    /// The envelope with the most available, other than those given; nil if none has any.
    func richest(month: Int, except: Set<String>) -> String? {
        let figures = figures(month: month)
        return sections.flatMap(\.envelopes)
            .filter { !except.contains($0.id) && (figures[$0.id]?.available ?? 0) > 0 }
            .max { (figures[$0.id]?.available ?? 0) < (figures[$1.id]?.available ?? 0) }?.id
    }
}

// MARK: Amount

/// An amount typed from the cents up on the number pad: 1, 2, 3, 4 gives 12,34 €.
struct AmountField: View {
    @Binding var cents: Int
    var sign = ""
    var tone = Color.pnInk
    var autofocus = false
    @FocusState private var focused: Bool
    @State private var digits = ""

    var body: some View {
        ZStack {
            TextField("Amount", text: $digits)
                .keyboardType(.numberPad)
                .focused($focused)
                .opacity(0.02)
                .accessibilityLabel("Amount")
                .accessibilityValue(sign + formatCurrency(cents))
            Text(sign + formatCurrency(cents))
                .font(.system(size: 44, weight: .semibold))
                .monospacedDigit()
                .blurredWhenHidden(radius: focused ? 0 : 12)
                .foregroundStyle(cents == 0 ? Color.pnInkFaint : tone)
                .contentTransition(.numericText())
                .animation(.snappy, value: cents)
                .lineLimit(1)
                .minimumScaleFactor(0.5)
                .accessibilityHidden(true)
                .allowsHitTesting(false)
        }
        .frame(maxWidth: .infinity, minHeight: 64)
        .contentShape(.rect)
        .onTapGesture { focused = true }
        .onAppear { digits = cents == 0 ? "" : String(cents) }
        .task {
            // Once the sheet is up: focusing while it presents can be dropped
            if autofocus { focused = true }
        }
        .onChange(of: digits) { _, typed in
            let kept = String(typed.filter { $0.isASCII && $0.isNumber }.drop { $0 == "0" }.prefix(9))
            if kept != typed { digits = kept }
            cents = Int(kept) ?? 0
        }
        .onChange(of: cents) { _, new in
            if (Int(digits) ?? 0) != new { digits = new == 0 ? "" : String(new) }
        }
    }
}

// MARK: Pickers

/// Envelopes by group, with what each has available; To Be Budgeted first where it can be picked.
struct EnvelopePicker: View {
    @Environment(\.dismiss) private var dismiss
    let model: LedgerModel
    let month: Int
    @Binding var selection: String?
    var inflow = true
    /// Offers picking none, for an uncategorized transaction.
    var none = false
    var except: String?
    @State private var query = ""

    var body: some View {
        let figures = model.figures(month: month)
        let match = { (name: String) in query.isEmpty || name.localizedCaseInsensitiveContains(query) }
        List {
            if query.isEmpty && (inflow || none) {
                Section {
                    if inflow && except != LedgerModel.inflow {
                        row(LedgerModel.inflow, "Available to budget", model.toBeBudgeted(month: month))
                    }
                    if none {
                        pick(nil) { Text("None").foregroundStyle(Color.pnInkMuted) }
                    }
                }
            }
            ForEach(model.sections) { section in
                let envelopes = section.envelopes.filter { $0.id != except && match($0.name) }
                if !envelopes.isEmpty {
                    Section {
                        ForEach(envelopes) { row($0.id, $0.name, figures[$0.id]?.available ?? 0) }
                    } header: {
                        Label12(section.name)
                    }
                }
            }
        }
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Envelope")
        .navigationTitle("Envelope")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func row(_ id: String, _ name: String, _ available: Int) -> some View {
        pick(id) {
            Text(name).foregroundStyle(Color.pnInk).lineLimit(1)
            Spacer()
            AvailableChip(cents: available)
        }
    }

    private func pick(_ id: String?, @ViewBuilder label: () -> some View) -> some View {
        Button {
            selection = id
            dismiss()
        } label: {
            HStack {
                label()
                Image(systemName: "checkmark")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Color.pnSelection)
                    .opacity(selection == id ? 1 : 0)
            }
            .font(.pnBody)
        }
        .accessibilityAddTraits(selection == id ? .isSelected : [])
    }
}

/// Payees by name, a new one by the name typed, and the other accounts, for a transfer.
struct PayeePicker: View {
    @Environment(\.dismiss) private var dismiss
    let model: LedgerModel
    /// The account the entry is in.
    let account: String
    var payees = true
    var transfers = true
    let pick: (LedgerModel.NewEntry.Payee) -> Void
    @State private var query = ""
    @FocusState private var searching: Bool

    var body: some View {
        let typed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let payees = !self.payees ? [] : model.allPayees.filter { typed.isEmpty || $0.name.localizedCaseInsensitiveContains(typed) }
        let accounts = !transfers ? [] : model.accounts.filter {
            !$0.archived && $0.id != account && (typed.isEmpty || $0.name.localizedCaseInsensitiveContains(typed))
        }
        let exact = payees.contains { $0.name.compare(typed, options: [.caseInsensitive, .diacriticInsensitive]) == .orderedSame }
        List {
            if self.payees && !typed.isEmpty && !exact {
                Section {
                    choose(.new(typed)) {
                        Label("Add “\(typed)”", systemImage: "plus.circle.fill").foregroundStyle(Color.pnSelection)
                    }
                }
            }
            if !payees.isEmpty {
                Section {
                    ForEach(payees) { p in
                        choose(.existing(p.id)) { Text(p.name).foregroundStyle(Color.pnInk) }
                    }
                } header: {
                    Label12("Payees")
                }
            }
            if !accounts.isEmpty {
                Section {
                    ForEach(accounts) { a in
                        choose(.account(a.id)) {
                            Label(a.name, systemImage: "arrow.left.arrow.right").foregroundStyle(Color.pnInk)
                        }
                    }
                } header: {
                    Label12("Transfer")
                }
            }
        }
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always),
                    prompt: !self.payees ? "Account" : transfers ? "Payee or account" : "Payee")
        .searchFocused($searching)
        .onAppear { searching = true }
        .navigationTitle(self.payees ? "Payee" : "Account")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func choose(_ payee: LedgerModel.NewEntry.Payee, @ViewBuilder label: () -> some View) -> some View {
        Button {
            pick(payee)
            dismiss()
        } label: {
            label().font(.pnBody).frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect)
        }
    }
}

// MARK: Quick action

/// The Home Screen quick action that opened Peanuts, until a ledger handles it.
@Observable
final class QuickActions {
    static let shared = QuickActions()
    static let add = "software.barelyusable.peanuts.add"
    var addRequested = false
}

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, configurationForConnecting session: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        if options.shortcutItem?.type == QuickActions.add { QuickActions.shared.addRequested = true }
        let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }
}

final class SceneDelegate: NSObject, UIWindowSceneDelegate {
    func windowScene(_ windowScene: UIWindowScene, performActionFor shortcutItem: UIApplicationShortcutItem) async -> Bool {
        guard shortcutItem.type == QuickActions.add else { return false }
        QuickActions.shared.addRequested = true
        return true
    }
}
