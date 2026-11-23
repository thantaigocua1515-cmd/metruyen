import { getSupabase } from './supabase';
import type { GeminiModelOption } from './translate';

/**
 * Dịch lại 1 chương từ phía người đọc — chạy qua Edge Function
 * `retranslate-chapter` phía server (nơi giữ Gemini API key và quyền ghi DB).
 * Client chỉ gửi yêu cầu kèm JWT đăng nhập; function tự lấy bản gốc tiếng
 * Trung từ API nguồn, dịch bằng Gemini rồi lưu vào synced_chapters.
 */

export interface RetranslateResult {
  content: string;
  title: string;
  modelUsed: string;
  chunks: number;
}

interface FnErrorBody {
  ok?: boolean;
  error?: string;
}

/** Bóc thông điệp lỗi tiếng Việt từ response của Edge Function (nếu có). */
async function extractFnError(error: unknown): Promise<string> {
  const fallback = 'Không gọi được máy chủ dịch. Thử lại sau ít phút.';
  if (!error || typeof error !== 'object') return fallback;
  const ctx = (error as { context?: unknown }).context;
  try {
    if (ctx && typeof (ctx as Response).clone === 'function') {
      const body = (await (ctx as Response).clone().json()) as FnErrorBody;
      if (body?.error) return body.error;
    }
  } catch {
    /* bỏ qua */
  }
  const msg = (error as { message?: string }).message ?? '';
  if (/failed to fetch|network/i.test(msg)) {
    return 'Không kết nối được máy chủ dịch (kiểm tra mạng rồi thử lại).';
  }
  if (/404|not found/i.test(msg)) {
    return 'Tính năng dịch lại đang được triển khai phía máy chủ — thử lại sau ít phút.';
  }
  return fallback;
}

/** Quét danh sách model Gemini trực tiếp từ API bằng key trên server. */
export async function scanServerGeminiModels(): Promise<GeminiModelOption[]> {
  const supabase = getSupabase();
  const { data, error } = await supabase.functions.invoke('retranslate-chapter', {
    body: { action: 'models' },
  });
  if (error) throw new Error(await extractFnError(error));
  const models = (data as { models?: GeminiModelOption[] } | null)?.models;
  if (!Array.isArray(models) || models.length === 0) {
    throw new Error('Máy chủ không trả về danh sách model.');
  }
  return models;
}

/** Dịch lại đúng 1 chương và lưu bản dịch mới vào database (phía server). */
export async function retranslateChapterOnServer(params: {
  novelKey: string;
  chapterNumber: number;
  model: string;
  title: string;
}): Promise<RetranslateResult> {
  const supabase = getSupabase();
  const { data, error } = await supabase.functions.invoke('retranslate-chapter', {
    body: {
      action: 'translate',
      novel_key: params.novelKey,
      chapter_number: params.chapterNumber,
      model: params.model,
      title: params.title,
    },
  });
  if (error) throw new Error(await extractFnError(error));
  const d = data as {
    ok?: boolean;
    error?: string;
    content?: string;
    title?: string;
    model_used?: string;
    chunks?: number;
  } | null;
  if (!d?.ok || typeof d.content !== 'string') {
    throw new Error(d?.error || 'Máy chủ dịch không trả về nội dung.');
  }
  return {
    content: d.content,
    title: d.title || params.title,
    modelUsed: d.model_used || params.model,
    chunks: d.chunks ?? 0,
  };
}
