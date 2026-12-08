import ActivityKit
import Foundation
import WebKit

final class LiveActivityBridge: NSObject, WKScriptMessageHandler {
  private var lastPayloadKey: String = ""
  private var generation: Int = 0
  private var activeTask: Task<Void, Never>?

  func userContentController(
    _ userContentController: WKUserContentController,
    didReceive message: WKScriptMessage
  ) {
    guard message.name == "liveActivity",
          let dict = message.body as? [String: Any],
          let mode = dict["mode"] as? String
    else {
      return
    }

    if mode == "idle" {
      lastPayloadKey = "idle"
      enqueue {
        await self.endAllActivities()
      }
      return
    }

    guard mode == "running" || mode == "negative" else { return }

    let category = (dict["category"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
    let task = (dict["task"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
    let tsMs = (mode == "running" ? dict["startedAtMs"] : dict["stoppedAtMs"]) as? Double
    let startDate = tsMs != nil ? Date(timeIntervalSince1970: tsMs! / 1000.0) : Date()

    // Never display a forgotten/corrupted timer older than 18 hours
    if Date().timeIntervalSince(startDate) > 18 * 3600 {
      lastPayloadKey = "idle"
      enqueue {
        await self.endAllActivities()
      }
      return
    }

    let cleanCategory = (category?.isEmpty == false) ? category! : (mode == "running" ? "Tracking" : "Stopped")
    let cleanTask = (task?.isEmpty == false) ? task! : (mode == "running" ? cleanCategory : "Switch to next task")

    let key = "\(mode)|\(cleanCategory)|\(cleanTask)|\(Int(startDate.timeIntervalSince1970))"
    if key == lastPayloadKey && !Activity<IntuitionTimerAttributes>.activities.isEmpty {
      return
    }
    lastPayloadKey = key

    let state = IntuitionTimerAttributes.ContentState(
      mode: mode,
      category: cleanCategory,
      task: cleanTask,
      startDate: startDate
    )

    enqueue {
      await self.startOrUpdateActivity(state: state)
    }
  }

  /// Serializes Live Activity updates in strict order so an older async update
  /// can never finish after a newer Stop/Switch and resurrect an outdated task.
  private func enqueue(_ work: @escaping () async -> Void) {
    generation += 1
    let currentGen = generation
    let previousTask = activeTask
    activeTask = Task {
      await previousTask?.value
      guard currentGen == self.generation else { return }
      await work()
    }
  }

  private func startOrUpdateActivity(state: IntuitionTimerAttributes.ContentState) async {
    guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }

    let staleDate = Date().addingTimeInterval(12 * 3600)
    let content = ActivityContent(state: state, staleDate: staleDate)
    let existing = Activity<IntuitionTimerAttributes>.activities

    if let first = existing.first {
      await first.update(content)
      if existing.count > 1 {
        for extra in existing.dropFirst() {
          await extra.end(nil, dismissalPolicy: .immediate)
        }
      }
      return
    }

    do {
      _ = try Activity<IntuitionTimerAttributes>.request(
        attributes: IntuitionTimerAttributes(),
        content: content,
        pushType: nil
      )
    } catch {
      print("[Intuition] Failed to start Live Activity: \(error.localizedDescription)")
    }
  }

  private func endAllActivities() async {
    for activity in Activity<IntuitionTimerAttributes>.activities {
      await activity.end(nil, dismissalPolicy: .immediate)
    }
  }
}
