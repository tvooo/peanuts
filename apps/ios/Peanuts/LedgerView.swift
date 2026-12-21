import PeanutsCore
import SwiftUI

/// A ledger: a dashboard, its budget by month and its accounts, each tab with its own navigation; updates as syncs
/// arrive. Above the tabs, adding a transaction, then undoing what was just changed.
struct LedgerView: View {
    @Environment(Peanuts.self) private var peanuts
    let space: String
    @Binding var current: String
    @State private var page = Page.dashboard
    /// The month shown, as a month index; nil is today's.
    @State private var month: Int?
    @State private var switching = false
    /// The ledger picked to switch to, once its sheet is gone.
    @State private var picked: String?
    @State private var settings = false
    @State private var entry: EntrySheet?
    @State private var moving: MovePrefill?
    @State private var creating: NewBudgetRequest?
    @State private var done: Done?
    @AppStorage("hideAmounts") private var hideAmounts = false

    enum Page { case dashboard, budget, accounts }

    /// What just changed, to undo.
    private struct Done {
        let id = UUID()
        let change: Peanuts.Change
        let text: String
    }

    var body: some View {
        let model = peanuts.model(space)
        let writable = peanuts.canWrite(space)
        Group {
            if let model {
                tabs(model, writable)
            } else {
                NavigationStack {
                    chrome(ContentUnavailableView("Can’t Read This Ledger", systemImage: "lock",
                                                  description: Text("It may have been deleted, or this iPhone lost access.")), nil)
                }
            }
        }
        .sheet(isPresented: $switching, onDismiss: {
            if let picked { current = picked }
        }) {
            NavigationStack {
                LedgersView(current: space) { id in
                    picked = id
                    switching = false
                }
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Close", systemImage: "xmark") { switching = false }
                    }
                }
            }
        }
        .sheet(isPresented: $settings) { SettingsView() }
        .sheet(item: $entry) { sheet in
            EntryView(space: space, sheet: sheet) { done = Done(change: $0, text: $1) }
        }
        .sheet(item: $moving) { prefill in
            MoveMoneyView(space: space, prefill: prefill) { done = Done(change: $0, text: "Moved") }
        }
        .sheet(item: $creating) { request in
            NewBudgetView(space: space, request: request) { done = Done(change: $0, text: $1) }
        }
        .sensoryFeedback(.success, trigger: done?.id) { _, new in new != nil }
        .task(id: done?.id) {
            guard done != nil else { return }
            try? await Task.sleep(for: .seconds(5))
            withAnimation { done = nil }
        }
        .onChange(of: QuickActions.shared.addRequested && writable, initial: true) { _, go in
            guard go else { return }
            QuickActions.shared.addRequested = false
            entry = .add(AddPrefill())
        }
        .environment(\.hidesAmounts, hideAmounts)
    }

    private func tabs(_ model: LedgerModel, _ writable: Bool) -> some View {
        TabView(selection: $page) {
            Tab("Dashboard", systemImage: "gauge.with.dots.needle.67percent", value: Page.dashboard) {
                NavigationStack {
                    chrome(DashboardView(space: space, model: model) {
                        month = nil
                        page = .budget
                    }, model)
                }
            }
            Tab("Budget", systemImage: "wallet.bifold", value: Page.budget) {
                NavigationStack { chrome(BudgetView(space: space, model: model, month: $month), model) }
            }
            Tab("Accounts", systemImage: "building.columns", value: Page.accounts) {
                NavigationStack { chrome(AccountsView(space: space, model: model), model) }
            }
        }
        .tabViewBottomAccessory(isEnabled: writable) { accessory }
        .environment(\.entering, writable ? Entering(add: { entry = .add($0) }, move: { moving = $0 }, edit: { entry = .edit($0) },
                                                      create: { creating = $0 }, done: { done = Done(change: $0, text: $1) }) : nil)
    }

    @ViewBuilder private var accessory: some View {
        if let done {
            HStack {
                Label(done.text, systemImage: "checkmark.circle.fill")
                    .foregroundStyle(Color.pnPositiveInk)
                Spacer()
                Button("Undo") {
                    self.done = nil
                    try? peanuts.undo(done.change)
                }
                .fontWeight(.semibold)
            }
            .font(.pnBody)
            .padding(.horizontal, 16)
        } else {
            Button { entry = .add(AddPrefill()) } label: {
                Label("Add Transaction", systemImage: "plus")
                    .font(.system(size: 15, weight: .semibold))
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .contentShape(.rect)
            }
            .buttonStyle(.plain)
        }
    }

    /// A tab's first screen: the ledger's name, buttons to switch ledgers and for settings, and what's wrong.
    private func chrome(_ content: some View, _ model: LedgerModel?) -> some View {
        content
            .safeAreaInset(edge: .top, spacing: 0) {
                VStack(spacing: 0) {
                    if let problem = peanuts.syncProblem {
                        Button { settings = true } label: { banner(problem) }.buttonStyle(.plain)
                    }
                    if let model, model.schema > LedgerModel.schema {
                        banner("A newer version of Peanuts changed this ledger. Update the app: until then, its figures may be wrong.")
                    }
                }
            }
            .navigationTitle(model.map { $0.name.isEmpty ? "Untitled" : $0.name } ?? "Ledger")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Switch Ledger", systemImage: "books.vertical") { switching = true }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button(hideAmounts ? "Show Amounts" : "Hide Amounts", systemImage: hideAmounts ? "eye.slash" : "eye") {
                        hideAmounts.toggle()
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Settings", systemImage: "gearshape") { settings = true }
                }
            }
            .refreshable { await peanuts.sync() }
    }

    private func banner(_ text: String) -> some View {
        Text(text)
            .font(.pnMeta)
            .foregroundStyle(Color.pnIssueInk)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(12)
            .background(Color.pnIssueFill)
    }
}
