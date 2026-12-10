// Calls to Telegram's Bot API, shared by the SUper bot code (telegram.ts) and SU Club (su-club.ts).
// In the emulator nothing reaches Telegram: each call is logged instead (so local runs show what the
// bot would have sent) and answered as if it worked. The one exception is local testing with a
// separate dev bot (scripts/su-club-dev-bot.mjs): with SU_CLUB_DEV_BOT_TOKEN in functions/.env.local,
// the emulator really sends, through that bot only.
export const TELEGRAM_BOT_SECRET = ['TELEGRAM_BOT_TOKEN'];

export type TelegramResult = { ok: boolean; error_code?: number; description?: string; result?: unknown };

export async function telegramApi(method: string, body: Record<string, unknown>): Promise<TelegramResult> {
  const emulator = process.env.FUNCTIONS_EMULATOR === 'true';
  const token = emulator ? process.env.SU_CLUB_DEV_BOT_TOKEN : process.env.TELEGRAM_BOT_TOKEN;
  if (emulator && !token) {
    console.log(`[telegram] ${method} ${JSON.stringify(body)}`);
    return { ok: true };
  }
  if (!token) return { ok: false, description: 'TELEGRAM_BOT_TOKEN is not configured' };
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    return (await res.json()) as TelegramResult;
  } catch (e) {
    return { ok: false, description: String(e) };
  }
}
