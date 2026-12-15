# Import Day Goals from Google Sheets

The dated sheets are exports. Put new to-dos in a separate tab so the existing export won't erase them.

1. In the Intuition data spreadsheet, add a tab named `Goal Inbox`. Put these headers in A1:D1: `Date`, `Task`, `Group`, `ID`.
2. Format Date and ID as plain text. Enter dates as `YYYY-MM-DD` for the day shown in Intuition. Add one task per row, with an optional group and a unique, stable ID such as `dec15-resource-check`. Use a new ID for a distinct task; reusing an ID on the same date does not create a second goal. The importer reads rows 2–1001.
3. In the environment hosting Intuition's existing Google Sheets API, configure the private server variable `INTUITION_GOAL_INBOX_KEY` with a random value at least 32 characters long (for example, generate one locally with `openssl rand -hex 32`). Do not put it in a `VITE_` variable, Git, the spreadsheet, or a chat. Enable it only on a trusted deployment with the existing Sheets connection. Keep the spreadsheet private.
4. In Intuition, select the desired date on the Day screen and choose **Import Sheet goals**. Enter the key directly in the app. The key is kept only while that screen is open. Use the button again after adding more rows; the import is on demand, not background polling. It never writes time entries. A deleted imported task is not re-added by another import of the same row and ID.

For a setup check, write one uniquely named task via the Sheets connector (not by typing into the sheet), and import its date twice. Expect one new goal on the first import and zero on the second. No new entry should appear on the time tracker. Do this in a test deployment or with a non-sensitive test goal before relying on the feature.
