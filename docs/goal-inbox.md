# Automatic Day Goals from Google Sheets

The dated sheets are exports. Put new to-dos in a separate tab so the current export won't erase them.

1. In the private Intuition data spreadsheet, use a tab named `Goal Inbox` with headers `Date`, `Task`, `Group`, and `ID`. Format Date and ID as plain text. Use `YYYY-MM-DD`, one task per row, an optional group, and a unique stable ID (for example `dec15-resource-check`). Use a different ID for a different task.
2. On the Day screen, tap **Sign in with Google**. Continue only if the browser's match code agrees with the one shown in Intuition. Use the Google account that owns the spreadsheet and allow Google Sheets access. Return to the app. No app key or code is typed.
3. Open the date you want. Intuition imports automatically when the Day screen opens, returns to the foreground, or refreshes while visible. It doesn't add the same row twice, edit other days, or record time. Spreadsheet editors can add rows without signing in to Intuition.

## Deployment

- Configure `INTUITION_OWNER_GOOGLE_EMAIL` in Production with the owner's exact Google account. Retain `INTUITION_GOAL_INBOX_KEY` only as the server-side cookie signing secret; it is never sent to or entered in the app. The existing Google OAuth web client needs the registered `https://airbnb710.com/api/schoolwork/oauth` callback and managed private Blob storage. No settings outside the ClearOps project are required.
- Owner sign-in also gates private cloud tracker, Google sync, and subscription endpoints on the custom domain. Existing local entries stay in place. Other devices sign in separately; sessions are renewed by signing in after 30 days or after cookies are cleared. Imported goal titles are not included in the existing shared push notification stream.
- On the iPhone, the Google consent flow opens the system browser, not the embedded app browser. A short-lived device transaction binds the approval to the initiating Intuition screen. The final OAuth code, Google tokens, and server signing key never pass through the Day screen.

Before relying on the feature, write a test goal through the Sheets API or connector, open its intended local date after sign-in, and reload twice. Check that there is one task, that existing entries are unchanged, and that a signed-out browser cannot read the inbox or cloud tracker.
