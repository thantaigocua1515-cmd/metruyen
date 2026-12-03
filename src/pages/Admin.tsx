import { useEffect, useRef, useState } from 'react';
import { getSupabase, getSupabaseUrl } from '../lib/supabase';
import { fetchOpenApiInfo, fetchNovels } from '../lib/novelApi';
import type { ApiSourceRow, NovelSummary } from '../lib/novelApi';
import { syncNovelList, syncChapters, checkUpdates } from '../lib/sync';
import { getSyncedNovels } from '../lib/library';
import type { SyncedNovelRow } from '../lib/library';
import {
  testGeminiKey,
  translateText,
  generateGeminiCover,
  getActiveKeys,
  GEMINI_MODELS,
  fetchAvailableGeminiModels,
  getPreferredGeminiModel,
  setPreferredGeminiModel,
  getGeminiModelLabel,
  getTranslationStyles,
  type GeminiModelOption,
  type TranslationStyleRow,
} from '../lib/translate';
import {
  getCloudflareConfig,
  saveCloudflareConfig,
  generateCloudflareCover,
  testCloudflareWorker,
} from '../lib/cloudflare';
import {
  SCODE_DEFAULT_BASE_URL,
  SCODE_DEFAULT_MODEL,
  getScodeConfig,
  saveScodeConfig,
  testScode,
} from '../lib/scode';
import { uploadCover } from '../components/CoverGenerator';
import ChapterManager from '../components/admin/ChapterManager';
import GlossaryManager from '../components/admin/GlossaryManager';
import type { CosmeticItem } from '../components/Treasury';
import { useAuth } from '../context/AuthContext';
import { useTemplate } from '../context/TemplateContext';
import { TEMPLATES, getTemplateDef } from '../theme/templates';
import { Link } from 'react-router-dom';

type Tab = 'overview' | 'users' | 'sources' | 'sync' | 'chapters' | 'glossary' | 'gemini' | 'import' | 'thumbnails' | 'items' | 'defaults' | 'theme' | 'system' | 'announce';

interface TabDef {
  id: Tab;
  label: string;
  desc: string;
  group: string;
  icon: string[];
}

const TABS: TabDef[] = [
  { id: 'overview', label: 'Tổng quan', desc: 'Số liệu toàn hệ thống trong một cái nhìn.', group: 'Chính', icon: ['M5 20v-6', 'M12 20V6', 'M19 20v-9'] },
  { id: 'users', label: 'Người dùng', desc: 'Quản lý tài khoản, tu vi và linh thạch của người đọc.', group: 'Chính', icon: ['M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z', 'M3 20c.8-3.4 3.2-5 6-5s5.2 1.6 6 5', 'M16 4.6a3.5 3.5 0 0 1 0 6.3', 'M17.6 15.4c1.8.7 3 2.1 3.5 4.6'] },
  { id: 'sources', label: 'Nguồn API', desc: 'Các nguồn dữ liệu truyện đang kết nối.', group: 'Nội dung', icon: ['M10 14a5 5 0 0 0 7.1 0l2-2a5 5 0 0 0-7.1-7.1l-1.1 1.1', 'M14 10a5 5 0 0 0-7.1 0l-2 2a5 5 0 0 0 7.1 7.1l1.1-1.1'] },
  { id: 'sync', label: 'Đồng bộ', desc: 'Đồng bộ danh sách truyện và chương từ nguồn về máy chủ.', group: 'Nội dung', icon: ['M4 9a8 8 0 0 1 14.3-3.1L20 7.5', 'M20 4v4h-4', 'M20 15a8 8 0 0 1-14.3 3.1L4 16.5', 'M4 20v-4h4'] },
  { id: 'chapters', label: 'Chương truyện', desc: 'Chỉnh sửa, dịch và quản lý nội dung từng chương.', group: 'Nội dung', icon: ['M7 3h7l4 4v14H7V3Z', 'M14 3v4h4', 'M9.5 12h5', 'M9.5 16h5'] },
  { id: 'glossary', label: 'Từ điển dịch', desc: 'Thuật ngữ và phong cách dùng khi dịch chương.', group: 'Nội dung', icon: ['M12 6.5C10.4 4.9 8.2 4.2 5 4.2v14c3.2 0 5.4.7 7 2.3 1.6-1.6 3.8-2.3 7-2.3v-14c-3.2 0-5.4.7-7 2.3Z', 'M12 6.5v14'] },
  { id: 'import', label: 'Nhập truyện', desc: 'Thêm truyện mới bằng cách dán nội dung thủ công.', group: 'Nội dung', icon: ['M4 20h4.5L19 9.5a2.1 2.1 0 0 0-3-3L5.5 17 4 20Z', 'M13.8 7.2l3 3'] },
  { id: 'gemini', label: 'Gemini AI', desc: 'Khóa API Gemini dùng cho dịch thuật và tạo ảnh bìa.', group: 'AI & Media', icon: ['M12 4l1.7 4.3L18 10l-4.3 1.7L12 16l-1.7-4.3L6 10l4.3-1.7L12 4Z', 'M18.8 15.2l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2Z'] },
  { id: 'thumbnails', label: 'Thumbnail', desc: 'Tạo ảnh bìa bằng AI: Gemini trước, Cloudflare dự phòng.', group: 'AI & Media', icon: ['M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z', 'M9 11a1.8 1.8 0 1 0 0-3.6A1.8 1.8 0 0 0 9 11Z', 'M4 17.5l4.5-4.5 3 3L15 12.5l5 5'] },
  { id: 'items', label: 'Vật phẩm', desc: 'Khung avatar, pháp bảo và vật phẩm trong Tàng Bảo Các.', group: 'Game', icon: ['M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3Z', 'M4 7.5l8 4.5 8-4.5', 'M12 12v9'] },
  { id: 'defaults', label: 'Nhân vật mới', desc: 'Thiết lập mặc định cho tài khoản mới đăng ký.', group: 'Game', icon: ['M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z', 'M4 20c.7-3.2 3-5 6-5 1.6 0 3 .6 4.1 1.6', 'M18.5 8.5v6', 'M15.5 11.5h6'] },
  { id: 'theme', label: 'Giao diện', desc: 'Mẫu giao diện trang chủ và tùy chọn hiển thị.', group: 'Game', icon: ['M12 3.5a8.5 8.5 0 1 0 0 17c1.3 0 2-.8 2-1.9 0-.6-.3-1-.8-1.5-.6-.5-.3-1.4.5-1.5 1-.1 1.7-.9 1.7-1.9H18a3.6 3.6 0 0 0 3.5-3.6C21.4 8 17.2 3.5 12 3.5Z', 'M8 10h.01', 'M12 7.5h.01', 'M16 9.5h.01'] },
  { id: 'announce', label: 'Thiên Đạo', desc: 'Gửi thông báo realtime tới mọi người đọc đang online.', group: 'Game', icon: ['M4 10.5v3L7 14V10L4 10.5Z', 'M7 10l11-4.5v13L7 14', 'M18 9a4.5 4.5 0 0 1 0 6', 'M9.5 14.8V19a2.3 2.3 0 0 0 4.6.4'] },
  { id: 'system', label: 'Hệ thống', desc: 'Trạng thái kết nối, kiểm tra cấu hình và thông tin máy chủ.', group: 'Hệ thống', icon: ['M12 9a3.2 3.2 0 1 0 0 6.4A3.2 3.2 0 0 0 12 9Z', 'M12 3v2.6', 'M12 18.4V21', 'M3 12h2.6', 'M18.4 12H21', 'M5.6 5.6l1.8 1.8', 'M16.6 16.6l1.8 1.8', 'M18.4 5.6l-1.8 1.8', 'M7.4 16.6l-1.8 1.8'] },
];

const NAV_GROUPS: string[] = ['Chính', 'Nội dung', 'AI & Media', 'Game', 'Hệ thống'];

function TabIcon({ paths, className = 'h-[18px] w-[18px]' }: { paths: string[]; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      {paths.map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}

const card =
  'rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800';
const inputCls =
  'w-full rounded-lg bg-white px-3 py-2 text-sm text-slate-900 shadow-sm ring-1 ring-slate-300 outline-none transition placeholder:text-slate-400 focus:ring-2 focus:ring-indigo-600 dark:bg-slate-900 dark:text-slate-100 dark:ring-slate-700';
const btnPrimary =
  'inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40 dark:focus-visible:ring-offset-slate-900';
const btnGhost =
  'inline-flex items-center justify-center gap-1.5 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm ring-1 ring-inset ring-slate-300 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700 dark:hover:bg-slate-800';

/* ---------------- Tổng quan ---------------- */
function OverviewTab() {
  const [stats, setStats] = useState({ users: 0, hours: 0, shelf: 0, sources: 0, items: 0 });
  useEffect(() => {
    (async () => {
      const sb = getSupabase();
      const [{ count: users }, { count: shelf }, { count: sources }, { count: items }] =
        await Promise.all([
          sb.from('profiles').select('id', { count: 'exact', head: true }),
          sb.from('bookshelf').select('novel_id', { count: 'exact', head: true }),
          sb.from('api_sources').select('id', { count: 'exact', head: true }),
          sb.from('cosmetic_items').select('id', { count: 'exact', head: true }),
        ]);
      const { data } = await sb.from('profiles').select('reading_seconds');
      const hours =
        ((data ?? []) as { reading_seconds: number }[]).reduce(
          (s, r) => s + (r.reading_seconds || 0),
          0,
        ) / 3600;
      setStats({
        users: users ?? 0,
        hours: Math.round(hours * 10) / 10,
        shelf: shelf ?? 0,
        sources: sources ?? 0,
        items: items ?? 0,
      });
    })();
  }, []);
  const cells: [string, string][] = [
    ['👥 Người dùng', String(stats.users)],
    ['⏳ Tổng giờ đọc', `${stats.hours}h`],
    ['📚 Lượt lưu tủ', String(stats.shelf)],
    ['🔗 Nguồn API', String(stats.sources)],
    ['⚔️ Vật phẩm', String(stats.items)],
  ];

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {cells.map(([label, value]) => (
        <div key={label} className={`${card} text-center`}>
          <p className="text-2xl font-bold text-indigo-800 dark:text-indigo-300">{value}</p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{label}</p>
        </div>
      ))}
    </div>
  );
}

/* ---------------- Người dùng ---------------- */
interface UserRow {
  id: string;
  username: string;
  role: string;
  reading_seconds: number;
  spirit_stones: number;
  created_at: string;
}

function UserRowEditor({ row, onChanged }: { row: UserRow; onChanged: () => void }) {
  const [role, setRole] = useState(row.role);
  const [dHours, setDHours] = useState('');
  const [dStones, setDStones] = useState('');
  const [busy, setBusy] = useState(false);

  const apply = async () => {
    setBusy(true);
    try {
      const sb = getSupabase();
      const dh = parseFloat(dHours) || 0;
      const ds = parseInt(dStones, 10) || 0;
      const { error } = await sb
        .from('profiles')
        .update({
          role,
          reading_seconds: Math.max(0, row.reading_seconds + Math.round(dh * 3600)),
          spirit_stones: Math.max(0, row.spirit_stones + ds),
        })
        .eq('id', row.id);
      if (error) throw error;
      setDHours('');
      setDStones('');
      onChanged();
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Cập nhật thất bại.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`Xóa tài khoản "${row.username}"? (Hồ sơ bị xóa; tài khoản đăng nhập gốc cần xóa tay trong Supabase Auth)`))
      return;
    const sb = getSupabase();
    const { error } = await sb.from('profiles').delete().eq('id', row.id);
    if (error) alert(error.message);
    else onChanged();
  };

  return (
    <div className={`${card} space-y-2`}>
      <div className="flex items-center justify-between gap-2">
        <p className="truncate font-bold text-slate-900 dark:text-slate-100">{row.username}</p>
        <select
          value={role}
          onChange={(e) => setRole(e.target.value)}
          className="rounded-full border border-indigo-900/20 bg-white px-2 py-1 text-xs dark:border-indigo-100/15 dark:bg-slate-800 dark:text-slate-100"
        >
          <option value="user">user</option>
          <option value="admin">admin 👑</option>
        </select>
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        ⏳ {(row.reading_seconds / 3600).toFixed(1)} giờ · 💎 {row.spirit_stones} linh thạch
      </p>
      <div className="flex gap-2">
        <input
          value={dHours}
          onChange={(e) => setDHours(e.target.value)}
          placeholder="± giờ đọc"
          inputMode="decimal"
          className={inputCls}
        />
        <input
          value={dStones}
          onChange={(e) => setDStones(e.target.value)}
          placeholder="± linh thạch"
          inputMode="numeric"
          className={inputCls}
        />
      </div>
      <div className="flex gap-2">
        <button onClick={() => void apply()} disabled={busy} className={btnPrimary}>
          {busy ? '...' : 'Áp dụng'}
        </button>
        <button
          onClick={() => void remove()}
          className="rounded-full bg-red-100 px-4 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-200 dark:bg-red-950/50 dark:text-red-300"
        >
          Xóa
        </button>
      </div>
    </div>
  );
}

