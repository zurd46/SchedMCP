import { config } from "../config.js";
import { logger } from "../utils/logger.js";

export async function sendTelegram(message: string): Promise<boolean> {
  if (!config.telegram.botToken || !config.telegram.chatId) {
    logger.info("Telegram not configured, skipping notification");
    return false;
  }

  try {
    const url = `https://api.telegram.org/bot${config.telegram.botToken}/sendMessage`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: config.telegram.chatId,
        text: message,
        parse_mode: "Markdown",
      }),
    });

    if (!res.ok) {
      const body = await res.text();
      logger.error("Telegram send failed", { status: res.status, body });
      return false;
    }

    logger.info("Telegram notification sent");
    return true;
  } catch (err) {
    logger.error("Telegram send error", { error: err instanceof Error ? err.message : String(err) });
    return false;
  }
}
