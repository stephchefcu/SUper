// Calls to Telegram's Bot API, shared by the SUper bot code (telegram.ts) and SU (su.ts).
// In the emulator nothing reaches Telegram: each call is logged instead (so local runs show what the
// bot would have sent) and answered as if it worked. The one exception is local testing with a
// separate dev bot (scripts/su-dev-bot.mjs): with SU_DEV_BOT_TOKEN in functions/.env.demo-su-dev,
// the emulator really sends, through that bot only.
export const TELEGRAM_BOT_SECRET = ['TELEGRAM_BOT_TOKEN'];

export type TelegramResult = { ok: boolean; error_code?: number; description?: string; result?: unknown };

export async function telegramApi(method: string, body: Record<string, unknown>): Promise<TelegramResult> {
  const emulator = process.env.FUNCTIONS_EMULATOR === 'true';
  const token = emulator ? process.env.SU_DEV_BOT_TOKEN : process.env.TELEGRAM_BOT_TOKEN;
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

/** Sends a file (a CSV, a photo): Telegram takes those as a form upload, not JSON. */
export async function telegramUpload(method: string, field: string, params: Record<string, unknown>, file: { data: Buffer; name: string; type: string }): Promise<TelegramResult> {
  const emulator = process.env.FUNCTIONS_EMULATOR === 'true';
  const token = emulator ? process.env.SU_DEV_BOT_TOKEN : process.env.TELEGRAM_BOT_TOKEN;
  if (emulator && !token) {
    console.log(`[telegram] ${method} ${JSON.stringify(params)} + ${file.name} (${file.data.length} bytes)`);
    return { ok: true };
  }
  if (!token) return { ok: false, description: 'TELEGRAM_BOT_TOKEN is not configured' };
  const form = new FormData();
  for (const [k, v] of Object.entries(params)) form.append(k, typeof v === 'string' ? v : JSON.stringify(v));
  form.append(field, new Blob([new Uint8Array(file.data)], { type: file.type }), file.name);
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', body: form });
    return (await res.json()) as TelegramResult;
  } catch (e) {
    return { ok: false, description: String(e) };
  }
}
