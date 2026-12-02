import Foundation
#if canImport(ActivityKit) && os(iOS)
@preconcurrency import ActivityKit
#endif
import FermentedYogurtKit

/// The island on the phone.
///
/// A Live Activity: the meeting being recorded, on the lock screen and in the Dynamic Island. The user can switch
/// these off in the system settings; then nothing is shown and nothing breaks.
@MainActor
final class LiveActivityController {
    #if canImport(ActivityKit) && os(iOS)
    /// Whether the phone shows live activities at all.
    static var isAvailable: Bool { ActivityAuthorizationInfo().areActivitiesEnabled }

    private var activity: Activity<RecordingActivityAttributes>?
    #else
    static var isAvailable: Bool { false }
    #endif

    /// Starts the island for a meeting.
    func start(meetingId: String, title: String, startedAt: Date) {
        #if canImport(ActivityKit) && os(iOS)
        guard Self.isAvailable, activity == nil else { return }
        let attributes = RecordingActivityAttributes(meetingId: meetingId, startedAt: startedAt)
        let state = RecordingActivityAttributes.ContentState(
            title: title, elapsedMs: 0, level: 0, phase: "recording", phaseLabel: S.recording, source: "phone", canStop: true)
        do {
            activity = try Activity.request(attributes: attributes, content: ActivityContent(state: state, staleDate: nil))
        } catch {
            // the island is a nicety: a phone that refuses it still records
            activity = nil
        }
        #endif
    }

    /// Moves the island on. The level changes with every sound, so it is sent when it really moved.
    func update(_ state: RecordingActivityState) {
        #if canImport(ActivityKit) && os(iOS)
        guard let activity else { return }
        let content = ActivityContent(
            state: RecordingActivityAttributes.ContentState(
                title: state.title, elapsedMs: state.elapsedMs, level: state.level, phase: state.phase,
                phaseLabel: state.phaseLabel, source: state.source, canStop: state.canStop),
            staleDate: nil)
        Task { await activity.update(content) }
        #endif
    }

    /// Takes the island down.
    func end() async {
        #if canImport(ActivityKit) && os(iOS)
        guard let activity else { return }
        self.activity = nil
        await activity.end(nil, dismissalPolicy: .immediate)
        #endif
    }
}
