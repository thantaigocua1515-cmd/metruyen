// =============================================================================
// scode-translate — Dịch truyện qua API scode.pw (định dạng OpenAI).
//
// Vì sao phải chạy phía server?
//   - scode.pw không trả header CORS nên trình duyệt không gọi trực tiếp được.
//   - Project key (cw_...) nằm trong bảng scode_config, chỉ đọc bằng service role.
//
// Chỉ ADMIN gọi được (hàm tự kiểm tra JWT + profiles.role).
//
// Actions (POST JSON):
//   { action: 'test' }                      → gọi thử 1 câu ngắn, trả { ok, model }
//   { action: 'translate', text, prompt? }  → dịch 1 đoạn (≤ 12.000 ký tự), trả { ok, text, model }
//
// Deploy: Supabase Dashboard → Edge Functions → Create a new function
//   tên "scode-translate" → dán toàn bộ file này → Deploy.
//   TẮT "Verify JWT" (hàm tự kiểm tra đăng nhập bên trong, giống sync-worker).
// =============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const MAX_TEXT_CHARS = 12_000;
const REQUEST_TIMEOUT_MS = 140_000;

const TRANSLATE_PROMPT =
  'Bạn là dịch giả truyện Trung Quốc chuyên nghiệp. Dịch đoạn truyện sau từ tiếng Trung sang tiếng Việt, ' +
  'văn phong truyện tu tiên/huyền huyễn mượt mà, giữ nguyên tên riêng và thuật ngữ, ' +
  'không thêm bớt hay bình luận, chỉ trả về bản dịch.';

type Supa = ReturnType<typeof createClient>;

interface ScodeConfig {
  base_url: string;
  api_key: string;
  model: string;
  enabled: boolean;
}

async function getConfig(sb: Supa): Promise<ScodeConfig> {
  const { data, error } = await sb
    .from('scode_config')
    .select('base_url,api_key,model,enabled')
    .eq('id', 1)
    .maybeSingle();
  if (error) throw new Error(`Đọc cấu hình scode thất bại: ${error.message}`);
  const cfg = data as ScodeConfig | null;
  if (!cfg || !cfg.api_key.trim()) {
    throw new Error('Chưa cấu hình API key scode.pw. Vào Admin → Gemini → mục scode.pw để nhập key.');
  }
  if (!cfg.enabled) throw new Error('API scode.pw đang tắt trong trang quản trị.');
  return cfg;
}

interface ChatResponse {
  choices?: { message?: { content?: string }; finish_reason?: string }[];
  error?: { message?: string } | string;
}

async function chat(cfg: ScodeConfig, system: string, user: string): Promise<string> {
  const base = (cfg.base_url.trim() || 'https://scode.pw/v1').replace(/\/+$/, '');
  if (!/^https:\/\//i.test(base)) throw new Error('Base URL scode phải bắt đầu bằng https://');
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.api_key.trim()}`,
        'Content-Type': 'application/json',
      },
      signal: ctrl.signal,
      body: JSON.stringify({
        model: cfg.model.trim() || 'gpt-6.1-sol',
        stream: false,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
    });
    const raw = await res.text();
    let json: ChatResponse = {};
    try {
      json = JSON.parse(raw) as ChatResponse;
    } catch {
      /* không phải JSON */
    }
    if (!res.ok) {
      const detail =
        typeof json.error === 'string' ? json.error : json.error?.message ?? raw.slice(0, 200);
      throw new Error(`scode.pw HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
    }
    const text = json.choices?.[0]?.message?.content?.trim() ?? '';
    if (!text) throw new Error('scode.pw trả về rỗng.');
    if (json.choices?.[0]?.finish_reason === 'length') {
      throw new Error('scode.pw trả bản dịch bị cắt cụt (vượt giới hạn độ dài).');
    }
    return text;
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') {
      throw new Error('scode.pw quá thời gian chờ.');
    }
    throw e;
  } finally {
    clearTimeout(t);
  }
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

async function isAdmin(req: Request, sb: Supa): Promise<boolean> {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!token || token === SERVICE_KEY) return false;
  try {
    const { data, error } = await sb.auth.getUser(token);
    const uid = data?.user?.id;
    if (error || !uid) return false;
    const { data: prof } = await sb.from('profiles').select('role').eq('id', uid).single();
    return (prof as { role?: string } | null)?.role === 'admin';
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
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ ok: false, error: 'Chỉ hỗ trợ POST.' }, 405);
  if (!SUPABASE_URL || !SERVICE_KEY) {
    return json({ ok: false, error: 'Thiếu SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY.' }, 500);
  }
  const sb = createClient(SUPABASE_URL, SERVICE_KEY);
  if (!(await isAdmin(req, sb))) {
    return json({ ok: false, error: 'Chỉ quản trị viên mới dùng được API dịch scode.pw.' }, 403);
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: 'Body phải là JSON.' }, 400);
  }

  try {
    const cfg = await getConfig(sb);
    const action = typeof body.action === 'string' ? body.action : 'translate';
    if (action === 'test') {
      const reply = await chat(cfg, 'Trả lời đúng một từ.', 'Dịch sang tiếng Việt: 你好');
      return json({ ok: true, model: cfg.model, reply: reply.slice(0, 80) });
    }
    if (action === 'translate') {
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (!text) return json({ ok: false, error: 'Thiếu nội dung cần dịch.' }, 400);
      if (text.length > MAX_TEXT_CHARS) {
        return json({ ok: false, error: `Đoạn quá dài (tối đa ${MAX_TEXT_CHARS} ký tự mỗi lần).` }, 400);
      }
      const prompt =
        typeof body.prompt === 'string' && body.prompt.trim() ? body.prompt.trim() : TRANSLATE_PROMPT;
      const out = await chat(cfg, prompt, text);
      return json({ ok: true, text: out, model: cfg.model });
    }
    return json({ ok: false, error: `Action không hợp lệ: ${action}` }, 400);
  } catch (e) {
    return json({ ok: false, error: e instanceof Error ? e.message : 'lỗi không xác định' }, 500);
  }
});
