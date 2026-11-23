// =============================================================================
// retranslate-chapter — Dịch lại 1 chương theo yêu cầu của người đọc.
//
// Vì sao phải chạy phía server?
//   - Bảng gemini_keys chỉ admin đọc được, synced_chapters chỉ admin ghi được
//     (RLS) → trình duyệt của người đọc thường KHÔNG thể tự dịch + lưu.
//   - Function này dùng SERVICE ROLE key: đọc key Gemini, gọi API dịch,
//     ghi kết quả vào synced_chapters để mọi người đọc sau đều thấy bản mới.
//
// Bảo vệ quota: chỉ user ĐÃ ĐĂNG NHẬP mới gọi được (kiểm tra JWT trong hàm).
//
// Actions (POST JSON):
//   { action: 'models' }
//     → Quét danh sách model Gemini hỗ trợ generateContent trực tiếp từ API
//       bằng key đang bật trên server, gộp với danh sách mặc định.
//   { action: 'translate', novel_key, chapter_number, model?, title? }
//     → Lấy bản gốc tiếng Trung (format=original) từ API nguồn, dịch bằng
//       Gemini (xoay vòng key + fallback model như bản client), lưu vào
//       synced_chapters, trả về nội dung đã dịch.
//
// Deploy: Supabase Dashboard → Edge Functions → Create a new function
//   tên "retranslate-chapter" → dán toàn bộ file này → Deploy.
//   TẮT "Verify JWT" cho function này (hàm tự kiểm tra đăng nhập bên trong,
//   giống sync-worker).
// =============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const LIST_MODELS_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const CHUNK_LIMIT = 6000;
const CHUNK_TIMEOUT_MS = 45_000;
const TOTAL_DEADLINE_MS = 240_000;
const MAX_SOURCE_CHARS = 48_000;

const TRANSLATE_PROMPT =
  'Bạn là dịch giả truyện Trung Quốc chuyên nghiệp. Dịch đoạn truyện sau từ tiếng Trung sang tiếng Việt, ' +
  'văn phong truyện tu tiên/huyền huyễn mượt mà, giữ nguyên tên riêng và thuật ngữ, ' +
  'không thêm bớt hay bình luận, chỉ trả về bản dịch:';

interface ModelOption {
  id: string;
  name: string;
  badge: string;
  desc: string;
}

