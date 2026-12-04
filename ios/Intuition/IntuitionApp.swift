import SwiftUI

@main
struct IntuitionApp: App {
  var body: some Scene {
    WindowGroup {
      ContentView()
    }
  }
}

struct ContentView: View {
  private let appURL = URL(string: "https://airbnb710.com")!
  @State private var loadError: String? = nil
  @State private var reloadTrigger: Int = 0

  var body: some View {
    ZStack {
      Color(red: 15/255, green: 15/255, blue: 16/255)
        .ignoresSafeArea()

      WebViewContainer(
        url: appURL,
        loadError: $loadError,
        reloadTrigger: $reloadTrigger
      )
      .ignoresSafeArea(.container, edges: .bottom)

      if let err = loadError {
        VStack(spacing: 14) {
          Image(systemName: "wifi.slash")
            .font(.system(size: 36))
            .foregroundColor(.orange)
          Text("Could not connect to Intuition")
            .font(.headline)
            .foregroundColor(.white)
          Text(err)
            .font(.footnote)
            .foregroundColor(.gray)
            .multilineTextAlignment(.center)
            .padding(.horizontal, 24)
          Button("Retry") {
            loadError = nil
            reloadTrigger += 1
          }
          .buttonStyle(.borderedProminent)
          .tint(.orange)
        }
        .padding(24)
        .background(Color(red: 24/255, green: 24/255, blue: 27/255).opacity(0.96))
        .cornerRadius(16)
        .padding(24)
      }
    }
  }
}
