# Peanuts for iOS

SwiftUI app (`Peanuts/`) on the Swift core (`PeanutsCore/`, local package). Light only, iPhone, iOS 26.1+. It pairs and enrolls, then shows each ledger's budget by month and its accounts with their transactions, updating as syncs arrive. It adds, edits and deletes transactions and transfers, moves money between envelopes, adds envelopes and groups, and favorites envelopes, writing the cells the web app writes for them. Its eye button blurs every amount, for when someone can see the screen. It doesn't change how a transaction is split, or turn a transaction into a transfer or back.

```
xcodegen generate --spec apps/ios/project.yml          # after adding or removing files
swift test --package-path apps/ios/PeanutsCore         # core tests
npm run test:ios                                       # the core against the real server, with data from the TS client
npm run ios:golden                                     # regenerates the figures the core's ledger tests compare against
xcodebuild -project apps/ios/Peanuts.xcodeproj -scheme Peanuts -destination 'platform=iOS Simulator,name=iPhone 17 Pro' build
```

To install on a phone, open `Peanuts.xcodeproj` in Xcode, pick the phone and press Run (team `RS94J3FC6K`, automatic signing). To pair, choose Add a device… in the web app and scan its code: that pairs and enrolls in one step. The Camera app opens Peanuts for these links too: the app's associated domain is `peanuts.barelyusable.software`, whose web app serves `.well-known/apple-app-site-association` (`apps/web/public`). Without a camera, enter the server and a code, then the recovery key. Use HTTPS; plain HTTP is allowed only for local testing (`NSAllowsLocalNetworking`).
