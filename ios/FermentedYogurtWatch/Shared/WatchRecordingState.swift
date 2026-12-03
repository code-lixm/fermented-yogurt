import Foundation

/// The recording state the Watch app and its complication share.
///
/// The complication lives in its own process, so the state travels through the app group: the app writes it when a
/// recording starts or stops, the complication reads it to draw the timer ring.
enum WatchRecordingState {
    /// the app group both targets belong to; it has to exist in the Apple Developer account
    static let group = "group.so.yogurt.watch"
    private static let recordingKey = "watch.recording"
    private static let startedAtKey = "watch.startedAt"

    /// the shared store; without the app group this is the app's own one, and the complication simply shows nothing
    private static var defaults: UserDefaults { UserDefaults(suiteName: group) ?? .standard }

    /// what the complication draws
    struct Snapshot: Sendable {
        /// whether a recording is running on the Watch
        var isRecording = false
        /// when it started
        var startedAt: Date?
        /// how long it has been running, in seconds
        var elapsed: TimeInterval { startedAt.map { max(0, Date().timeIntervalSince($0)) } ?? 0 }
    }

    /// tells the complication what the Watch is doing
    static func write(isRecording: Bool, startedAt: Date?) {
        let defaults = defaults
        defaults.set(isRecording, forKey: recordingKey)
        defaults.set(startedAt, forKey: startedAtKey)
    }

    /// what the Watch is doing
    static func read() -> Snapshot {
        let defaults = defaults
        return Snapshot(
            isRecording: defaults.bool(forKey: recordingKey),
            startedAt: defaults.object(forKey: startedAtKey) as? Date,
        )
    }
}
