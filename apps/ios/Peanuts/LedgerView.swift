import PeanutsCore
import SwiftUI

/// A ledger: a dashboard, its budget by month and its accounts, each tab with its own navigation. Read-only; updates as
/// syncs arrive.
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

    enum Page { case dashboard, budget, accounts }

    var body: some View {
        let model = peanuts.model(space)
        Group {
            if let model {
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