function UsersTab() {
  const [rows, setRows] = useState<UserRow[]>([]);
  const load = async () => {
    const sb = getSupabase();
    const { data } = await sb
      .from('profiles')
      .select('id,username,role,reading_seconds,spirit_stones,created_at')
      .order('created_at', { ascending: true });
    setRows((data ?? []) as UserRow[]);
  };
  useEffect(() => {
    void load();
  }, []);
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {rows.map((r) => (
        <UserRowEditor key={r.id} row={r} onChanged={() => void load()} />
      ))}
      {rows.length === 0 && <p className="italic text-slate-500">Chưa có người dùng nào.</p>}
    </div>
  );
}

/* ---------------- Nguồn API ---------------- */
const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || `src-${Date.now()}`;

function SourcesTab() {
  const [sources, setSources] = useState<ApiSourceRow[]>([]);
  const [name, setName] = useState('');
  const [openapiUrl, setOpenapiUrl] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, string>>({});

  const load = async () => {
    const sb = getSupabase();
    const { data } = await sb.from('api_sources').select('*').order('created_at');
    setSources((data ?? []) as ApiSourceRow[]);
  };
  useEffect(() => {
    void load();
  }, []);

  const save = async () => {
    if (!name.trim() || !openapiUrl.trim()) {
      alert('Nhập tên và link openapi.json.');
      return;
    }
    const sb = getSupabase();
    if (editingId) {
      await sb.from('api_sources').update({ name: name.trim(), openapi_url: openapiUrl.trim() }).eq('id', editingId);
    } else {
      const { error } = await sb.from('api_sources').insert({
        id: slugify(name),
        name: name.trim(),
        openapi_url: openapiUrl.trim(),
        is_active: true,
      });
      if (error) {
        alert(error.message);
        return;
      }
    }
    setName('');
    setOpenapiUrl('');
    setEditingId(null);
    void load();
  };

  const check = async (s: ApiSourceRow) => {
    setChecking(s.id);
    try {
      const info = await fetchOpenApiInfo(s.openapi_url);
      const sb = getSupabase();
      await sb.from('api_sources').update({ base_url: info.baseUrl }).eq('id', s.id);
      setResults((r) => ({ ...r, [s.id]: `✅ OK — ${info.apiTitle} @ ${info.baseUrl}` }));
      void load();
    } catch (e) {
      setResults((r) => ({ ...r, [s.id]: `❌ ${e instanceof Error ? e.message : 'Lỗi'}` }));
    } finally {
      setChecking(null);
    }
  };

  const toggle = async (s: ApiSourceRow) => {
    const sb = getSupabase();
    await sb.from('api_sources').update({ is_active: !s.is_active }).eq('id', s.id);
    void load();
  };

  const remove = async (s: ApiSourceRow) => {
    if (!window.confirm(`Xóa nguồn "${s.name}"?`)) return;
    const sb = getSupabase();
    await sb.from('api_sources').delete().eq('id', s.id);
    void load();
  };

  return (
    <div className="space-y-3">
      <div className={`${card} space-y-2`}>
        <p className="font-bold text-slate-900 dark:text-slate-100">
          {editingId ? 'Sửa nguồn API' : 'Thêm nguồn API mới'}
        </p>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Tên nguồn (vd: TruyenOK 2)" className={inputCls} />
        <input
          value={openapiUrl}
          onChange={(e) => setOpenapiUrl(e.target.value)}
          placeholder="https://domain/api/v1/openapi.json"
          className={inputCls}
        />
        <div className="flex gap-2">
          <button onClick={() => void save()} className={btnPrimary}>
            {editingId ? 'Lưu' : 'Thêm'}
          </button>
          {editingId && (
            <button
              onClick={() => {
                setEditingId(null);
                setName('');
                setOpenapiUrl('');
              }}
              className={btnGhost}
            >
              Hủy
            </button>
          )}
        </div>
      </div>

      {sources.map((s) => (
        <div key={s.id} className={card}>
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-bold text-slate-900 dark:text-slate-100">
              {s.is_active ? '🟢' : '⚪'} {s.name}
            </p>
            <span className="text-xs text-slate-400">({s.id})</span>
            <div className="ml-auto flex flex-wrap gap-1">
              <button onClick={() => void check(s)} disabled={checking === s.id} className={btnGhost}>
                {checking === s.id ? '...' : '🔍 Kiểm tra'}
              </button>
              <button onClick={() => void toggle(s)} className={btnGhost}>
                {s.is_active ? 'Tắt' : 'Bật'}
              </button>
              <button
                onClick={() => {
                  setEditingId(s.id);
                  setName(s.name);
                  setOpenapiUrl(s.openapi_url);
                }}
                className={btnGhost}
              >
                Sửa
              </button>
              <button
                onClick={() => void remove(s)}
                className="rounded-full bg-red-100 px-4 py-1.5 text-sm font-semibold text-red-700 dark:bg-red-950/50 dark:text-red-300"
              >
                Xóa
              </button>
            </div>
          </div>
          <p className="mt-1 break-all text-xs text-slate-500 dark:text-slate-400">{s.openapi_url}</p>
          {s.base_url && <p className="text-xs text-slate-500 dark:text-slate-400">base: {s.base_url}</p>}
          {results[s.id] && <p className="mt-1 text-xs">{results[s.id]}</p>}
        </div>
      ))}
    </div>
  );
}