/** Danh sách model mặc định (khớp GEMINI_MODELS phía client). */
const DEFAULT_MODELS: ModelOption[] = [
  { id: 'auto', name: 'Tự động xoay vòng (Auto Fallback)', badge: 'Khuyên dùng', desc: 'Ưu tiên Gemini 2.5 Flash; tự chuyển model dự phòng khi hết quota/lỗi.' },
  { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash', badge: 'Cân bằng', desc: 'Nhanh, ổn định, hợp chương dài.' },
  { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', badge: 'Chất lượng cao', desc: 'Văn phong cổ trang, thuật ngữ phức tạp chuẩn xác nhất.' },
  { id: 'gemini-2.5-flash-lite', name: 'Gemini 2.5 Flash-Lite', badge: 'Siêu tốc · Tiết kiệm', desc: 'Rất nhanh, tiết kiệm quota.' },
  { id: 'gemini-3-flash-preview', name: 'Gemini 3.0 Flash Preview', badge: 'Thế hệ 3', desc: 'Thế hệ 3, ngữ cảnh rộng.' },
  { id: 'gemini-3.1-pro-preview', name: 'Gemini 3.1 Pro Preview', badge: 'Thế hệ 3.1 Pro', desc: 'Cao cấp nhất của thế hệ 3.1.' },
  { id: 'gemini-3.1-flash-lite-preview', name: 'Gemini 3.1 Flash-Lite Preview', badge: 'Thế hệ 3.1 Lite', desc: 'Nhẹ, tốc độ tức thì.' },
  { id: 'gemini-2.0-flash', name: 'Gemini 2.0 Flash', badge: 'Ổn định', desc: 'Tương thích rộng với mọi API key.' },
  { id: 'gemini-2.0-flash-lite', name: 'Gemini 2.0 Flash-Lite', badge: 'Nhẹ', desc: 'Bản 2.0 rút gọn.' },
  { id: 'gemini-1.5-pro', name: 'Gemini 1.5 Pro', badge: 'Legacy Pro', desc: 'Ngữ cảnh lớn.' },
  { id: 'gemini-1.5-flash', name: 'Gemini 1.5 Flash', badge: 'Legacy Flash', desc: 'Nhẹ và ổn định.' },
];

const AUTO_FALLBACK_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-3-flash-preview',
  'gemini-2.0-flash',
  'gemini-1.5-flash',
];

type Supa = ReturnType<typeof createClient>;

interface GeminiKeyRow {
  id: string;
  label: string;
  api_key: string;
}

async function getActiveKeys(sb: Supa): Promise<GeminiKeyRow[]> {
  const { data, error } = await sb
    .from('gemini_keys')
    .select('id,label,api_key')
    .eq('is_active', true)
    .order('created_at');
  if (error) throw new Error(`Đọc Gemini keys thất bại: ${error.message}`);
  return (data ?? []) as GeminiKeyRow[];
}

/** Quét model trực tiếp từ Gemini API bằng key đang bật (giống fetchAvailableGeminiModels phía client). */
async function scanModels(keys: GeminiKeyRow[]): Promise<ModelOption[]> {
  const base = [...DEFAULT_MODELS];
  const known = new Set(base.map((m) => m.id));
  for (const k of keys) {
    try {
      const res = await fetch(`${LIST_MODELS_URL}?key=${encodeURIComponent(k.api_key.trim())}`);
      if (!res.ok) continue;
      const json = (await res.json()) as {
        models?: {
          name?: string;
          displayName?: string;
          description?: string;
          supportedGenerationMethods?: string[];
        }[];
      };
      for (const m of json.models ?? []) {
        const methods = m.supportedGenerationMethods ?? [];
        if (!methods.includes('generateContent')) continue;
        const id = (m.name ?? '').replace(/^models\//, '').trim();
        if (!id || known.has(id)) continue;
        if (/(embedding|aqa|tts|imagen|veo|robotics|computer-use|audio)/i.test(id)) continue;
        if (!id.startsWith('gemini-')) continue;
        known.add(id);
        base.push({
          id,
          name: m.displayName?.trim() || id,
          badge: 'API Live',
          desc: m.description?.trim() || `Model ${id} khả dụng trên API key của bạn.`,
        });
      }
      break; // quét được bằng 1 key là đủ
    } catch {
      /* thử key tiếp theo */
    }
  }
  return base;
}

/** Chia text thành chunk ≤ CHUNK_LIMIT, ưu tiên cắt ở ranh giới đoạn (giống client). */
function chunkText(text: string, limit = CHUNK_LIMIT): string[] {
  const paras = text.split(/\n{2,}/);
  const chunks: string[] = [];
  let cur = '';
  for (const p of paras) {
    const piece = cur ? `${cur}\n\n${p}` : p;
    if (piece.length > limit && cur) {
      chunks.push(cur);
      cur = p.length > limit ? p.slice(0, limit) : p;
      let rest = p.length > limit ? p.slice(limit) : '';
      while (rest.length > limit) {
        chunks.push(rest.slice(0, limit));
        rest = rest.slice(limit);
      }
      if (rest) cur = rest;
    } else if (piece.length > limit) {
      for (let i = 0; i < p.length; i += limit) chunks.push(p.slice(i, i + limit));
      cur = '';
    } else {
      cur = piece;
    }
  }
  if (cur) chunks.push(cur);
  return chunks.filter((c) => c.trim().length > 0);
}

interface GenResponse {
  candidates?: { content?: { parts?: { text?: string }[] } }[];
  error?: { message?: string };
}

async function translateChunk(
  chunk: string,
  key: string,
  prompt: string,
  modelId: string,
  timeoutMs: number,
): Promise<string> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  const cleanModel = modelId.replace(/^models\//, '').trim() || 'gemini-2.5-flash';
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(key.trim())}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: `${prompt}\n\n${chunk}` }] }],
          generationConfig: { temperature: 0.3, maxOutputTokens: 8192 },
        }),
      },
    );
    if (!res.ok) {
      let detail = '';
      try {
        const j = (await res.json()) as GenResponse;
        detail = j.error?.message ?? '';
      } catch {
        /* bỏ qua */
      }
      throw new Error(`[${cleanModel}] Gemini HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
    }
    const json = (await res.json()) as GenResponse;
    const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('').trim() ?? '';
    if (!text) throw new Error(`[${cleanModel}] Gemini trả về rỗng.`);
    return text;
  } finally {
    clearTimeout(t);
  }
}

function buildModelCandidates(requested?: string): string[] {
  const chosen = (requested ?? '').trim();
  if (!chosen || chosen === 'auto') return [...AUTO_FALLBACK_MODELS];
  const list = [chosen];
  for (const fb of AUTO_FALLBACK_MODELS) if (!list.includes(fb)) list.push(fb);
  return list;
}

function errMsg(e: unknown): string {
  if (e instanceof Error) {
    if (e.name === 'AbortError') return 'hết thời gian chờ';
    return e.message;
  }
  return 'lỗi không xác định';
}

/* ---------------- Nguồn API + bản gốc ---------------- */

function stripSlash(s: string): string {
  return s.replace(/\/+$/, '');
}

async function resolveBaseUrl(sb: Supa, sourceId: string): Promise<string | null> {
  const { data } = await sb
    .from('api_sources')
    .select('openapi_url, base_url')
    .eq('id', sourceId)
    .maybeSingle();
  if (!data) return null;
  const row = data as { openapi_url: string; base_url: string | null };
  if (row.base_url) return stripSlash(row.base_url);
  try {
    const res = await fetch(row.openapi_url, { headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    const j = (await res.json()) as { servers?: { url?: string }[] };
    const u = j.servers?.[0]?.url;
    return u ? stripSlash(u) : null;
  } catch {
    return null;
  }
}

interface ChapterPayload {
  content: string;
  title: string;
}

async function fetchChapter(
  base: string,
  apiId: string,
  num: number,
  format: 'original' | 'translated',
): Promise<ChapterPayload | null> {
  const res = await fetch(
    `${base}/api/v1/novels/${encodeURIComponent(apiId)}/chapters/${num}?format=${format}`,
    { headers: { Accept: 'application/json' } },
  );
  if (!res.ok) return null;
  const text = await res.text();
  if (!text.trim()) return null;
  try {
    const json = JSON.parse(text) as unknown;
    if (typeof json === 'string') return { content: json, title: '' };
    if (json && typeof json === 'object') {
      const d = ((json as { data?: unknown }).data ?? json) as Record<string, unknown>;
      for (const k of ['content', 'text', 'body', 'contentHtml', 'html']) {
        if (typeof d[k] === 'string' && (d[k] as string).trim()) {
          return {
            content: d[k] as string,
            title: typeof d.title === 'string' ? (d.title as string).trim() : '',
          };
        }
      }
    }
  } catch {
    /* không phải JSON → text thuần */
  }
  return { content: text, title: '' };
}

interface NovelMeta {
  title: string;
  author: string | null;
  description: string | null;
  coverUrl: string | null;
  status: string | null;
  chaptersCount: number;
  translatedChaptersCount: number;
}

async function fetchNovelMeta(base: string, apiId: string): Promise<NovelMeta | null> {
  try {
    const res = await fetch(`${base}/api/v1/novels/${encodeURIComponent(apiId)}`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: unknown };
    const d = (json.data ?? json) as Record<string, unknown>;
    const num = (v: unknown) =>
      typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && /^\d+$/.test(v.trim()) ? parseInt(v.trim(), 10) : 0;
    return {
      title: String(d.title ?? 'Không tên'),
      author: (d.author as string | null) ?? null,
      description: (d.description as string | null) ?? null,
      coverUrl: (d.coverUrl as string | null) ?? (d.cover as string | null) ?? null,
      status: typeof d.status === 'string' ? d.status : null,
      chaptersCount: num(d.chaptersCount),
      translatedChaptersCount: Math.max(num(d.translatedChaptersCount), num(d.chaptersCount)),
    };
  } catch {
    return null;
  }
}

/** Đảm bảo synced_novels có dòng cho truyện này (FK của synced_chapters). */
async function ensureNovelRow(
  sb: Supa,
  novelKey: string,
  sourceId: string,
  apiId: string,
  base: string,
): Promise<void> {
  const { data } = await sb.from('synced_novels').select('id').eq('id', novelKey).maybeSingle();
  if (data) return;
  const meta = await fetchNovelMeta(base, apiId);
  const { error } = await sb.from('synced_novels').insert({
    id: novelKey,
    source_id: sourceId,
    api_id: apiId,
    title: meta?.title ?? apiId,
    author: meta?.author ?? null,
    description: meta?.description ?? null,
    cover_url: meta?.coverUrl ?? null,
    status: meta?.status ?? null,
    chapters_count: meta?.chaptersCount ?? 0,
    translated_count: meta?.translatedChaptersCount ?? 0,
    synced_chapters: 0,
    last_synced_at: new Date().toISOString(),
  });
  if (error && !/duplicate|already exists/i.test(error.message)) {
    throw new Error(`Tạo dòng truyện trong DB thất bại: ${error.message}`);
  }
}

/* ---------------- Hành động: dịch lại ---------------- */

async function doTranslate(
  sb: Supa,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const novelKey = typeof body.novel_key === 'string' ? body.novel_key.trim() : '';
  const chapterNumber =
    typeof body.chapter_number === 'number' ? Math.floor(body.chapter_number) : NaN;
  const model = typeof body.model === 'string' ? body.model : undefined;
  const clientTitle = typeof body.title === 'string' ? body.title.trim() : '';
  if (!novelKey || !Number.isFinite(chapterNumber) || chapterNumber < 1) {
    throw new Error('Thiếu novel_key / chapter_number hợp lệ.');
  }
  const sep = novelKey.indexOf(':');
  if (sep <= 0) throw new Error('novel_key không đúng định dạng.');
  const sourceId = novelKey.slice(0, sep);
  const apiId = novelKey.slice(sep + 1);
  if (sourceId === 'manual') {
    throw new Error('Truyện nhập tay không có bản gốc từ API nên không dịch lại tự động được.');
  }

  const base = await resolveBaseUrl(sb, sourceId);
  if (!base) throw new Error('Không tìm thấy nguồn API của truyện này.');

  // 1) Lấy bản gốc tiếng Trung
  const orig = await fetchChapter(base, apiId, chapterNumber, 'original');
  if (!orig || !orig.content.trim()) {
    throw new Error(`API nguồn chưa có bản gốc của chương ${chapterNumber}.`);
  }
  const srcText = orig.content.trim();
  const cjk = (srcText.match(/[\u4e00-\u9fff]/g) ?? []).length;
  if (srcText.length > 200 && cjk / srcText.length < 0.05) {
    throw new Error('Bản gốc chương này không phải tiếng Trung (có thể truyện vốn đã là tiếng Việt) — không cần dịch lại.');
  }
  if (srcText.length > MAX_SOURCE_CHARS) {
    throw new Error(`Chương quá dài (${srcText.length} ký tự) — nhờ admin dịch trong trang quản trị.`);
  }

  // 2) Chuẩn bị key + phong cách mặc định
  const keys = await getActiveKeys(sb);
  if (keys.length === 0) {
    throw new Error('Chưa có Gemini API key nào đang bật trên server. Nhờ admin thêm key trong Admin → Gemini.');
  }
  let prompt = TRANSLATE_PROMPT;
  try {
    const { data: style } = await sb
      .from('translation_styles')
      .select('prompt')
      .eq('is_default', true)
      .maybeSingle();
    const p = (style as { prompt?: string } | null)?.prompt;
    if (p && p.trim()) prompt = p.trim();
  } catch {
    /* dùng prompt mặc định */
  }

  // 3) Dịch (xoay key + fallback model, có deadline tổng)
  const candidates = buildModelCandidates(model);
  const chunks = chunkText(srcText);
  const startedAt = Date.now();
  const out: string[] = [];
  let usedModel = candidates[0];
  for (let i = 0; i < chunks.length; i++) {
    let translated: string | null = null;
    let lastErr: unknown = null;
    outer: for (const modelId of candidates) {
      for (let a = 0; a < keys.length; a++) {
        const remain = TOTAL_DEADLINE_MS - (Date.now() - startedAt);
        if (remain <= 5_000) {
          lastErr = new Error('quá thời gian xử lý phía server');
          break outer;
        }
        const k = keys[(i + a) % keys.length];
        try {
          translated = await translateChunk(
            chunks[i],
            k.api_key,
            prompt,
            modelId,
            Math.min(CHUNK_TIMEOUT_MS, remain),
          );
          usedModel = modelId;
          break outer;
        } catch (e) {
          lastErr = e;
        }
      }
    }
    if (translated === null) {
      throw new Error(
        `Dịch thất bại ở đoạn ${i + 1}/${chunks.length} (${errMsg(lastErr)}). ` +
          'Tất cả key và model dự phòng đều lỗi hoặc hết quota — thử lại sau.',
      );
    }
    out.push(translated);
  }
  const translatedText = out.join('\n\n');

  // 4) Lưu vào database
  await ensureNovelRow(sb, novelKey, sourceId, apiId, base);
  const title = orig.title || clientTitle || `Chương ${chapterNumber}`;
  const nowIso = new Date().toISOString();
  const { error: upErr } = await sb.from('synced_chapters').upsert(
    {
      novel_id: novelKey,
      chapter_number: chapterNumber,
      title,
      content: translatedText,
      synced_at: nowIso,
    },
    { onConflict: 'novel_id,chapter_number' },
  );
  if (upErr) throw new Error(`Lưu chương vào DB thất bại: ${upErr.message}`);

  // Cập nhật bộ đếm của truyện (giống ChapterManager khi lưu tay)
  try {
    const { count } = await sb
      .from('synced_chapters')
      .select('chapter_number', { count: 'exact', head: true })
      .eq('novel_id', novelKey);
    const { data: maxRows } = await sb
      .from('synced_chapters')
      .select('chapter_number')
      .eq('novel_id', novelKey)
      .order('chapter_number', { ascending: false })
      .limit(1);
    const maxNum =
      (maxRows as { chapter_number: number }[] | null)?.[0]?.chapter_number ?? chapterNumber;
    await sb
      .from('synced_novels')
      .update({
        synced_chapters: count ?? 0,
        translated_count: maxNum,
        chapters_count: maxNum,
        last_synced_at: nowIso,
      })
      .eq('id', novelKey);
  } catch {
    /* bộ đếm phụ — bỏ qua nếu lỗi */
  }

  return {
    ok: true,
    content: translatedText,
    title,
    model_used: usedModel,
    chunks: chunks.length,
  };
}

/* ---------------- HTTP handler ---------------- */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

async function requireLoggedInUser(req: Request, sb: Supa): Promise<boolean> {
  const auth = req.headers.get('Authorization') ?? '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  if (!token || token === SERVICE_KEY) return false;
  try {
    const { data, error } = await sb.auth.getUser(token);
    return !error && !!data?.user?.id;
  } catch {
    return false;
  }
}

Deno.serve(async (req: Request): Promise<Response> => {
  const json = (obj: unknown, status = 200): Response =>
    new Response(JSON.stringify(obj), {
      status,
      headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
    });
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...CORS_HEADERS } });
  }
  if (req.method !== 'POST') return json({ ok: false, error: 'Chỉ hỗ trợ POST.' }, 405);
  if (!SUPABASE_URL || !SERVICE_KEY) {
    return json({ ok: false, error: 'Thiếu SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY.' }, 500);
  }
  const sb = createClient(SUPABASE_URL, SERVICE_KEY);
  if (!(await requireLoggedInUser(req, sb))) {
    return json({ ok: false, error: 'Cần đăng nhập để dùng tính năng dịch lại.' }, 401);
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: 'Body phải là JSON.' }, 400);
  }

  try {
    const action = typeof body.action === 'string' ? body.action : 'translate';
    if (action === 'models') {
      const keys = await getActiveKeys(sb);
      if (keys.length === 0) {
        return json({
          ok: true,
          models: DEFAULT_MODELS,
          note: 'Chưa có key nào đang bật — trả danh sách mặc định.',
        });
      }
      const models = await scanModels(keys);
      return json({ ok: true, models });
    }
    if (action === 'translate') {
      const result = await doTranslate(sb, body);
      return json(result);
    }
    return json({ ok: false, error: `Action không hợp lệ: ${action}` }, 400);
  } catch (e) {
    return json({ ok: false, error: errMsg(e) }, 500);
  }
});
