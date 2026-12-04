import ActivityKit
import Foundation
import WebKit

final class LiveActivityBridge: NSObject, WKScriptMessageHandler {
  private var lastPayloadKey: String = ""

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
      Task {
        await endAllActivities()
      }
      return
    }

    guard mode == "running" || mode == "negative" else { return }

    let category = (dict["category"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
    let task = (dict["task"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
    let tsMs = (mode == "running" ? dict["startedAtMs"] : dict["stoppedAtMs"]) as? Double
    let startDate = tsMs != nil ? Date(timeIntervalSince1970: tsMs! / 1000.0) : Date()

    let cleanCategory = (category?.isEmpty == false) ? category! : (mode == "running" ? "Tracking" : "Stopped")
    let cleanTask = (task?.isEmpty == false) ? task! : (mode == "running" ? cleanCategory : "Switch to next task")

    let key = "\(mode)|\(cleanCategory)|\(cleanTask)|\(Int(startDate.timeIntervalSince1970))"
    if key == lastPayloadKey { return }
    lastPayloadKey = key

    let state = IntuitionTimerAttributes.ContentState(
      mode: mode,
      category: cleanCategory,
      task: cleanTask,
      startDate: startDate
    )

    Task {
      await startOrUpdateActivity(state: state)
    }
  }

  private func startOrUpdateActivity(state: IntuitionTimerAttributes.ContentState) async {
    guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }

    let content = ActivityContent(state: state, staleDate: nil)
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
