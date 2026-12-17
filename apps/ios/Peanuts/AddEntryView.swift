import PeanutsCore
import SwiftUI

/// A new transaction, or a transfer when the payee is an account. Starts on the amount; a payee fills in the envelope
/// and account it was last used with, unless one was picked.
struct AddEntryView: View {
    @Environment(Peanuts.self) private var peanuts
    @Environment(\.dismiss) private var dismiss
    let space: String
    let prefill: AddPrefill
    /// Runs with the record added.
    let added: (String) -> Void

    /// The account added to last, on this iPhone.
    @AppStorage("lastAccount") private var lastAccount = ""
    @State private var cents = 0
    @State private var income = false
    @State private var payee = LedgerModel.NewEntry.Payee.none
    @State private var account = ""
    @State private var envelope: String?
    /// Whether the account or envelope was picked, so that a payee doesn't change it.
    @State private var accountPicked = false
    @State private var envelopePicked = false
    @State private var date = Date()
    @State private var note = ""
    @State private var frequent: [LedgerModel.Payee] = []
    @State private var started = false
    @State private var failure: String?

    private enum Step: Hashable { case payee, envelope }

    var body: some View {
        NavigationStack {
            if let model = peanuts.model(space) {
                form(model)
                    .navigationDestination(for: Step.self) { step in
                        switch step {
                        case .payee: PayeePicker(model: model, account: account) { choose($0, model) }
                        case .envelope:
                            EnvelopePicker(model: model, month: monthIndex(date), selection: Binding {
                                envelope
                            } set: {
                                envelope = $0
                                envelopePicked = true
                            }, none: true)
                        }
                    }
                    .onAppear { start(model) }
            }
        }
        .alert("Couldn’t Add", isPresented: Binding { failure != nil } set: { if !$0 { failure = nil } }) {
            Button("OK") { failure = nil }
        } message: {
            Text(failure ?? "")
        }
    }

    private func form(_ model: LedgerModel) -> some View {
        let other: LedgerModel.Account? = if case .account(let id) = payee { model.account(id) } else { nil }
        let type = model.account(account)?.type
        let showsEnvelope = other.map { $0.type != type } ?? (type == .budget)
        return Form {
            Section {
                VStack(spacing: 12) {
                    Picker("Direction", selection: $income) {
                        Text(other == nil ? "Out" : "To").tag(false)
                        Text(other == nil ? "In" : "From").tag(true)
                    }
                    .pickerStyle(.segmented)
                    .frame(width: 180)
                    AmountField(cents: $cents, sign: cents == 0 ? "" : income ? "+" : "−",
                                tone: income ? .pnPositiveInk : .pnInk, autofocus: true)
                }
                .frame(maxWidth: .infinity)
                .listRowBackground(Color.clear)
            }
            if !frequent.isEmpty {
                Section {
                    ScrollView(.horizontal) {
                        HStack(spacing: 8) {
                            ForEach(frequent) { p in chip(p, model) }
                        }
                        .padding(.horizontal, ListInset.horizontal)
                    }
                    .scrollIndicators(.hidden)
                    .listRowInsets(.all, 0)
                    .listRowBackground(Color.clear)
                }
            }
            Section {
                NavigationLink(value: Step.payee) {
                    LabeledContent("Payee") {
                        Text(payeeLabel(model, other)).foregroundStyle(payee == .none ? Color.pnInkFaint : Color.pnInk)
                    }
                }
                if showsEnvelope {
                    NavigationLink(value: Step.envelope) {
                        LabeledContent("Envelope") {
                            if let envelope {
                                HStack(spacing: 8) {
                                    Text(model.envelopeName(envelope)).foregroundStyle(Color.pnInk).lineLimit(1)
                                    AvailableChip(cents: model.available(envelope, month: monthIndex(date)))
                                }
                            } else {
                                Text(other == nil ? "None" : "Available to budget").foregroundStyle(Color.pnInkFaint)
                            }
                        }
                    }
                }
                Picker("Account", selection: Binding { account } set: {
                    account = $0
                    accountPicked = true
                }) {
                    ForEach(model.accounts.filter { !$0.archived && $0.id != other?.id }) { Text($0.name).tag($0.id) }
                }
                DatePicker("Date", selection: $date, displayedComponents: .date)
                TextField("Note", text: $note)
            }
            .font(.pnBody)
        }
        .scrollDismissesKeyboard(.interactively)
        .onChange(of: income) { _, income in
            // Money in goes to Available to budget, unless an envelope was picked
            guard !envelopePicked, other == nil else { return }
            if income && envelope == nil { envelope = LedgerModel.inflow }
            if !income && envelope == LedgerModel.inflow { envelope = nil }
        }
        .navigationTitle(other == nil ? "Add Transaction" : "Add Transfer")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Cancel", systemImage: "xmark") { dismiss() }
            }
            ToolbarItem(placement: .confirmationAction) {
                Button("Add", systemImage: "checkmark") { save(showsEnvelope) }
                    .disabled(cents == 0 || account.isEmpty)
            }
        }
    }

    private func chip(_ p: LedgerModel.Payee, _ model: LedgerModel) -> some View {
        let selected = payee == .existing(p.id)
        return Button { choose(.existing(p.id), model) } label: {
            Text(p.name)
                .font(.system(size: 14, weight: .medium))
                .lineLimit(1)
                .padding(.horizontal, 12)
                .padding(.vertical, 7)
                .foregroundStyle(selected ? Color.pnSelectionInk : Color.pnInk)
                .background(selected ? Color.pnSelectionFill : Color.pnSurface, in: .capsule)
                .overlay(Capsule().strokeBorder(selected ? Color.pnSelection : Color.pnLine))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func payeeLabel(_ model: LedgerModel, _ other: LedgerModel.Account?) -> String {
        switch payee {
        case .none: "None"
        case .existing(let id): model.payee(id)?.name ?? "Unknown payee"
        case .new(let name): name
        case .account: "\(income ? "From" : "To") \(other?.name ?? "account")"
        }
    }

    /// Starts in the account given, else the one added to last, else the first budget account.
    private func start(_ model: LedgerModel) {
        guard !started else { return }
        started = true
        frequent = model.frequentPayees(limit: 8)
        let open = model.accounts.filter { !$0.archived }
        account = prefill.account.flatMap { model.account($0) == nil ? nil : $0 }
            ?? (open.contains { $0.id == lastAccount } ? lastAccount : nil)
            ?? open.first { $0.type == .budget }?.id ?? open.first?.id ?? ""
        accountPicked = prefill.account != nil
        envelope = prefill.envelope
        envelopePicked = prefill.envelope != nil
    }

    private func choose(_ choice: LedgerModel.NewEntry.Payee, _ model: LedgerModel) {
        payee = choice
        guard case .existing(let id) = choice else { return }
        if !accountPicked, let last = model.lastAccount(payee: id) { account = last }
        if !envelopePicked, let last = model.lastEnvelope(payee: id) {
            envelope = last
            if last == LedgerModel.inflow { income = true }
        }
    }

    private func save(_ showsEnvelope: Bool) {
        let entry = LedgerModel.NewEntry(account: account, date: plainDate(date), payee: payee,
                                         envelope: showsEnvelope ? envelope : nil, amount: income ? cents : -cents, note: note)
        do {
            let record = try peanuts.add(entry, in: space)
            lastAccount = account
            added(record)
            dismiss()
        } catch {
            failure = "\(error)"
        }
    }
}
