@preconcurrency import ActivityKit
import FermentedYogurtKit
import SwiftUI
import WidgetKit

/// The island of Fermented Yogurt: the meeting being recorded, on the lock screen and in the Dynamic Island.
@main
struct FermentedYogurtLiveActivity: WidgetBundle {
    var body: some Widget {
        RecordingLiveActivity()
    }
}

struct RecordingLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: RecordingActivityAttributes.self) { context in
            LockScreenView(state: context.state)
                .activityBackgroundTint(Color.black.opacity(0.6))
                .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Label(context.state.phaseLabel, systemImage: symbol(for: context.state.phase))
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.white)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Text(clock(context.state.elapsedMs))
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.white)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(context.state.title)
                            .font(.headline)
                            .foregroundStyle(.white)
                            .lineLimit(1)
                        LevelBars(level: context.state.level)
                    }
                }
            } compactLeading: {
                Image(systemName: symbol(for: context.state.phase))
                    .foregroundStyle(.white)
            } compactTrailing: {
                Text(clock(context.state.elapsedMs))
                    .font(.caption2.monospacedDigit())
                    .foregroundStyle(.white)
            } minimal: {
                Image(systemName: symbol(for: context.state.phase))
                    .foregroundStyle(.white)
            }
        }
    }

    private func symbol(for phase: String) -> String {
        switch phase {
        case "paused": return "pause.circle.fill"
        case "transcribing": return "text.bubble.fill"
        default: return "waveform"
        }
    }

    private func clock(_ elapsedMs: Int) -> String {
        let seconds = max(0, elapsedMs / 1000)
        return String(format: "%02d:%02d", seconds / 60, seconds % 60)
    }
}

/// The lock screen: the meeting, the clock and the level.
struct LockScreenView: View {
    let state: RecordingActivityAttributes.ContentState

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: "waveform")
                .font(.title2)
                .foregroundStyle(.white)
            VStack(alignment: .leading, spacing: 4) {
                Text(state.title)
                    .font(.headline)
                    .foregroundStyle(.white)
                    .lineLimit(1)
                Text(state.phaseLabel)
                    .font(.caption)
                    .foregroundStyle(.white.opacity(0.8))
            }
            Spacer()
            Text(clock(state.elapsedMs))
                .font(.headline.monospacedDigit())
                .foregroundStyle(.white)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
    }

    private func clock(_ elapsedMs: Int) -> String {
        let seconds = max(0, elapsedMs / 1000)
        return String(format: "%02d:%02d", seconds / 60, seconds % 60)
    }
}

/// The bars of the level, the same shape the desktop's pill uses.
struct LevelBars: View {
    let level: Double

    var body: some View {
        HStack(spacing: 3) {
            ForEach(0..<5, id: \.self) { index in
                Capsule()
                    .fill(.white)
                    .frame(width: 3, height: height(index))
                    .opacity(opacity(index))
            }
        }
        .frame(height: 18)
    }

    private func height(_ index: Int) -> CGFloat {
        let shapes: [CGFloat] = [8, 14, 18, 12, 6]
        return shapes[index]
    }

    private func opacity(_ index: Int) -> Double {
        let step = index + 1
        return level * 1.5 >= Double(step) / 5 ? 1 : 0.35
    }
}
