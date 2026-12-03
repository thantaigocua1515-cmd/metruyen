import { getSupabase } from './supabase';

/**
 * API dịch scode.pw (định dạng OpenAI). scode.pw không bật CORS nên trình duyệt
 * gọi qua Edge Function `scode-translate` (chỉ admin), nơi đọc project key từ
 * bảng scode_config.
 */

export const SCODE_MODEL_ID = 'scode';
export const SCODE_DEFAULT_BASE_URL = 'https://scode.pw/v1';
export const SCODE_DEFAULT_MODEL = 'gpt-6.1-sol';

export interface ScodeConfig {
  base_url: string;
  api_key: string;
  model: string;
  enabled: boolean;
}

/** Đọc cấu hình scode (1 dòng duy nhất, id=1). */
export async function getScodeConfig(): Promise<ScodeConfig | null> {
  try {
    const { data, error } = await getSupabase()
      .from('scode_config')
      .select('base_url,api_key,model,enabled')
      .eq('id', 1)
      .maybeSingle();
    if (error || !data) return null;
    return data as ScodeConfig;
  } catch {
    return null;
  }
}

export async function saveScodeConfig(cfg: ScodeConfig): Promise<void> {
  if (cfg.base_url.trim() && !/^https:\/\//i.test(cfg.base_url.trim())) {
    throw new Error('Base URL phải bắt đầu bằng https://');
  }
  const { error } = await getSupabase()
    .from('scode_config')
    .upsert(
      {
        id: 1,
        base_url: cfg.base_url.trim() || SCODE_DEFAULT_BASE_URL,
        api_key: cfg.api_key.trim(),
        model: cfg.model.trim() || SCODE_DEFAULT_MODEL,
        enabled: cfg.enabled,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' },
    );
  if (error) {
    throw new Error(
      /scode_config/.test(error.message)
        ? 'Chưa có bảng scode_config — chạy file supabase/migration-scode.sql trong Supabase SQL Editor trước.'
        : `Lưu cấu hình thất bại: ${error.message}`,
    );
  }
}

async function invoke(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { data, error } = await getSupabase().functions.invoke('scode-translate', { body });
  if (error) {
    let msg = '';
    try {
      const ctx = (error as { context?: Response }).context;
      if (ctx && typeof ctx.clone === 'function') {
        msg = ((await ctx.clone().json()) as { error?: string })?.error ?? '';
      }
    } catch {
      /* bỏ qua */
    }
    if (!msg) {
      const raw = (error as { message?: string }).message ?? '';
      msg = /404|not found|failed to send/i.test(raw)
        ? 'Chưa deploy Edge Function "scode-translate" trên Supabase (xem README mục 11).'
        : raw || 'Không gọi được máy chủ dịch.';
    }
    throw new Error(msg);
  }
  const d = (data ?? {}) as Record<string, unknown>;
  if (!d.ok) throw new Error(typeof d.error === 'string' ? d.error : 'Máy chủ dịch trả về lỗi.');
  return d;
}

/** Gọi thử scode.pw bằng cấu hình đã lưu; trả tên model. */
export async function testScode(): Promise<string> {
  const d = await invoke({ action: 'test' });
  return String(d.model ?? '');
}

/** Dịch 1 đoạn (≤ 12.000 ký tự) qua scode.pw. */
export async function scodeTranslateChunk(text: string, prompt: string): Promise<string> {
  const d = await invoke({ action: 'translate', text, prompt });
  const out = typeof d.text === 'string' ? d.text.trim() : '';
  if (!out) throw new Error('scode.pw trả về rỗng.');
  return out;
}
