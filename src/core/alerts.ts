// Slack alerts to #product-logs via an incoming webhook. Best effort: never throws.

export async function slackAlert(text: string) {
  const url = process.env.SLACK_WEBHOOK_URL;
  if (!url) {
    console.warn(`[alert] ${text}`);
    return;
  }
  try {
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: `:mag: search-scout: ${text}` }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    console.error("slack alert failed", e);
  }
}
