export const webBaseURL =
  process.env.TILDE_PLAYWRIGHT_WEB_BASE_URL?.replace(/\/$/, "") ??
  "http://127.0.0.1:4173";