/* ---------------- Thumbnail ---------------- */
function NovelThumbRow({
  novel,
  current,
  onSaved,
}: {
  novel: NovelSummary;
  current?: string;
  onSaved: () => void;
}) {
  const [url, setUrl] = useState(current ?? '');
  const [busy, setBusy] = useState(false);
  const [lastSource, setLastSource] = useState('');

  useEffect(() => {
    setUrl(current ?? '');
  }, [current]);

  const save = async (thumbUrl: string) => {
    const sb = getSupabase();
    const { error } = await sb.from('thumbnail_overrides').upsert(
      {
        source_id: novel.sourceId,
        novel_id: novel.id,
        thumbnail_url: thumbUrl,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'source_id,novel_id' },
    );
    if (error) throw error;
    onSaved();
  };

  const saveUrl = async () => {
    if (!url.trim()) {
      alert('Nhập URL thumbnail.');
      return;
    }
    setBusy(true);
    try {
      await save(url.trim());
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Lưu thất bại.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    const sb = getSupabase();
    await sb
      .from('thumbnail_overrides')
      .delete()
      .eq('source_id', novel.sourceId)
      .eq('novel_id', novel.id);
    setUrl('');
    onSaved();
  };

  const genAI = async () => {
    if (busy) return;
    const keys = await getActiveKeys();
    const cf = await getCloudflareConfig().catch(() => null);
    const canGemini = keys.length > 0;
    const canCf = !!cf?.enabled && !!cf.worker_url.trim();
    if (!canGemini && !canCf) {
      alert(
        'Chưa có nguồn AI nào. Thêm Gemini key (tab 🤖 Gemini) hoặc cấu hình Cloudflare Worker ở mục ☁️ bên dưới nhé.',
      );
      return;
    }
    setBusy(true);
    try {
      // Gemini trước → lỗi/hết quota thì tự chuyển sang Cloudflare
      let blob: Blob | null = null;
      let used = '';
      let geminiErr = '';
      if (canGemini) {
        try {
          blob = await generateGeminiCover(novel.title, novel.author, novel.description);
          used = 'Gemini';
        } catch (e) {
          geminiErr = e instanceof Error ? e.message : 'lỗi không rõ';
        }
      }
      if (!blob) {
        if (!canCf) throw new Error(geminiErr || 'Gemini thất bại.');
        blob = await generateCloudflareCover(novel.title, novel.author, novel.description);
        used = 'Cloudflare';
      }
      const publicUrl = await uploadCover(blob, novel.sourceId, novel.id);
      setUrl(publicUrl);
      await save(publicUrl);
      setLastSource(used);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Tạo thumbnail thất bại.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`${card} flex gap-3`}>
      <img
        src={current || novel.coverUrl || ''}
        alt={novel.title}
        className="h-24 w-16 shrink-0 rounded-lg object-cover bg-slate-200 dark:bg-slate-800"
      />
      <div className="min-w-0 flex-1 space-y-2">
        <p className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">{novel.title}</p>
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="URL thumbnail tùy chỉnh..."
          className={inputCls}
        />
        <div className="flex flex-wrap gap-1">
          <button onClick={() => void saveUrl()} disabled={busy} className={btnPrimary}>
            Lưu URL
          </button>
          <button onClick={() => void genAI()} disabled={busy} className={btnGhost}>
            {busy ? '...' : '✨ Tạo bằng AI'}
          </button>
          {lastSource && (
            <span className="self-center text-xs text-slate-500 dark:text-slate-400">
              Đã tạo bằng {lastSource}
            </span>
          )}
          {current && (
            <button onClick={() => void remove()} className={btnGhost}>
              Gỡ override
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------------- Cấu hình Cloudflare Workers AI (nguồn ảnh dự phòng) ---------------- */
function CloudflareConfigCard() {
  const [url, setUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    getCloudflareConfig()
      .then((c) => {
        if (c) {
          setUrl(c.worker_url);
          setSecret(c.worker_secret);
          setEnabled(c.enabled);
        }
      })
      .catch(() => {});
  }, []);

  const save = async () => {
    if (!url.trim()) {
      setMsg('Nhập Worker URL trước nhé.');
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      await saveCloudflareConfig({ worker_url: url.trim(), worker_secret: secret.trim(), enabled });
      setMsg('Đã lưu cấu hình.');
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Lưu thất bại.');
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    setMsg('Đang kiểm tra (tốn 1 lượt quota)...');
    try {
      setMsg(await testCloudflareWorker());
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Kiểm tra thất bại.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={card}>
      <p className="font-bold text-slate-900 dark:text-slate-100">
        ☁️ Cloudflare Workers AI{' '}
        <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
          (dự phòng miễn phí — tự dùng khi Gemini lỗi/hết quota)
        </span>
      </p>
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
        Hướng dẫn lấy Worker URL + Secret: xem file{' '}
        <code className="rounded bg-slate-100 px-1 dark:bg-slate-800">
          cloudflare-worker/HUONG-DAN.md
        </code>{' '}
        trong repo.
      </p>
      <div className="mt-2 space-y-2">
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="Worker URL, ví dụ https://ten-worker.ten-tai-khoan.workers.dev"
          className={inputCls}
        />
        <input
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          placeholder="Worker Secret (chuỗi WORKER_SECRET đã đặt trong worker)"
          type="password"
          className={inputCls}
        />
        <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          Bật nguồn Cloudflare
        </label>
        <div className="flex gap-2">
          <button onClick={() => void save()} disabled={busy} className={btnPrimary}>
            Lưu
          </button>
          <button onClick={() => void test()} disabled={busy} className={btnGhost}>
            {busy ? '...' : 'Kiểm tra kết nối'}
          </button>
        </div>
        {msg && <p className="text-xs text-slate-600 dark:text-slate-400">{msg}</p>}
      </div>
    </div>
  );
}

function ThumbnailsTab() {
  const [sources, setSources] = useState<ApiSourceRow[]>([]);
  const [sourceId, setSourceId] = useState('');
  const [novels, setNovels] = useState<NovelSummary[]>([]);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    getSupabase()
      .from('api_sources')
      .select('*')
      .eq('is_active', true)
      .then(({ data }) => {
        const list = (data ?? []) as ApiSourceRow[];
        setSources(list);
        if (list.length > 0) setSourceId(list[0].id);
      });
  }, []);

  const loadNovels = async (sid: string) => {
    const src = sources.find((s) => s.id === sid);
    if (!src) return;
    setLoading(true);
    try {
      const ns = await fetchNovels(src);
      const { data: ov } = await getSupabase()
        .from('thumbnail_overrides')
        .select('source_id,novel_id,thumbnail_url')
        .eq('source_id', sid);
      const map: Record<string, string> = {};
      for (const r of (ov ?? []) as { novel_id: string; thumbnail_url: string }[]) {
        map[r.novel_id] = r.thumbnail_url;
      }
      setNovels(ns);
      setOverrides(map);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Tải truyện thất bại.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (sourceId) void loadNovels(sourceId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceId, sources.length]);

  const refreshOverrides = async () => {
    const { data: ov } = await getSupabase()
      .from('thumbnail_overrides')
      .select('source_id,novel_id,thumbnail_url')
      .eq('source_id', sourceId);
    const map: Record<string, string> = {};
    for (const r of (ov ?? []) as { novel_id: string; thumbnail_url: string }[]) {
      map[r.novel_id] = r.thumbnail_url;
    }
    setOverrides(map);
  };

  return (
    <div className="space-y-3">
      <CloudflareConfigCard />
      <div className={card}>
        <label className="text-sm font-medium">Nguồn truyện</label>
        <select value={sourceId} onChange={(e) => setSourceId(e.target.value)} className={`${inputCls} mt-1`}>
          {sources.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>
      {loading && <p className="text-sm text-slate-500">Đang tải danh sách truyện...</p>}
      <div className="grid gap-3 lg:grid-cols-2">
        {novels.map((n) => (
          <NovelThumbRow
            key={n.id}
            novel={n}
            current={overrides[n.id]}
            onSaved={() => void refreshOverrides()}
          />
        ))}
      </div>
    </div>
  );
}

/* ---------------- Vật phẩm ---------------- */
function ItemsTab() {
  const [items, setItems] = useState<CosmeticItem[]>([]);
  const [type, setType] = useState<'frame' | 'treasure'>('frame');
  const [name, setName] = useState('');
  const [price, setPrice] = useState('50');
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [scale, setScale] = useState(1.3);
  const [ox, setOx] = useState(0);
  const [oy, setOy] = useState(0);
  const [uploading, setUploading] = useState(false);

  const load = async () => {
    const { data } = await getSupabase()
      .from('cosmetic_items')
      .select('*')
      .order('created_at', { ascending: false });
    setItems((data ?? []) as CosmeticItem[]);
  };
  useEffect(() => {
    void load();
  }, []);

  const onFile = (f: File | null) => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(f);
    setPreviewUrl(f ? URL.createObjectURL(f) : null);
  };

  const resetAdjust = () => {
    setScale(1.3);
    setOx(0);
    setOy(0);
  };

  const upload = async () => {
    if (!name.trim()) {
      alert('Nhập tên vật phẩm đã nhé.');
      return;
    }
    if (!file) {
      alert('Bạn chưa chọn ảnh — bấm nút "📁 Chọn ảnh" trước nhé.');
      return;
    }
    setUploading(true);
    try {
      const sb = getSupabase();
      const path = `items/${Date.now()}-${file.name.replace(/\s+/g, '_')}`;
      const { error: upErr } = await sb.storage
        .from('frames')
        .upload(path, file, { contentType: file.type, upsert: true });
      if (upErr) throw upErr;
      const { data } = sb.storage.from('frames').getPublicUrl(path);
      const { error: insErr } = await sb.from('cosmetic_items').insert({
        type,
        name: name.trim(),
        image_url: data.publicUrl,
        price: Math.max(0, parseInt(price, 10) || 0),
        scale,
        offset_x: ox,
        offset_y: oy,
      });
      if (insErr) throw insErr;
      setName('');
      setPrice('50');
      onFile(null);
      resetAdjust();
      void load();
      alert('Đã thêm vật phẩm!');
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Upload thất bại.';
      if (/bucket not found/i.test(msg)) {
        alert(
          'Bucket "frames" chưa có trong Supabase.\nBạn mở Supabase → SQL Editor, chạy lại đoạn "Storage buckets" trong file supabase/schema.sql rồi thử lại nhé.',
        );
      } else {
        alert(msg);
      }
    } finally {
      setUploading(false);
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm('Xóa vật phẩm này?')) return;
    await getSupabase().from('cosmetic_items').delete().eq('id', id);
    void load();
  };

  return (
    <div className="space-y-3">
      <div className={`${card} grid gap-4 md:grid-cols-2`}>
        <div className="space-y-2">
          <p className="font-bold text-slate-900 dark:text-slate-100">Tải vật phẩm mới</p>
          <select value={type} onChange={(e) => setType(e.target.value as 'frame' | 'treasure')} className={inputCls}>
            <option value="frame">🖼️ Khung avatar</option>
            <option value="treasure">⚔️ Pháp bảo</option>
          </select>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Tên vật phẩm" className={inputCls} />
          <input
            value={price}
            onChange={(e) => setPrice(e.target.value.replace(/\D/g, ''))}
            placeholder="Giá linh thạch"
            inputMode="numeric"
            className={inputCls}
          />
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-dashed border-indigo-700/40 px-4 py-1.5 text-sm font-semibold text-indigo-800 hover:bg-indigo-50 dark:border-indigo-400/40 dark:text-indigo-300 dark:hover:bg-slate-800">
            📁 {file ? 'Đổi ảnh khác' : 'Chọn ảnh'}
            <input
              type="file"
              accept="image/*"
              onChange={(e) => onFile(e.target.files?.[0] ?? null)}
              className="hidden"
            />
          </label>
          {file && (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Đã chọn: <span className="font-semibold">{file.name}</span> (
              {Math.round(file.size / 1024)} KB)
            </p>
          )}
          <button onClick={() => void upload()} disabled={uploading} className={btnPrimary}>
            {uploading ? 'Đang tải lên...' : '⬆ Tải lên'}
          </button>
        </div>

        <div className="space-y-2">
          <p className="font-bold text-slate-900 dark:text-slate-100">Xem trước trực tiếp</p>
          <div className="relative mx-auto" style={{ width: 170, height: 170 }}>
            <div className="flex h-full w-full items-center justify-center rounded-full bg-gradient-to-br from-indigo-400 to-orange-600 font-display text-5xl text-white">
              M
            </div>
            {previewUrl && (
              <img
                src={previewUrl}
                alt="preview"
                className="pointer-events-none absolute left-1/2 top-1/2 max-w-none"
                style={{
                  width: 170 * scale,
                  height: 170 * scale,
                  transform: `translate(calc(-50% + ${ox}px), calc(-50% + ${oy}px))`,
                }}
              />
            )}
          </div>
          <label className="block text-xs text-slate-500">
            Kích thước: {scale.toFixed(2)}x
            <input type="range" min={0.5} max={2.5} step={0.05} value={scale} onChange={(e) => setScale(parseFloat(e.target.value))} className="w-full" />
          </label>
          <label className="block text-xs text-slate-500">
            Ngang: {ox}px
            <input type="range" min={-100} max={100} step={1} value={ox} onChange={(e) => setOx(parseInt(e.target.value, 10))} className="w-full" />
          </label>
          <label className="block text-xs text-slate-500">
            Dọc: {oy}px
            <input type="range" min={-100} max={100} step={1} value={oy} onChange={(e) => setOy(parseInt(e.target.value, 10))} className="w-full" />
          </label>
          <button onClick={resetAdjust} className={btnGhost}>
            ↺ Đặt lại
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {items.map((it) => (
          <div key={it.id} className={card}>
            <div className="flex aspect-square items-center justify-center rounded-lg bg-slate-100 p-2 dark:bg-slate-800">
              <img src={it.image_url} alt={it.name} className="max-h-full max-w-full object-contain" loading="lazy" />
            </div>
            <p className="mt-2 truncate text-sm font-bold">{it.name}</p>
            <p className="text-xs text-slate-500">
              {it.type === 'frame' ? 'Khung' : 'Pháp bảo'} · 💎 {it.price}
            </p>
            <button
              onClick={() => void remove(it.id)}
              className="mt-1 text-xs text-red-600 hover:underline dark:text-red-400"
            >
              Xóa
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------------- Thông báo thiên đạo ---------------- */
function AnnounceTab() {
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [history, setHistory] = useState<{ id: string; message: string; created_at: string }[]>([]);

  const loadHistory = async () => {
    try {
      const sb = getSupabase();
      const { data } = await sb
        .from('announcements')
        .select('id, message, created_at')
        .order('created_at', { ascending: false })
        .limit(20);
      setHistory((data ?? []) as { id: string; message: string; created_at: string }[]);
    } catch {
      /* bỏ qua */
    }
  };

  useEffect(() => {
    void loadHistory();
  }, []);

  const send = async () => {
    const msg = message.trim();
    if (!msg) {
      alert('Nhập nội dung thông báo đã bro.');
      return;
    }
    if (msg.length > 500) {
      alert('Thông báo tối đa 500 ký tự.');
      return;
    }
    setSending(true);
    try {
      const sb = getSupabase();
      const { error } = await sb.from('announcements').insert({ message: msg });
      if (error) throw error;
      setMessage('');
      await loadHistory();
      alert('📜 Đã ban "Thông báo thiên đạo" tới toàn thể tu sĩ đang online!');
    } catch (e) {
      alert(`Gửi thất bại: ${e instanceof Error ? e.message : 'lỗi không rõ'}`);
    } finally {
      setSending(false);
    }
  };

  const remove = async (id: string) => {
    if (!confirm('Xóa thông báo này?')) return;
    try {
      const sb = getSupabase();
      const { error } = await sb.from('announcements').delete().eq('id', id);
      if (error) throw error;
      await loadHistory();
    } catch (e) {
      alert(`Xóa thất bại: ${e instanceof Error ? e.message : 'lỗi không rõ'}`);
    }
  };

  return (
    <div className="space-y-4">
      <div className={card}>
        <h3 className="mb-1 font-bold text-slate-900 dark:text-slate-100">
          📢 Ban "Thông báo thiên đạo"
        </h3>
        <p className="mb-3 text-sm text-slate-500 dark:text-slate-400">
          Mọi tu sĩ đang online sẽ thấy popup ngay lập tức. Dùng để troll bạn bè cũng được 😏
        </p>
        <textarea
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          rows={3}
          maxLength={500}
          placeholder='VD: alo — tối nay 8h công thành chiến, ai vắng phạt quét Tàng Kinh Các!'
          className={inputCls}
        />
        <div className="mt-2 flex items-center justify-between">
          <span className="text-xs text-slate-400">{message.length}/500</span>
          <button onClick={send} disabled={sending || !message.trim()} className={btnPrimary}>
            {sending ? 'Đang ban...' : '📜 Ban thông báo'}
          </button>
        </div>
      </div>

      <div className={card}>
        <h3 className="mb-2 font-bold text-slate-900 dark:text-slate-100">
          🕐 Lịch sử đã ban
        </h3>
        {history.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">Chưa có thông báo nào.</p>
        ) : (
          <ul className="space-y-2">
            {history.map((h) => (
              <li
                key={h.id}
                className="flex items-start justify-between gap-2 rounded-xl bg-slate-50 p-3 dark:bg-slate-800"
              >
                <div className="min-w-0">
                  <p className="whitespace-pre-wrap text-sm text-slate-800 dark:text-slate-200">
                    {h.message}
                  </p>
                  <p className="mt-1 text-xs text-slate-400">
                    {new Date(h.created_at).toLocaleString('vi-VN')}
                  </p>
                </div>
                <button
                  onClick={() => remove(h.id)}
                  className="shrink-0 rounded-full px-2 py-1 text-xs text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-slate-700"
                >
                  🗑️
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/* ---------------- Nhân vật mới ---------------- */
function DefaultsTab() {
  const [stones, setStones] = useState('100');
  const [hours, setHours] = useState('0');
  const [frameId, setFrameId] = useState('');
  const [treasureId, setTreasureId] = useState('');
  const [items, setItems] = useState<CosmeticItem[]>([]);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    (async () => {
      const sb = getSupabase();
      const { data: d } = await sb.from('character_defaults').select('*').eq('id', 1).maybeSingle();
      if (d) {
        const row = d as { spirit_stones: number; reading_hours: number; frame_id: string | null; treasure_id: string | null };
        setStones(String(row.spirit_stones));
        setHours(String(row.reading_hours));
        setFrameId(row.frame_id ?? '');
        setTreasureId(row.treasure_id ?? '');
      }
      const { data: it } = await sb.from('cosmetic_items').select('*').order('name');
      setItems((it ?? []) as CosmeticItem[]);
    })();
  }, []);

  const save = async () => {
    const sb = getSupabase();
    const { error } = await sb.from('character_defaults').upsert({
      id: 1,
      spirit_stones: Math.max(0, parseInt(stones, 10) || 0),
      reading_hours: Math.max(0, parseFloat(hours) || 0),
      frame_id: frameId || null,
      treasure_id: treasureId || null,
    });
    if (error) alert(error.message);
    else {
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    }
  };

  const frames = items.filter((i) => i.type === 'frame');
  const treasures = items.filter((i) => i.type === 'treasure');

  return (
    <div className={`${card} max-w-xl space-y-3`}>
      <p className="font-bold text-slate-900 dark:text-slate-100">
        🌱 Thông số mặc định khi có người tạo nhân vật mới
      </p>
      <label className="block text-sm">
        💎 Linh thạch khởi đầu
        <input value={stones} onChange={(e) => setStones(e.target.value.replace(/\D/g, ''))} inputMode="numeric" className={`${inputCls} mt-1`} />
      </label>
      <label className="block text-sm">
        ⏳ Giờ tu luyện khởi đầu (quy ra tu vi ban đầu)
        <input value={hours} onChange={(e) => setHours(e.target.value.replace(/[^0-9.]/g, ''))} inputMode="decimal" className={`${inputCls} mt-1`} />
      </label>
      <label className="block text-sm">
        🖼️ Khung avatar tặng sẵn
        <select value={frameId} onChange={(e) => setFrameId(e.target.value)} className={`${inputCls} mt-1`}>
          <option value="">— Không tặng —</option>
          {frames.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm">
        ⚔️ Pháp bảo tặng sẵn
        <select value={treasureId} onChange={(e) => setTreasureId(e.target.value)} className={`${inputCls} mt-1`}>
          <option value="">— Không tặng —</option>
          {treasures.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      <button onClick={() => void save()} className={btnPrimary}>
        💾 Lưu cấu hình
      </button>
      {saved && <p className="text-sm text-green-600">✅ Đã lưu!</p>}
    </div>
  );
}

/* ---------------- Hệ thống ---------------- */
function SystemTab() {
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const test = async () => {
    setBusy(true);
    setStatus('Đang kiểm tra...');
    const t0 = performance.now();
    try {
      const sb = getSupabase();
      const { error, count } = await sb.from('api_sources').select('id', { count: 'exact', head: true });
      if (error) throw error;
      setStatus(`✅ Kết nối Supabase thành công (${Math.round(performance.now() - t0)}ms) · ${count ?? 0} nguồn API`);
    } catch (e) {
      setStatus(`❌ Kết nối thất bại: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`${card} max-w-xl space-y-3`}>
      <p className="font-bold text-slate-900 dark:text-slate-100">Trạng thái hệ thống</p>
      <p className="break-all text-sm text-slate-600 dark:text-slate-300">
        Supabase URL: <code className="rounded bg-slate-100 px-1 dark:bg-slate-800">{getSupabaseUrl()}</code>
      </p>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        Anon key được nạp từ biến môi trường <code>VITE_SUPABASE_ANON_KEY</code> (public-by-design,
        không hiển thị ở đây).
      </p>
      <button onClick={() => void test()} disabled={busy} className={btnPrimary}>
        {busy ? 'Đang kiểm tra...' : '🔍 Kiểm tra kết nối Supabase'}
      </button>
      {status && <p className="text-sm">{status}</p>}
    </div>
  );
}

/* ---------------- Giao diện (chọn template) ---------------- */
function ThemeTab() {
  const { template, setTemplate } = useTemplate();
  const [applying, setApplying] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const apply = async (id: string) => {
    if (id === template) return;
    setApplying(id);
    setNote(null);
    try {
      await setTemplate(id);
      const def = getTemplateDef(id);
      setNote(`✅ Đã áp dụng template "${def.name}" cho toàn site.`);
    } catch (e) {
      setNote(`❌ ${e instanceof Error ? e.message : 'Áp dụng thất bại.'}`);
    } finally {
      setApplying(null);
    }
  };

  return (
    <div className="space-y-3">
      <div className={card}>
        <p className="font-bold text-slate-900 dark:text-slate-100">Template giao diện</p>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Đổi là áp dụng ngay cho toàn bộ website (lưu ở bảng{' '}
          <code>site_settings</code>, realtime tới mọi máy đang mở).
        </p>
      </div>
      {note && <p className="text-sm">{note}</p>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {TEMPLATES.map((t) => {
          const active = template === t.id;
          const busy = applying === t.id;
          return (
            <div
              key={t.id}
              className={`${card} flex flex-col ${active ? 'ring-2 ring-indigo-600' : ''}`}
            >
              {/* mock preview kiến trúc riêng của từng template */}
              <div
                className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800"
                style={{ background: t.swatches[2] }}
              >
                <div
                  className="flex items-center justify-between border-b px-2.5 py-1.5"
                  style={{ borderColor: `${t.swatches[0]}22` }}
                >
                  <span className="text-[11px] font-bold" style={{ color: t.swatches[0] }}>
                    {t.name}
                  </span>
                  <span
                    className="rounded px-1.5 py-0.5 text-[9px] font-bold uppercase"
                    style={{ background: `${t.swatches[0]}20`, color: t.swatches[0] }}
                  >
                    {t.id}
                  </span>
                </div>

                {/* Wireframe đặc trưng từng kiến trúc */}
                {t.id === 'thu-cac' && (
                  <div className="grid grid-cols-3 gap-1.5 p-2.5">
                    <div
                      className="col-span-2 h-14 rounded-md"
                      style={{ background: `${t.swatches[0]}25`, borderLeft: `3px solid ${t.swatches[0]}` }}
                    />
                    <div className="flex flex-col gap-1">
                      <div className="h-6 rounded" style={{ background: `${t.swatches[1]}35` }} />
                      <div className="h-7 rounded" style={{ background: `${t.swatches[0]}18` }} />
                    </div>
                  </div>
                )}
                {t.id === 'truyenc' && (
                  <div className="grid grid-cols-3 gap-1.5 p-2.5">
                    <div
                      className="col-span-2 h-14 rounded-xl"
                      style={{ background: `linear-gradient(135deg, ${t.swatches[0]}, ${t.swatches[1]})` }}
                    />
                    <div className="space-y-1">
                      {[0, 1, 2].map((i) => (
                        <div key={i} className="h-4 rounded" style={{ background: `${t.swatches[0]}22` }} />
                      ))}
                    </div>
                  </div>
                )}
                {t.id === 'da-huyen-ao' && (
                  <div className="space-y-1.5 p-2.5">
                    <div
                      className="h-5 rounded border"
                      style={{ borderColor: `${t.swatches[1]}66`, background: `${t.swatches[0]}33` }}
                    />
                    <div className="grid grid-cols-3 gap-1.5">
                      {[0, 1, 2].map((i) => (
                        <div
                          key={i}
                          className="h-8 rounded border"
                          style={{ borderColor: `${t.swatches[0]}55`, background: `${t.swatches[0]}22` }}
                        />
                      ))}
                    </div>
                  </div>
                )}
                {t.id === 'co-phong' && (
                  <div className="p-2.5">
                    <div
                      className="flex h-14 items-center justify-between border-2 px-2"
                      style={{ borderColor: `${t.swatches[0]}55` }}
                    >
                      <div className="h-9 w-7 border" style={{ borderColor: t.swatches[0] }} />
                      <div className="flex-1 px-2">
                        <div className="h-2.5 w-3/4" style={{ background: t.swatches[0] }} />
                        <div className="mt-1.5 h-2 w-1/2" style={{ background: `${t.swatches[1]}88` }} />
                      </div>
                      <span
                        className="border px-1 py-0.5 text-[8px] font-bold"
                        style={{ borderColor: t.swatches[0], color: t.swatches[0] }}
                      >
                        ẤN
                      </span>
                    </div>
                  </div>
                )}
                {t.id === 'toi-gian' && (
                  <div className="grid grid-cols-3 border-t p-2.5 gap-0" style={{ borderColor: t.swatches[0] }}>
                    {[0, 1, 2].map((i) => (
                      <div
                        key={i}
                        className="h-14 border p-1"
                        style={{ borderColor: t.swatches[0] }}
                      >
                        <div className="h-2 w-4" style={{ background: t.swatches[1] }} />
                        <div className="mt-2 h-6 w-full" style={{ background: `${t.swatches[0]}15` }} />
                      </div>
                    ))}
                  </div>
                )}
                {t.id === 'tinh-ha' && (
                  <div className="space-y-1.5 p-2.5">
                    <div
                      className="h-8 rounded-md"
                      style={{ background: `linear-gradient(90deg, ${t.swatches[2]}, ${t.swatches[0]}88)` }}
                    />
                    <div className="flex gap-1">
                      {[0, 1, 2, 3].map((i) => (
                        <div key={i} className="h-5 flex-1 rounded" style={{ background: `${t.swatches[0]}35` }} />
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="mt-3 flex items-center gap-2">
                {t.swatches.map((c, i) => (
                  <span
                    key={i}
                    className="h-4 w-4 rounded-full border border-black/15"
                    style={{ background: c }}
                  />
                ))}
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  {t.architecture}
                </span>
                {active && (
                  <span className="ml-auto rounded-full bg-indigo-600 px-2.5 py-0.5 text-[11px] font-bold text-white">
                    Đang dùng
                  </span>
                )}
              </div>
              <p className="mt-2 font-bold text-slate-900 dark:text-slate-100">{t.name}</p>
              <p className="mt-0.5 flex-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {t.desc}
              </p>
              <button
                onClick={() => void apply(t.id)}
                disabled={busy || active}
                className={`${btnPrimary} mt-3 w-full`}
              >
                {busy ? 'Đang áp dụng...' : active ? '✓ Đang dùng' : 'Áp dụng giao diện này'}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------------- Đồng bộ truyện từ API về database ---------------- */
interface SyncJobRow {
  id: string;
  kind: string;
  source_id: string | null;
  novel_key: string | null;
  status: string;
  total: number;
  done: number;
  skipped: number;
  error: string | null;
  heartbeat_at: string | null;
  created_at: string;
  updated_at: string;
}

const JOB_KIND_LABEL: Record<string, string> = {
  'sync-novel': 'Đồng bộ chương',
  'sync-all': 'Đồng bộ tất cả',
  'check-updates': 'Kiểm tra cập nhật',
};

function SyncTab() {
  const [sources, setSources] = useState<ApiSourceRow[]>([]);
  const [sourceId, setSourceId] = useState('');
  const [novels, setNovels] = useState<SyncedNovelRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [busyNovel, setBusyNovel] = useState<string | null>(null);
  const [progress, setProgress] = useState<Record<string, string>>({});
  const [summary, setSummary] = useState<string | null>(null);
  const stopRef = useRef(false);

  /* ---------- Đồng bộ nền (Edge Function sync-worker) ---------- */
  const [jobs, setJobs] = useState<SyncJobRow[]>([]);
  const [bgBusy, setBgBusy] = useState(false);

  const loadJobs = async () => {
    try {
      const sb = getSupabase();
      const { data } = await sb
        .from('sync_jobs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(20);
      setJobs((data ?? []) as SyncJobRow[]);
    } catch {
      setJobs([]);
    }
  };

  const loadSources = async () => {
    const sb = getSupabase();
    const { data } = await sb.from('api_sources').select('*').order('created_at');
    const list = (data ?? []) as ApiSourceRow[];
    setSources(list);
    setSourceId((cur) => cur || list[0]?.id || '');
  };
  const loadNovels = async (sid: string) => {
    try {
      setNovels(await getSyncedNovels(sid));
    } catch {
      setNovels([]);
    }
  };
  useEffect(() => {
    void loadSources();
  }, []);
  useEffect(() => {
    if (sourceId) void loadNovels(sourceId);
  }, [sourceId]);
  useEffect(() => {
    void loadJobs();
    const sb = getSupabase();
    const ch = sb
      .channel('sync-jobs-admin')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sync_jobs' }, (payload) => {
        void loadJobs();
        const row = payload.new as SyncJobRow | undefined;
        if ((row?.status === 'done' || row?.status === 'error') && row?.source_id) {
          void loadNovels(row.source_id);
        }
      })
      .subscribe();
    return () => {
      void sb.removeChannel(ch);
    };
  }, []);

  const src = sources.find((s) => s.id === sourceId) ?? null;
  const fmtDate = (s: string | null) =>
    s ? new Date(s).toLocaleString('vi-VN', { hour12: false }) : '—';

  const doSyncList = async () => {
    if (!src || busy) return;
    setBusy(true);
    setSummary(null);
    try {
      const r = await syncNovelList(src);
      setSummary(
        `⬇ Đồng bộ danh sách xong: ${r.added} truyện mới, ${r.updated} truyện cập nhật (tổng ${r.total} từ API)` +
          (r.failed.length ? ` · ⚠️ ${r.failed.length} lỗi` : ''),
      );
      await loadNovels(src.id);
    } catch (e) {
      setSummary(`❌ ${e instanceof Error ? e.message : 'Lỗi không xác định.'}`);
    } finally {
      setBusy(false);
    }
  };

  const doCheck = async () => {
    if (!src || busy) return;
    setBusy(true);
    setSummary(null);
    try {
      const r = await checkUpdates(src);
      const parts: string[] = [];
      parts.push(
        r.newNovels.length > 0 ? `truyện mới: ${r.newNovels.join(', ')}` : 'không có truyện mới',
      );
      parts.push(
        r.updated.length > 0
          ? `cập nhật: ${r.updated.map((u) => `${u.title} (+${u.newChapters} chương)`).join('; ')}`
          : 'không có chương mới',
      );
      setSummary(
        `🔍 Kiểm tra cập nhật xong — ${parts.join(' · ')}` +
          (r.failed.length ? ` · ⚠️ ${r.failed.length} lỗi` : ''),
      );
      await loadNovels(src.id);
    } catch (e) {
      setSummary(`❌ ${e instanceof Error ? e.message : 'Lỗi không xác định.'}`);
    } finally {
      setBusy(false);
    }
  };

  const doSyncChapters = async (row: SyncedNovelRow) => {
    if (!src || busyNovel) return;
    setBusyNovel(row.id);
    stopRef.current = false;
    setProgress((p) => ({ ...p, [row.id]: 'bắt đầu...' }));
    try {
      const r = await syncChapters(
        src,
        row.id,
        (done, total, current) =>
          setProgress((p) => ({ ...p, [row.id]: `${done}/${total} · chương ${current}` })),
        () => stopRef.current,
      );
      setSummary(
        `📥 "${row.title}": +${r.synced} chương mới` +
          (r.skipped.length ? ` · bỏ qua ${r.skipped.length} chương lỗi` : '') +
          (r.stopped ? ' · đã dừng' : '') +
          (r.note ? ` · ${r.note}` : ''),
      );
      await loadNovels(src.id);
    } catch (e) {
      setSummary(`❌ "${row.title}": ${e instanceof Error ? e.message : 'Lỗi.'}`);
    } finally {
      setBusyNovel(null);
      setProgress((p) => {
        const n = { ...p };
        delete n[row.id];
        return n;
      });
    }
  };

  /* ----- Chạy nền qua Edge Function sync-worker (tắt tab vẫn chạy) ----- */
  const runInBackground = async (
    kind: 'sync-all' | 'check-updates' | 'sync-novel',
    novelKey?: string,
  ) => {
    if (!src || bgBusy) return;
    setBgBusy(true);
    try {
      const sb = getSupabase();
      const { data, error } = await sb
        .from('sync_jobs')
        .insert({ kind, source_id: src.id, novel_key: novelKey ?? null, status: 'pending' })
        .select('id')
        .single();
      if (error || !data) throw new Error(`Tạo job thất bại: ${error?.message ?? '?'}`);
      const jobId = (data as { id: string }).id;
      const { error: fnErr } = await sb.functions.invoke('sync-worker', {
        body: { job_id: jobId },
      });
      if (fnErr) throw fnErr;
      setSummary('▶ Đã bắt đầu chạy nền — tắt tab thoải mái, tiến trình cập nhật tự động bên dưới.');
      await loadJobs();
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Lỗi không xác định.';
      setSummary(
        `❌ Chạy nền thất bại: ${msg} — có thể Edge Function 'sync-worker' chưa được deploy. Xem README mục "Đồng bộ nền".`,
      );
    } finally {
      setBgBusy(false);
    }
  };

  const resumeJob = async (job: SyncJobRow) => {
    try {
      const sb = getSupabase();
      const { error } = await sb.functions.invoke('sync-worker', { body: { job_id: job.id } });
      if (error) throw error;
      setSummary('▶ Đã gửi lệnh tiếp tục job.');
    } catch (e) {
      setSummary(
        `❌ Không tiếp tục được: ${e instanceof Error ? e.message : 'lỗi'} — kiểm tra Edge Function 'sync-worker' đã deploy chưa (README mục "Đồng bộ nền").`,
      );
    }
  };

  const cancelJob = async (job: SyncJobRow) => {
    try {
      const sb = getSupabase();
      const { error } = await sb.from('sync_jobs').update({ status: 'cancelled' }).eq('id', job.id);
      if (error) throw error;
      await loadJobs();
    } catch {
      /* bỏ qua */
    }
  };

  const jobStalled = (j: SyncJobRow) => {
    if (j.status !== 'running') return false;
    const hb = j.heartbeat_at ?? j.updated_at;
    return Date.now() - new Date(hb).getTime() > 10 * 60 * 1000;
  };

  const timeAgo = (iso: string | null) => {
    if (!iso) return '—';
    const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 60) return `${s} giây trước`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m} phút trước`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h} giờ trước`;
    return `${Math.floor(h / 24)} ngày trước`;
  };

  const jobTitle = (j: SyncJobRow) => {
    const kindLabel = JOB_KIND_LABEL[j.kind] ?? j.kind;
    const novel = j.novel_key ? novels.find((n) => n.id === j.novel_key) : null;
    return novel ? `${kindLabel}: ${novel.title}` : kindLabel;
  };

  const statusBadge = (s: string) => {
    const cls: Record<string, string> = {
      pending: 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200',
      running: 'animate-pulse bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200',
      done: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200',
      error: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200',
      cancelled: 'bg-slate-200 text-slate-500 dark:bg-slate-700 dark:text-slate-400',
    };
    const label =
      { pending: 'Chờ', running: 'Đang chạy', done: 'Xong', error: 'Lỗi', cancelled: 'Đã hủy' }[
        s
      ] ?? s;
    return (
      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${cls[s] ?? cls.pending}`}>
        {label}
      </span>
    );
  };

  return (
    <div className="space-y-4">
      <div className={`${card} flex flex-wrap items-center gap-2`}>
        <label className="text-sm font-semibold text-slate-700 dark:text-slate-300">
          Nguồn API:
        </label>
        <select
          value={sourceId}
          onChange={(e) => setSourceId(e.target.value)}
          className={`${inputCls} w-auto`}
        >
          {sources.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <button onClick={() => void doSyncList()} disabled={busy || !src} className={btnPrimary}>
          {busy ? 'Đang chạy...' : '⬇ Đồng bộ danh sách truyện'}
        </button>
        <button
          onClick={() => void runInBackground('sync-all')}
          disabled={bgBusy || !src}
          className={btnGhost}
          title="Chạy trên server: đồng bộ danh sách + TẤT CẢ chương. Tắt tab vẫn chạy."
        >
          {bgBusy ? '...' : '▶ Chạy nền: tất cả'}
        </button>
        <button onClick={() => void doCheck()} disabled={busy || !src} className={btnGhost}>
          {busy ? 'Đang chạy...' : '🔍 Kiểm tra cập nhật'}
        </button>
        <button
          onClick={() => void runInBackground('check-updates')}
          disabled={bgBusy || !src}
          className={btnGhost}
          title="Chạy trên server: chỉ lấy truyện mới / chương mới. Tắt tab vẫn chạy."
        >
          {bgBusy ? '...' : '▶ Chạy nền'}
        </button>
      </div>

      {summary && (
        <p className="rounded-xl border border-indigo-900/15 bg-indigo-50 px-4 py-2 text-sm text-slate-700 dark:border-indigo-100/10 dark:bg-slate-800 dark:text-slate-200">
          {summary}
        </p>
      )}

      <div className={card}>
        <h3 className="font-bold text-slate-900 dark:text-slate-100">
          📚 Truyện đã đồng bộ ({novels.length})
        </h3>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Bấm "Đồng bộ chương" để tải nội dung từng chương về database — tự bỏ qua chương đã
          có, chương lỗi sẽ được bỏ qua và tiếp tục. Truyện dài 1000+ chương có thể mất vài
          phút: dùng nút "▶ Nền" để chạy trên server, tắt tab vẫn xong.
        </p>
        <div className="mt-3 space-y-2">
          {novels.map((n) => {
            // API có truyện báo translated_count=0 nhưng vẫn có nội dung → dùng max()
            const total = Math.max(n.translated_count || 0, n.chapters_count || 0);
            const done = Math.min(n.synced_chapters, total);
            const pct = total > 0 ? Math.round((done / total) * 100) : 0;
            const running = busyNovel === n.id;
            return (
              <div
                key={n.id}
                className="rounded-xl border border-indigo-900/10 p-3 dark:border-indigo-100/10"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <p className="min-w-0 flex-1 truncate font-semibold text-slate-900 dark:text-slate-100">
                    {n.title}
                  </p>
                  {running ? (
                    <button onClick={() => (stopRef.current = true)} className={btnGhost}>
                      ⏹ Dừng
                    </button>
                  ) : (
                    <>
                      <button
                        onClick={() => void doSyncChapters(n)}
                        disabled={busyNovel !== null}
                        className={btnPrimary}
                      >
                        ⬇ Đồng bộ chương
                      </button>
                      <button
                        onClick={() => void runInBackground('sync-novel', n.id)}
                        disabled={busyNovel !== null || bgBusy}
                        className={btnGhost}
                        title="Chạy trên server — tắt tab vẫn chạy."
                      >
                        ▶ Nền
                      </button>
                    </>
                  )}
                </div>
                <div className="mt-2 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                    <div
                      className="h-full rounded-full bg-indigo-600 transition-all dark:bg-indigo-500"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="whitespace-nowrap">
                    {running && progress[n.id] ? progress[n.id] : `đã sync ${done}/${total} chương`}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                  Lần cuối: {fmtDate(n.last_synced_at)}
                </p>
              </div>
            );
          })}
          {novels.length === 0 && (
            <p className="py-6 text-center text-sm italic text-slate-500 dark:text-slate-400">
              Chưa có truyện nào trong database. Bấm "⬇ Đồng bộ danh sách truyện" để bắt đầu.
            </p>
          )}
        </div>
      </div>

      <div className={card}>
        <h3 className="font-bold text-slate-900 dark:text-slate-100">
          ⚙️ Tiến trình nền ({jobs.length})
        </h3>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Job chạy trên server (Edge Function) — tắt tab trình duyệt vẫn tiếp tục. Tiến trình cập
          nhật tự động theo thời gian thực.
        </p>
        <div className="mt-3 space-y-2">
          {jobs.map((j) => {
            const pct = j.total > 0 ? Math.round((Math.min(j.done, j.total) / j.total) * 100) : 0;
            const stalled = jobStalled(j);
            return (
              <div
                key={j.id}
                className="rounded-xl border border-indigo-900/10 p-3 dark:border-indigo-100/10"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <p className="min-w-0 flex-1 truncate font-semibold text-slate-900 dark:text-slate-100">
                    {jobTitle(j)}
                  </p>
                  {statusBadge(j.status)}
                  {stalled && (
                    <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-semibold text-indigo-800 dark:bg-indigo-900 dark:text-indigo-200">
                      ⏳ Đứng quá 10 phút
                    </span>
                  )}
                  {(j.status === 'running' || j.status === 'pending') && (
                    <button onClick={() => void cancelJob(j)} className={btnGhost}>
                      ✕ Hủy
                    </button>
                  )}
                  {(j.status === 'error' || stalled) && (
                    <button onClick={() => void resumeJob(j)} className={btnPrimary}>
                      ▶ Tiếp tục
                    </button>
                  )}
                </div>
                <div className="mt-2 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                    <div
                      className="h-full rounded-full bg-blue-600 transition-all dark:bg-blue-500"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="whitespace-nowrap">
                    {j.done}/{j.total}
                    {j.skipped > 0 ? ` · bỏ qua ${j.skipped}` : ''}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                  Cập nhật: {timeAgo(j.heartbeat_at ?? j.updated_at)}
                  {j.error ? ` · ❌ ${j.error}` : ''}
                </p>
              </div>
            );
          })}
          {jobs.length === 0 && (
            <p className="py-4 text-center text-sm italic text-slate-500 dark:text-slate-400">
              Chưa có job nền nào. Bấm "▶ Chạy nền" ở trên để bắt đầu.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------------- Gemini API keys (dịch thuật) ---------------- */
interface GeminiKeyRow {
  id: string;
  label: string;
  api_key: string;
  is_active: boolean;
  last_tested_at: string | null;
  last_test_ok: boolean | null;
}

function maskKey(k: string): string {
  return k.length > 7 ? `${k.slice(0, 7)}…` : '••••••';
}

function ScodeConfigCard({ onSaved }: { onSaved: () => void }) {
  const [baseUrl, setBaseUrl] = useState(SCODE_DEFAULT_BASE_URL);
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(SCODE_DEFAULT_MODEL);
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    void getScodeConfig().then((c) => {
      if (!c) return;
      setBaseUrl(c.base_url || SCODE_DEFAULT_BASE_URL);
      setApiKey(c.api_key);
      setModel(c.model || SCODE_DEFAULT_MODEL);
      setEnabled(c.enabled);
    });
  }, []);

  const save = async (): Promise<boolean> => {
    if (!apiKey.trim()) {
      setMsg('Nhập project key (cw_...) trước nhé.');
      return false;
    }
    try {
      await saveScodeConfig({ base_url: baseUrl, api_key: apiKey, model, enabled });
      onSaved();
      return true;
    } catch (e) {
      setMsg(`❌ ${e instanceof Error ? e.message : 'Lưu thất bại.'}`);
      return false;
    }
  };

  const run = async (withTest: boolean) => {
    setBusy(true);
    setMsg(withTest ? 'Đang lưu và gọi thử scode.pw...' : '');
    try {
      if (!(await save())) return;
      if (!withTest) {
        setMsg('✅ Đã lưu cấu hình.');
        return;
      }
      const usedModel = await testScode();
      setMsg(`✅ Kết nối scode.pw thành công (model ${usedModel}).`);
    } catch (e) {
      setMsg(`❌ ${e instanceof Error ? e.message : 'Kiểm tra thất bại.'}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={card}>
      <p className="font-bold text-slate-900 dark:text-slate-100">
        ⚡ API dịch scode.pw{' '}
        <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
          (OpenAI-compatible — chọn "scode.pw" trong danh sách model để dùng)
        </span>
      </p>
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
        Tạo project key tại scode.pw/admin. Key lưu ở bảng scode_config (chỉ admin) và chỉ được
        gọi từ Edge Function scode-translate, không lộ ra trình duyệt người đọc.
      </p>
      <div className="mt-2 space-y-2">
        <input
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder="Project key (cw_...)"
          type="password"
          autoComplete="off"
          className={inputCls}
        />
        <div className="grid gap-2 sm:grid-cols-2">
          <input
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder={SCODE_DEFAULT_BASE_URL}
            className={inputCls}
          />
          <input
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder={SCODE_DEFAULT_MODEL}
            className={inputCls}
          />
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          Bật API scode.pw
        </label>
        <div className="flex gap-2">
          <button onClick={() => void run(false)} disabled={busy} className={btnPrimary}>
            Lưu
          </button>
          <button onClick={() => void run(true)} disabled={busy} className={btnGhost}>
            {busy ? '...' : 'Lưu & kiểm tra kết nối'}
          </button>
        </div>
        {msg && <p className="text-xs text-slate-600 dark:text-slate-400">{msg}</p>}
      </div>
    </div>
  );
}

function GeminiTab() {
  const [keys, setKeys] = useState<GeminiKeyRow[]>([]);
  const [label, setLabel] = useState('');
  const [keyInput, setKeyInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const [models, setModels] = useState<GeminiModelOption[]>(GEMINI_MODELS);
  const [selectedModel, setSelectedModel] = useState<string>(() => getPreferredGeminiModel());
  const [scanningModels, setScanningModels] = useState(false);
  const [testingModel, setTestingModel] = useState(false);
  const [modelMsg, setModelMsg] = useState<string | null>(null);

  const loadKeys = async () => {
    try {
      const sb = getSupabase();
      const { data, error } = await sb.from('gemini_keys').select('*').order('created_at');
      if (error) throw error;
      setKeys((data ?? []) as GeminiKeyRow[]);
    } catch (e) {
      setMsg(`❌ ${e instanceof Error ? e.message : 'Không tải được danh sách key.'}`);
    }
  };
  useEffect(() => {
    void loadKeys();
    void fetchAvailableGeminiModels().then(setModels);
  }, []);

  const handleSelectModel = (id: string) => {
    setSelectedModel(id);
    setPreferredGeminiModel(id);
    setModelMsg(`✅ Đã chọn model mặc định: ${getGeminiModelLabel(id)}`);
  };

  const handleScanModels = async () => {
    setScanningModels(true);
    setModelMsg('🔍 Đang quét danh sách model từ Google AI Studio...');
    try {
      const list = await fetchAvailableGeminiModels();
      setModels(list);
      setModelMsg(`✅ Đã tải ${list.length} lựa chọn model khả dụng.`);
    } catch (e) {
      setModelMsg(`❌ ${e instanceof Error ? e.message : 'Quét model thất bại.'}`);
    } finally {
      setScanningModels(false);
    }
  };

  const handleTestTranslateModel = async () => {
    setTestingModel(true);
    setModelMsg(`🧪 Đang dịch thử bằng ${getGeminiModelLabel(selectedModel)}...`);
    try {
      let usedModel = selectedModel;
      const sample = '少年手握青锋古剑，独自踏入浩瀚无垠的修仙大道。';
      const out = await translateText(sample, {
        model: selectedModel,
        onProgress: (_d, _t, used) => {
          if (used) usedModel = used;
        },
      });
      setModelMsg(`✅ [${usedModel}] Dịch thử thành công: "${out}"`);
    } catch (e) {
      setModelMsg(`❌ ${e instanceof Error ? e.message : 'Dịch thử thất bại.'}`);
    } finally {
      setTestingModel(false);
    }
  };

  const addKey = async () => {
    if (busy) return;
    if (!label.trim()) {
      setMsg('❌ Nhập tên gợi nhớ cho key.');
      return;
    }
    if (!keyInput.trim()) {
      setMsg('❌ Nhập API key.');
      return;
    }
    setBusy(true);
    setMsg('🔍 Đang kiểm tra kết nối key...');
    try {
      const ok = await testGeminiKey(keyInput);
      if (!ok) {
        setMsg('❌ Key không hoạt động (sai key hoặc bị chặn). Key chưa được lưu.');
        return;
      }
      const sb = getSupabase();
      const { error } = await sb.from('gemini_keys').insert({
        label: label.trim(),
        api_key: keyInput.trim(),
        is_active: true,
        last_tested_at: new Date().toISOString(),
        last_test_ok: true,
      });
      if (error) throw error;
      setLabel('');
      setKeyInput('');
      setMsg('✅ Key hoạt động — đã lưu vào database.');
      await loadKeys();
    } catch (e) {
      setMsg(`❌ ${e instanceof Error ? e.message : 'Lưu key thất bại.'}`);
    } finally {
      setBusy(false);
    }
  };

  const retest = async (k: GeminiKeyRow) => {
    setTestingId(k.id);
    try {
      const ok = await testGeminiKey(k.api_key);
      const sb = getSupabase();
      await sb
        .from('gemini_keys')
        .update({ last_tested_at: new Date().toISOString(), last_test_ok: ok })
        .eq('id', k.id);
      setMsg(ok ? `✅ Key "${k.label}" vẫn hoạt động.` : `❌ Key "${k.label}" không còn hoạt động.`);
      await loadKeys();
    } catch (e) {
      setMsg(`❌ ${e instanceof Error ? e.message : 'Kiểm tra thất bại.'}`);
    } finally {
      setTestingId(null);
    }
  };

  const toggleActive = async (k: GeminiKeyRow) => {
    const sb = getSupabase();
    await sb.from('gemini_keys').update({ is_active: !k.is_active }).eq('id', k.id);
    await loadKeys();
  };

  const removeKey = async (k: GeminiKeyRow) => {
    if (!window.confirm(`Xóa key "${k.label}"?`)) return;
    const sb = getSupabase();
    await sb.from('gemini_keys').delete().eq('id', k.id);
    await loadKeys();
  };

  const fmtDate = (s: string | null) =>
    s ? new Date(s).toLocaleString('vi-VN', { hour12: false }) : '—';

  return (
    <div className="space-y-4">
      <ScodeConfigCard onSaved={() => void fetchAvailableGeminiModels().then(setModels)} />
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="font-bold text-slate-900 dark:text-slate-100">
              🧠 Chọn Model Gemini dịch truyện ({models.length} lựa chọn)
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Chọn model mặc định khi dịch ở tab 📝 Chương và ✍️ Nhập truyện. Khi một model hết quota,
              hệ thống tự động xoay vòng qua các key và model dự phòng.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => void handleScanModels()}
              disabled={scanningModels}
              className={btnGhost}
            >
              {scanningModels ? '⏳ Đang quét...' : '🔄 Quét model từ API Key'}
            </button>
            <button
              onClick={() => void handleTestTranslateModel()}
              disabled={
                testingModel ||
                (!(selectedModel === 'scode' && models.some((m) => m.id === 'scode')) &&
                  keys.filter((k) => k.is_active).length === 0)
              }
              className={btnPrimary}
            >
              {testingModel ? '⏳ Đang dịch thử...' : '🧪 Dịch thử 1 câu'}
            </button>
          </div>
        </div>

        <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {models.map((m) => {
            const active = selectedModel === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => handleSelectModel(m.id)}
                className={`flex flex-col items-start rounded-xl border p-3 text-left transition ${
                  active
                    ? 'border-indigo-600 bg-indigo-50/80 ring-2 ring-indigo-600 dark:border-indigo-400 dark:bg-indigo-950/40'
                    : 'border-slate-200 bg-white hover:border-indigo-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    {m.name}
                  </span>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      active
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {m.badge}
                  </span>
                </div>
                <code className="mt-1 text-[11px] text-indigo-600 dark:text-indigo-400">
                  {m.id}
                </code>
                <p className="mt-1.5 line-clamp-2 text-xs text-slate-500 dark:text-slate-400">
                  {m.desc}
                </p>
              </button>
            );
          })}
        </div>
        {modelMsg && (
          <p className="mt-3 rounded-lg bg-slate-100 px-3 py-2 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-200">
            {modelMsg}
          </p>
        )}
      </div>

      <div className={card}>
        <p className="font-bold text-slate-900 dark:text-slate-100">Thêm Gemini API key</p>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Lấy key miễn phí tại Google AI Studio (aistudio.google.com). Key được kiểm tra kết nối
          trước khi lưu — key lỗi sẽ không lưu vào database.
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_2fr_auto]">
          <input
            className={inputCls}
            placeholder="Tên gợi nhớ (vd: key chính)"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
          <input
            className={`${inputCls} font-mono`}
            placeholder="Dán Gemini API key (AIza...)"
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            type="password"
          />
          <button onClick={() => void addKey()} disabled={busy} className={btnPrimary}>
            {busy ? 'Đang kiểm tra...' : '🔍 Kiểm tra & Lưu'}
          </button>
        </div>
        {msg && <p className="mt-2 text-sm">{msg}</p>}
      </div>

      <div className={card}>
        <p className="font-bold text-slate-900 dark:text-slate-100">
          🔑 Danh sách key ({keys.filter((k) => k.is_active).length} đang bật / {keys.length})
        </p>
        <div className="mt-3 space-y-2">
          {keys.map((k) => (
            <div
              key={k.id}
              className="flex flex-wrap items-center gap-2 rounded-xl border border-indigo-900/10 bg-indigo-50/50 px-3 py-2 text-sm dark:border-indigo-100/10 dark:bg-slate-800/60"
            >
              <span className="font-bold">{k.label}</span>
              <code className="rounded bg-slate-200/70 px-1.5 py-0.5 font-mono text-xs dark:bg-slate-700">
                {maskKey(k.api_key)}
              </code>
              <span
                className={`rounded-full px-2 py-0.5 text-xs ${
                  k.is_active
                    ? 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300'
                    : 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
                }`}
              >
                {k.is_active ? 'đang bật' : 'đang tắt'}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {k.last_test_ok === null
                  ? 'chưa test'
                  : k.last_test_ok
                    ? `✅ OK · ${fmtDate(k.last_tested_at)}`
                    : `❌ lỗi · ${fmtDate(k.last_tested_at)}`}
              </span>
              <span className="ml-auto flex gap-1">
                <button
                  onClick={() => void retest(k)}
                  disabled={testingId === k.id}
                  className={btnGhost}
                  title="Kiểm tra lại kết nối"
                >
                  {testingId === k.id ? '…' : '🔍'}
                </button>
                <button onClick={() => void toggleActive(k)} className={btnGhost} title="Bật/tắt">
                  {k.is_active ? '⏸' : '▶'}
                </button>
                <button onClick={() => void removeKey(k)} className={btnGhost} title="Xóa key">
                  🗑
                </button>
              </span>
            </div>
          ))}
          {keys.length === 0 && (
            <p className="py-4 text-center text-sm italic text-slate-500 dark:text-slate-400">
              Chưa có key nào. Thêm key ở trên để dùng chức năng dịch.
            </p>
          )}
        </div>
        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
          ℹ️ Key lưu trong database, chỉ admin đọc được. Trình duyệt gọi thẳng API Gemini khi dịch;
          key lỗi/hết quota sẽ tự xoay sang key khác còn bật.
        </p>
      </div>
    </div>
  );
}

/* ---------------- Nhập truyện thủ công ---------------- */
interface ParsedChapter {
  num: number;
  title: string;
  content: string;
}

function parseChapters(text: string): ParsedChapter[] {
  const re = /^===\s*Chương\s+(\d+)\s*:?\s*(.*?)\s*===\s*$/gim;
  const matches = [...text.matchAll(re)];
  const out: ParsedChapter[] = [];
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const start = (m.index ?? 0) + m[0].length;
    const end = i + 1 < matches.length ? (matches[i + 1].index ?? text.length) : text.length;
    out.push({
      num: parseInt(m[1], 10),
      title: m[2]?.trim() ? m[2].trim() : `Chương ${m[1]}`,
      content: text.slice(start, end).trim(),
    });
  }
  return out
    .filter((c) => c.content.length > 0)
    .sort((a, b) => a.num - b.num);
}

function formatChapters(cs: ParsedChapter[]): string {
  return cs.map((c) => `=== Chương ${c.num}: ${c.title} ===\n${c.content}`).join('\n\n');
}

/* dùng slugify() có sẵn trong file */

const CHAPTER_FORMAT_HINT = `=== Chương 1: Tiêu đề chương ===
Nội dung chương 1...

=== Chương 2: Tiêu đề chương ===
Nội dung chương 2...`;

function ImportTab() {
  const [novels, setNovels] = useState<SyncedNovelRow[]>([]);
  // form tạo truyện
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [desc, setDesc] = useState('');
  const [cover, setCover] = useState('');
  // nhập chương
  const [selectedId, setSelectedId] = useState('');
  const [bulk, setBulk] = useState('');
  const [models, setModels] = useState<GeminiModelOption[]>(GEMINI_MODELS);
  const [modelId, setModelId] = useState<string>(() => getPreferredGeminiModel());
  const [styles, setStyles] = useState<TranslationStyleRow[]>([]);
  const [styleId, setStyleId] = useState('');
  const [busy, setBusy] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [transProgress, setTransProgress] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const loadNovels = async () => {
    try {
      const sb = getSupabase();
      const { data, error } = await sb
        .from('synced_novels')
        .select('*')
        .eq('source_id', 'manual')
        .order('created_at', { ascending: false });
      if (error) throw error;
      const list = (data ?? []) as SyncedNovelRow[];
      setNovels(list);
      setSelectedId((cur) => cur || list[0]?.id || '');
    } catch (e) {
      setMsg(`❌ ${e instanceof Error ? e.message : 'Không tải được danh sách truyện.'}`);
    }
  };
  useEffect(() => {
    void loadNovels();
    void fetchAvailableGeminiModels().then(setModels);
    void getTranslationStyles().then((list) => {
      setStyles(list);
      const def = list.find((s) => s.is_default) ?? list[0];
      if (def) setStyleId(def.id);
    });
  }, []);

  const parsed = parseChapters(bulk);

  const createNovel = async () => {
    if (busy) return;
    if (!title.trim()) {
      setMsg('❌ Nhập tên truyện.');
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const apiId = `${slugify(title)}-${Date.now()}`;
      const id = `manual:${apiId}`;
      const sb = getSupabase();
      const { error } = await sb.from('synced_novels').insert({
        id,
        source_id: 'manual',
        api_id: apiId,
        title: title.trim(),
        author: author.trim() || null,
        description: desc.trim() || null,
        cover_url: cover.trim() || null,
        status: 'ongoing',
        chapters_count: 0,
        translated_count: 0,
        synced_chapters: 0,
      });
      if (error) throw error;
      setTitle('');
      setAuthor('');
      setDesc('');
      setCover('');
      setMsg('✅ Đã tạo truyện. Chọn truyện ở bước 2 để nhập chương.');
      await loadNovels();
      setSelectedId(id);
    } catch (e) {
      setMsg(`❌ ${e instanceof Error ? e.message : 'Tạo truyện thất bại.'}`);
    } finally {
      setBusy(false);
    }
  };

  const translateAll = async () => {
    if (translating || saving) return;
    const ps = parseChapters(bulk);
    if (ps.length === 0) {
      setMsg('❌ Không parse được chương nào. Kiểm tra lại format.');
      return;
    }
    setTranslating(true);
    setMsg(null);
    try {
      const style = styles.find((s) => s.id === styleId);
      let activeModel = modelId;
      const done: ParsedChapter[] = [];
      for (let i = 0; i < ps.length; i++) {
        setTransProgress(
          `Đang dịch chương ${ps[i].num} (${i + 1}/${ps.length}) bằng ${getGeminiModelLabel(activeModel)}...`,
        );
        const t = await translateText(ps[i].content, {
          model: modelId,
          stylePrompt: style?.prompt,
          onProgress: (_d, _t, used) => {
            if (used) activeModel = used;
          },
        });
        done.push({ ...ps[i], content: t });
      }
      setBulk(formatChapters(done));
      setMsg(
        `✅ Đã dịch xong ${done.length} chương bằng ${getGeminiModelLabel(activeModel)} — kiểm tra/sửa lại nội dung rồi bấm "💾 Lưu vào database".`,
      );
    } catch (e) {
      setMsg(`❌ ${e instanceof Error ? e.message : 'Dịch thất bại.'}`);
    } finally {
      setTranslating(false);
      setTransProgress(null);
    }
  };

  const saveChapters = async () => {
    if (saving || translating) return;
    if (!selectedId) {
      setMsg('❌ Chọn truyện ở bước 2.');
      return;
    }
    const ps = parseChapters(bulk);
    if (ps.length === 0) {
      setMsg('❌ Không parse được chương nào.');
      return;
    }
    setSaving(true);
    setMsg(null);
    try {
      const sb = getSupabase();
      for (const c of ps) {
        const { error } = await sb.from('synced_chapters').upsert(
          { novel_id: selectedId, chapter_number: c.num, title: c.title, content: c.content },
          { onConflict: 'novel_id,chapter_number' },
        );
        if (error) throw error;
      }
      const { data: all } = await sb
        .from('synced_chapters')
        .select('chapter_number')
        .eq('novel_id', selectedId);
      const nums = ((all ?? []) as { chapter_number: number }[]).map((r) => r.chapter_number);
      const maxNum = nums.length ? Math.max(...nums) : 0;
      await sb
        .from('synced_novels')
        .update({
          synced_chapters: nums.length,
          translated_count: maxNum,
          chapters_count: maxNum,
          last_synced_at: new Date().toISOString(),
        })
        .eq('id', selectedId);
      setMsg(`✅ Đã lưu ${ps.length} chương vào database.`);
      await loadNovels();
    } catch (e) {
      setMsg(`❌ ${e instanceof Error ? e.message : 'Lưu thất bại.'}`);
    } finally {
      setSaving(false);
    }
  };

  const removeNovel = async (n: SyncedNovelRow) => {
    if (!window.confirm(`Xóa truyện "${n.title}" và toàn bộ chương đã lưu?`)) return;
    const sb = getSupabase();
    await sb.from('synced_novels').delete().eq('id', n.id);
    if (selectedId === n.id) setSelectedId('');
    await loadNovels();
  };

  return (
    <div className="space-y-4">
      <div className={card}>
        <p className="font-bold text-slate-900 dark:text-slate-100">Bước 1 — Tạo truyện</p>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Chỉ nhập nội dung bạn có quyền sử dụng (truyện tự sáng tác, bản dịch của bạn, hoặc tác
          phẩm miễn phí/không bản quyền).
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <input
            className={inputCls}
            placeholder="Tên truyện *"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <input
            className={inputCls}
            placeholder="Tác giả"
            value={author}
            onChange={(e) => setAuthor(e.target.value)}
          />
          <input
            className={`${inputCls} sm:col-span-2`}
            placeholder="Link ảnh bìa (tùy chọn)"
            value={cover}
            onChange={(e) => setCover(e.target.value)}
          />
          <textarea
            className={`${inputCls} min-h-20 sm:col-span-2`}
            placeholder="Mô tả truyện (tùy chọn)"
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
          />
        </div>
        <button onClick={() => void createNovel()} disabled={busy} className={`${btnPrimary} mt-3`}>
          {busy ? 'Đang tạo...' : '➕ Tạo truyện'}
        </button>
      </div>

      <div className={card}>
        <p className="font-bold text-slate-900 dark:text-slate-100">Bước 2 — Nhập chương</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <select
            className={`${inputCls} max-w-xs`}
            value={selectedId}
            onChange={(e) => setSelectedId(e.target.value)}
          >
            <option value="">— Chọn truyện —</option>
            {novels.map((n) => (
              <option key={n.id} value={n.id}>
                {n.title} ({n.synced_chapters} chương đã lưu)
              </option>
            ))}
          </select>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {parsed.length > 0
              ? `Đã nhận diện ${parsed.length} chương: ${parsed
                  .slice(0, 6)
                  .map((c) => c.num)
                  .join(', ')}${parsed.length > 6 ? '…' : ''}`
              : 'Dán nhiều chương theo format bên dưới'}
          </span>
        </div>
        <pre className="mt-2 overflow-x-auto rounded-xl bg-slate-100 p-3 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          {CHAPTER_FORMAT_HINT}
        </pre>
        <textarea
          className={`${inputCls} mt-2 min-h-64 font-mono`}
          placeholder="Dán nội dung các chương theo format trên..."
          value={bulk}
          onChange={(e) => setBulk(e.target.value)}
        />
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
              Model Gemini dịch chương ({models.length})
            </span>
            <select
              value={modelId}
              onChange={(e) => {
                setModelId(e.target.value);
                setPreferredGeminiModel(e.target.value);
              }}
              className={inputCls}
            >
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} [{m.badge}]
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
              Phong cách dịch
            </span>
            <select
              value={styleId}
              onChange={(e) => setStyleId(e.target.value)}
              className={inputCls}
            >
              {styles.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.is_default ? ' (mặc định)' : ''}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            onClick={() => void translateAll()}
            disabled={translating || saving || parsed.length === 0}
            className={btnPrimary}
          >
            {translating ? '⏳ Đang dịch...' : '🤖 Dịch tất cả bằng Gemini'}
          </button>
          <button
            onClick={() => void saveChapters()}
            disabled={saving || translating || parsed.length === 0 || !selectedId}
            className={btnPrimary}
          >
            {saving ? '⏳ Đang lưu...' : '💾 Lưu vào database'}
          </button>
        </div>
        {transProgress && (
          <p className="mt-2 text-sm text-indigo-700 dark:text-indigo-300">{transProgress}</p>
        )}
        {msg && <p className="mt-2 text-sm">{msg}</p>}
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
          💡 Dịch xong nội dung sẽ hiện lại trong ô trên để bạn kiểm tra/sửa trước khi lưu. Nút
          dịch chống bấm đúp; mỗi lần dịch nên kiểm tra key còn quota trong tab 🤖 Gemini.
        </p>
      </div>

      <div className={card}>
        <p className="font-bold text-slate-900 dark:text-slate-100">
          📚 Truyện đã nhập tay ({novels.length})
        </p>
        <div className="mt-3 space-y-2">
          {novels.map((n) => (
            <div
              key={n.id}
              className="flex flex-wrap items-center gap-2 rounded-xl border border-indigo-900/10 bg-indigo-50/50 px-3 py-2 text-sm dark:border-indigo-100/10 dark:bg-slate-800/60"
            >
              <span className="font-bold">{n.title}</span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {n.synced_chapters} chương đã lưu
              </span>
              <span className="ml-auto">
                <button onClick={() => void removeNovel(n)} className={btnGhost} title="Xóa truyện">
                  🗑
                </button>
              </span>
            </div>
          ))}
          {novels.length === 0 && (
            <p className="py-4 text-center text-sm italic text-slate-500 dark:text-slate-400">
              Chưa có truyện nào. Tạo truyện ở bước 1.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------------- Admin chính ---------------- */
export default function Admin() {
  const { isAdmin, profile } = useAuth();
  const [tab, setTab] = useState<Tab>('overview');

  if (!isAdmin) {
    return (
      <div className="mx-auto max-w-md px-4 py-20">
        <div className="rounded-xl bg-white p-8 text-center shadow-sm ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800">
          <p className="text-4xl">🔒</p>
          <p className="mt-3 font-semibold text-slate-900 dark:text-white">
            Khu vực chỉ dành cho quản trị viên
          </p>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Tài khoản của bạn không có quyền truy cập trang này.
          </p>
        </div>
      </div>
    );
  }

  const current = TABS.find((t) => t.id === tab);
  const initial = (profile?.username ?? 'A').charAt(0).toUpperCase();

  return (
    <div className="bg-slate-100 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <div className="lg:grid lg:min-h-[calc(100vh-4rem)] lg:grid-cols-[272px_minmax(0,1fr)]">
        {/* ===== Sidebar tối — desktop ===== */}
        <aside className="sticky top-16 hidden h-[calc(100vh-4rem)] flex-col bg-slate-950 text-slate-300 lg:flex">
          {/* Workspace */}
          <div className="flex items-center gap-3 px-5 pb-5 pt-6">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600 text-base font-bold text-white shadow-md shadow-indigo-950/40">
              MT
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-white">Mê Truyện Admin</p>
              <p className="truncate text-xs text-slate-400">Bảng điều khiển quản trị</p>
            </div>
          </div>

          {/* Điều hướng theo nhóm */}
          <nav className="min-h-0 flex-1 space-y-6 overflow-y-auto px-3 pb-4">
            {NAV_GROUPS.map((g) => (
              <div key={g}>
                <p className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-widest text-slate-500">
                  {g}
                </p>
                <div className="space-y-0.5">
                  {TABS.filter((t) => t.group === g).map((t) => {
                    const active = tab === t.id;
                    return (
                      <button
                        key={t.id}
                        onClick={() => setTab(t.id)}
                        className={`relative flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium transition ${
                          active
                            ? 'bg-white/10 text-white'
                            : 'text-slate-400 hover:bg-white/5 hover:text-white'
                        }`}
                      >
                        <span
                          className={`absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-full ${
                            active ? 'bg-indigo-400' : 'bg-transparent'
                          }`}
                        />
                        <TabIcon
                          paths={t.icon}
                          className={`h-[18px] w-[18px] shrink-0 ${active ? 'text-indigo-300' : 'text-slate-500'}`}
                        />
                        {t.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>

          {/* Chân sidebar: tài khoản admin */}
          <div className="border-t border-white/10 p-4">
            <div className="flex items-center gap-3 px-1">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-sm font-bold text-white">
                {initial}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-white">{profile?.username ?? ''}</p>
                <p className="text-xs text-slate-400">Quản trị viên</p>
              </div>
              <Link
                to="/"
                title="Về trang chủ"
                className="rounded-lg px-2 py-1.5 text-xs font-medium text-slate-400 transition hover:bg-white/5 hover:text-white"
              >
                ← Web
              </Link>
            </div>
          </div>
        </aside>

        {/* ===== Cột nội dung ===== */}
        <div className="min-w-0">
          {/* Topbar */}
          <div className="sticky top-16 z-30 border-b border-slate-200 bg-white/85 backdrop-blur dark:border-slate-800 dark:bg-slate-900/85">
            <div className="flex items-center gap-4 px-4 py-3.5 sm:px-6 lg:px-8">
              <div className="min-w-0 flex-1">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Quản trị <span className="mx-1 text-slate-300 dark:text-slate-600">/</span>
                  {current?.group ?? ''}
                </p>
                <h1 className="truncate text-lg font-semibold tracking-tight text-slate-900 dark:text-white">
                  {current?.label ?? 'Quản trị'}
                </h1>
                <p className="hidden truncate text-sm text-slate-500 md:block dark:text-slate-400">
                  {current?.desc ?? ''}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-3">
                <Link to="/" className={`${btnGhost} hidden sm:inline-flex`}>
                  Xem trang web
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden="true">
                    <path d="M7 17L17 7" />
                    <path d="M9 7h8v8" />
                  </svg>
                </Link>
                <div className="hidden items-center gap-2.5 md:flex">
                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-indigo-600 text-sm font-bold text-white">
                    {initial}
                  </div>
                  <div className="leading-tight">
                    <p className="max-w-[140px] truncate text-sm font-medium text-slate-900 dark:text-white">
                      {profile?.username ?? ''}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">Admin</p>
                  </div>
                </div>
              </div>
            </div>

            {/* Điều hướng — mobile/tablet */}
            <div className="flex gap-1.5 overflow-x-auto px-4 pb-3 sm:px-6 lg:hidden">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  onClick={() => setTab(t.id)}
                  className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                    tab === t.id
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700 dark:hover:bg-slate-800'
                  }`}
                >
                  <TabIcon paths={t.icon} className="h-4 w-4" />
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {/* Nội dung tab */}
          <div className="mx-auto w-full max-w-[1280px] p-4 sm:p-6 lg:p-8">
            {tab === 'overview' && <OverviewTab />}
            {tab === 'users' && <UsersTab />}
            {tab === 'sources' && <SourcesTab />}
            {tab === 'sync' && <SyncTab />}
            {tab === 'chapters' && <ChapterManager />}
            {tab === 'glossary' && <GlossaryManager />}
            {tab === 'gemini' && <GeminiTab />}
            {tab === 'import' && <ImportTab />}
            {tab === 'thumbnails' && <ThumbnailsTab />}
            {tab === 'items' && <ItemsTab />}
            {tab === 'defaults' && <DefaultsTab />}
            {tab === 'theme' && <ThemeTab />}
            {tab === 'announce' && <AnnounceTab />}
            {tab === 'system' && <SystemTab />}
          </div>
        </div>
      </div>
    </div>
  );
}
