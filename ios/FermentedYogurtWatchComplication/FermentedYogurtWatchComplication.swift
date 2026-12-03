import SwiftUI
import WidgetKit

/// The icon on the watch face: the mark of Fermented Yogurt when nothing happens, a timer ring while the Watch
/// records. A tap opens the app, where the recording starts.
@main
struct FermentedYogurtWatchComplicationBundle: WidgetBundle {
    var body: some Widget {
        FermentedYogurtWatchComplication()
    }
}

struct FermentedYogurtWatchComplication: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "FermentedYogurtWatchComplication", provider: Provider()) { entry in
            ComplicationView(entry: entry)
                .containerBackground(.clear, for: .widget)
                .widgetURL(URL(string: "fermented-yogurt://watch"))
        }
        .configurationDisplayName("Fermented Yogurt")
        .description("Record with the Watch microphone.")
        .supportedFamilies([.accessoryCircular, .accessoryCorner, .accessoryRectangular])
    }
}

/// What the complication shows: whether the Watch is recording, and for how long.
struct ComplicationEntry: TimelineEntry {
    let date: Date
    let isRecording: Bool
    let elapsed: TimeInterval
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> ComplicationEntry {
        ComplicationEntry(date: Date(), isRecording: false, elapsed: 0)
    }

    func getSnapshot(in context: Context, completion: @escaping (ComplicationEntry) -> Void) {
        completion(current())
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<ComplicationEntry>) -> Void) {
        let entry = current()
        // while the recording goes on the ring moves, so the timeline comes back every second
        let next = Date().addingTimeInterval(entry.isRecording ? 1 : 60)
        completion(Timeline(entries: [entry], policy: .after(next)))
    }

    private func current() -> ComplicationEntry {
        let state = WatchRecordingState.read()
        return ComplicationEntry(date: Date(), isRecording: state.isRecording, elapsed: state.elapsed)
    }
}

/// The three shapes the complication takes on the watch face.
struct ComplicationView: View {
    @Environment(\.widgetFamily) private var family
    let entry: ComplicationEntry

    var body: some View {
        switch family {
        case .accessoryCircular: circular
        case .accessoryCorner: corner
        default: rectangular
        }
    }

    /// the round one: a ring that fills while the recording goes on
    private var circular: some View {
        ZStack {
            Circle()
                .stroke(Color.gray.opacity(0.3), lineWidth: 3)
            if entry.isRecording {
                Circle()
                    .trim(from: 0, to: progress)
                    .stroke(Color.red, style: StrokeStyle(lineWidth: 3, lineCap: .round))
                    .rotationEffect(.degrees(-90))
            }
            MarkShape()
                .fill(.primary)
                .frame(width: 22, height: 22)
        }
    }

    /// the one in the corner of the face: the mark and the time
    private var corner: some View {
        VStack(alignment: .leading, spacing: 0) {
            MarkShape()
                .fill(.primary)
                .frame(width: 18, height: 18)
            Text(entry.isRecording ? elapsed : "Fermented")
                .font(.system(size: 11, weight: .medium, design: .rounded))
                .foregroundStyle(entry.isRecording ? Color.red : Color.primary)
        }
    }

    /// the wide one: the mark, the state and the time
    private var rectangular: some View {
        HStack(spacing: 6) {
            MarkShape()
                .fill(.primary)
                .frame(width: 16, height: 16)
            VStack(alignment: .leading, spacing: 0) {
                Text(entry.isRecording ? "Recording" : "Fermented Yogurt")
                    .font(.system(size: 12, weight: .semibold))
                Text(entry.isRecording ? elapsed : "Tap to record")
                    .font(.system(size: 11))
                    .foregroundStyle(entry.isRecording ? Color.red : Color.secondary)
            }
        }
    }

    /// the ring fills over a minute and starts again
    private var progress: Double {
        let seconds = entry.elapsed.truncatingRemainder(dividingBy: 60)
        return max(0.05, min(1, seconds / 60))
    }

    private var elapsed: String {
        let total = Int(entry.elapsed)
        return String(format: "%02d:%02d", total / 60, total % 60)
    }
}
