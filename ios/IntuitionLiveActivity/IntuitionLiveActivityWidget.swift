import ActivityKit
import SwiftUI
import WidgetKit

struct IntuitionLiveActivityWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: IntuitionTimerAttributes.self) { context in
      LockScreenLiveActivityView(state: context.state)
        .activityBackgroundTint(Color(red: 15/255, green: 15/255, blue: 16/255).opacity(0.92))
        .activitySystemActionForegroundColor(.white)
    } dynamicIsland: { context in
      let isNegative = context.state.mode == "negative"
      let accentColor: Color = isNegative
        ? Color(red: 248/255, green: 113/255, blue: 113/255)
        : Color(red: 52/255, green: 211/255, blue: 153/255)

      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          HStack(spacing: 6) {
            Circle()
              .fill(accentColor)
              .frame(width: 8, height: 8)
            Text(context.state.category)
              .font(.caption.weight(.semibold))
              .foregroundColor(accentColor)
              .lineLimit(1)
          }
          .padding(.leading, 4)
        }

        DynamicIslandExpandedRegion(.trailing) {
          HStack(spacing: 2) {
            if isNegative {
              Text("-")
                .font(.system(.title3, design: .rounded).weight(.bold))
                .foregroundColor(accentColor)
            }
            Text(context.state.startDate, style: .timer)
              .font(.system(.title3, design: .rounded).weight(.bold))
              .monospacedDigit()
              .foregroundColor(isNegative ? accentColor : .white)
              .multilineTextAlignment(.trailing)
              .frame(maxWidth: 96, alignment: .trailing)
          }
          .padding(.trailing, 4)
        }

        DynamicIslandExpandedRegion(.bottom) {
          HStack {
            Text(context.state.task)
              .font(.subheadline.weight(.semibold))
              .foregroundColor(.white)
              .lineLimit(2)
            Spacer(minLength: 8)
            Text(isNegative ? "Switch task" : "Tracking")
              .font(.caption2.weight(.semibold))
              .foregroundColor(.gray)
          }
          .padding(.horizontal, 4)
          .padding(.top, 2)
        }
      } compactLeading: {
        Image(systemName: isNegative ? "pause.circle.fill" : "timer")
          .font(.system(size: 14, weight: .semibold))
          .foregroundColor(accentColor)
      } compactTrailing: {
        HStack(spacing: 1) {
          if isNegative {
            Text("-")
              .font(.caption2.weight(.bold))
              .foregroundColor(accentColor)
          }
          Text(context.state.startDate, style: .timer)
            .font(.caption2.weight(.bold))
            .monospacedDigit()
            .foregroundColor(isNegative ? accentColor : .white)
            .frame(maxWidth: 54, alignment: .trailing)
        }
      } minimal: {
        Image(systemName: isNegative ? "pause.circle.fill" : "timer")
          .font(.system(size: 13, weight: .semibold))
          .foregroundColor(accentColor)
      }
      .widgetURL(URL(string: "intuition://track"))
      .keylineTint(accentColor)
    }
  }
}

private struct LockScreenLiveActivityView: View {
  let state: IntuitionTimerAttributes.ContentState

  var body: some View {
    let isNegative = state.mode == "negative"
    let accentColor: Color = isNegative
      ? Color(red: 248/255, green: 113/255, blue: 113/255)
      : Color(red: 52/255, green: 211/255, blue: 153/255)

    HStack(spacing: 12) {
      VStack(alignment: .leading, spacing: 4) {
        HStack(spacing: 6) {
          Circle()
            .fill(accentColor)
            .frame(width: 8, height: 8)
          Text(state.category)
            .font(.caption.weight(.semibold))
            .foregroundColor(accentColor)
            .lineLimit(1)
        }
        Text(state.task)
          .font(.headline.weight(.semibold))
          .foregroundColor(.white)
          .lineLimit(1)
      }

      Spacer(minLength: 8)

      HStack(spacing: 2) {
        if isNegative {
          Text("-")
            .font(.system(.title2, design: .rounded).weight(.bold))
            .foregroundColor(accentColor)
        }
        Text(state.startDate, style: .timer)
          .font(.system(.title2, design: .rounded).weight(.bold))
          .monospacedDigit()
          .foregroundColor(isNegative ? accentColor : .white)
          .multilineTextAlignment(.trailing)
          .frame(minWidth: 74, alignment: .trailing)
      }
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 14)
  }
}
