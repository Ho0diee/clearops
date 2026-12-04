import ActivityKit
import Foundation

public struct IntuitionTimerAttributes: ActivityAttributes {
  public struct ContentState: Codable, Hashable {
    /// "running" or "negative"
    public var mode: String
    public var category: String
    public var task: String
    public var startDate: Date

    public init(mode: String, category: String, task: String, startDate: Date) {
      self.mode = mode
      self.category = category
      self.task = task
      self.startDate = startDate
    }
  }

  public init() {}
}
