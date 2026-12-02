import SwiftUI
import FermentedYogurtKit

/// The recordings the Apple Watch sent to this iPhone.
struct WatchRecordingsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    private var recordings: WatchRecordings { .shared }

    var body: some View {
        NavigationStack {
            Group {
                if recordings.entries.isEmpty {
                    VStack {
                        Text(S.noWatchRecordings)
                            .font(.subheadline)
                            .foregroundStyle(Theme.muted)
                            .multilineTextAlignment(.center)
                            .padding(24)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Theme.bg)
                } else {
                    List {
                        ForEach(recordings.entries, id: \.id) { entry in
                            HStack(spacing: 12) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(entry.receivedAt.formatted(date: .abbreviated, time: .shortened))
                                        .font(.body.weight(.medium))
                                        .foregroundStyle(Theme.ink)
                                    Text(PlayerLogic.clock(ms: Int(entry.duration * 1000)))
                                        .font(.caption)
                                        .foregroundStyle(Theme.muted)
                                }
                                Spacer()
                                Button {
                                    ShareFiles.present([entry.url])
                                } label: {
                                    Image(systemName: "square.and.arrow.up")
                                        .font(.body)
                                        .foregroundStyle(Theme.accent)
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel(S.shareAudio)
                            }
                        }
                    }
                    .listStyle(.plain)
                }
            }
            .navigationTitle(S.watchRecordings)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(S.done) { dismiss() }
                }
            }
        }
    }
}
