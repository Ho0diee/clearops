import { handleCallback } from '@vercel/queue';

export const POST = handleCallback(async () => {
  // Legacy Intuition block alert queue messages are intentionally discarded.
});
