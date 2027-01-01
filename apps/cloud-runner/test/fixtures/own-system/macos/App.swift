import SwiftUI

@main
struct ShopApp: App {
  var body: some Scene {
    WindowGroup { Text("Total: \(total(3, 5), specifier: "%.2f")").font(.largeTitle).accessibilityIdentifier("total") }
  }
}
