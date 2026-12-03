import SwiftUI

/// The Watch app: a second microphone for a meeting, and a backup when the computer could not hear the room.
@main
struct FermentedYogurtWatchApp: App {
    @State private var recorder = WatchRecorder()

    var body: some Scene {
        WindowGroup {
            WatchHomeView()
                .environment(recorder)
                .onAppear { WatchTransfer.shared.activate() }
                .onOpenURL { url in
                    // the complication on the watch face: a tap opens the app and the recording starts
                    if url.scheme == "fermented-yogurt", url.host == "watch" { recorder.start() }
                }
        }
    }
}
