#if canImport(ActivityKit) && os(iOS)
@preconcurrency import ActivityKit
import Foundation

/// The live island of a recording.
///
/// The phone shows the meeting it is recording, and the Dynamic Island shows it while the phone is locked. The
/// shape is the same as the desktop's LiveState (packages/core/src/protocol/live.ts): a kind, a meeting, a clock
/// and a level. The desktop's recording can drive it too, once the phone talks to the hub.
public struct RecordingActivityAttributes: ActivityAttributes {
    /// What the island shows right now.
    public struct ContentState: Codable, Hashable, Sendable {
        /// the title of the meeting
        public var title: String
        /// how long the meeting has been going, in milliseconds
        public var elapsedMs: Int
        /// the level of the microphone, 0...1
        public var level: Double
        /// what is happening: 'recording', 'paused' or 'transcribing'
        public var phase: String
        /// the same thing in the language of the phone, so the island needs no strings of its own
        public var phaseLabel: String
        /// where the recording comes from: 'phone', 'watch' or 'mac'
        public var source: String
        /// whether the island can stop the recording
        public var canStop: Bool

        public init(title: String, elapsedMs: Int, level: Double, phase: String, phaseLabel: String, source: String, canStop: Bool) {
            self.title = title
            self.elapsedMs = elapsedMs
            self.level = level
            self.phase = phase
            self.phaseLabel = phaseLabel
            self.source = source
            self.canStop = canStop
        }
    }

    /// the meeting the island belongs to
    public var meetingId: String
    /// when the meeting started
    public var startedAt: Date

    public init(meetingId: String, startedAt: Date) {
        self.meetingId = meetingId
        self.startedAt = startedAt
    }
}

/// The island's view of a recording, without ActivityKit: the app can build it anywhere.
public struct RecordingActivityState: Sendable, Equatable {
    public var title: String
    public var elapsedMs: Int
    public var level: Double
    public var phase: String
    public var phaseLabel: String
    public var source: String
    public var canStop: Bool

    public init(title: String, elapsedMs: Int, level: Double, phase: String, phaseLabel: String, source: String, canStop: Bool) {
        self.title = title
        self.elapsedMs = elapsedMs
        self.level = level
        self.phase = phase
        self.phaseLabel = phaseLabel
        self.source = source
        self.canStop = canStop
    }
}
#endif
