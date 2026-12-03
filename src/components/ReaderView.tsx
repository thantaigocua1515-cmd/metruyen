import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { fetchChapterContent } from '../lib/novelApi';
import type { ApiSourceRow, ChapterMeta, NovelSummary } from '../lib/novelApi';
import { getSyncedChapter } from '../lib/library';
import { getSupabase } from '../lib/supabase';
import { bumpStat } from '../lib/gamification';
import {
  GEMINI_MODELS,
  getGeminiModelLabel,
  getPreferredGeminiModel,
  setPreferredGeminiModel,
} from '../lib/translate';
import type { GeminiModelOption } from '../lib/translate';
import { retranslateChapterOnServer, scanServerGeminiModels } from '../lib/retranslate';
import { useChrome } from '../context/ChromeContext';
import { useTemplate } from '../context/TemplateContext';

interface Block {
  num: number;
  title: string;
  content: string;
}

interface Props {
  source: ApiSourceRow;
  novel: NovelSummary;
  chapters: ChapterMeta[];
  startChapter: number;
  userId: string | null;
}

function ContentBody({ text }: { text: string }) {
  const looksHtml = /<\s*(p|div|br|h\d|span)[\s>]/i.test(text);
  if (looksHtml) {
    const clean = text.replace(/<script[\s\S]*?<\/script>/gi, '');
    return <div dangerouslySetInnerHTML={{ __html: clean }} />;
  }
  return (
    <>
      {text.split(/\n+/).map((p, i) => (
        <p key={i}>{p}</p>
      ))}
    </>
  );
}

/**
 * Nút "Dịch lại" ở đầu mỗi chương: người đọc đã đăng nhập có thể yêu cầu
 * máy chủ (Edge Function retranslate-chapter) lấy bản gốc tiếng Trung,
 * dịch lại bằng Gemini (chọn model / quét model trực tiếp từ API) rồi
 * lưu bản dịch mới vào database cho mọi người cùng đọc.
 */
function RetranslateBox({
  novelKey,
  chapterNumber,
  title,
  userId,
  onDone,
}: {
  novelKey: string;
  chapterNumber: number;
  title: string;
  userId: string | null;
  onDone: (content: string, newTitle: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [models, setModels] = useState<GeminiModelOption[]>(GEMINI_MODELS);
  const [model, setModel] = useState<string>(() => {
    // 'scode' chỉ dùng được ở trang quản trị — người đọc dịch lại bằng Gemini
    const m = getPreferredGeminiModel();
    return m === 'scode' ? 'auto' : m;
  });
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ kind: 'ok' | 'err' | 'info'; text: string } | null>(null);

  const pickModel = (id: string) => {
    setModel(id);
    setPreferredGeminiModel(id);
  };

  const doScan = async () => {
    setScanning(true);
    setStatus(null);
    try {
      const list = await scanServerGeminiModels();
      setModels(list);
      if (!list.some((m) => m.id === model)) pickModel('auto');
      const live = list.filter((m) => m.badge === 'API Live').length;
      setStatus({
        kind: 'info',
        text: `Đã quét trực tiếp từ API: ${list.length} model khả dụng${live ? ` (có ${live} model mới từ API Live)` : ''}.`,
      });
    } catch (e) {
      setStatus({ kind: 'err', text: e instanceof Error ? e.message : 'Quét model thất bại.' });
    } finally {
      setScanning(false);
    }
  };

  const doTranslate = async () => {
    setBusy(true);
    setStatus({
      kind: 'info',
      text: 'Đang dịch lại trên máy chủ… thường mất khoảng 30–90 giây, đừng đóng trang nhé.',
    });
    try {
      const r = await retranslateChapterOnServer({ novelKey, chapterNumber, model, title });
      onDone(r.content, r.title);
      setStatus({
        kind: 'ok',
        text: `Đã dịch lại bằng ${getGeminiModelLabel(r.modelUsed)} và lưu vào hệ thống — người đọc sau sẽ thấy bản dịch mới này.`,
      });
    } catch (e) {
      setStatus({ kind: 'err', text: e instanceof Error ? e.message : 'Dịch lại thất bại.' });
    } finally {
      setBusy(false);
    }
  };

  const chipCls =
    'cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold transition hover:opacity-80';
  const chipStyle = {
    borderColor: 'var(--border)',
    background: 'var(--card-bg)',
    color: 'var(--muted)',
  } as const;

  if (!open) {
    return (
      <div className="mb-4 flex justify-end" data-no-chrome-toggle>
        <button type="button" onClick={() => setOpen(true)} className={chipCls} style={chipStyle} title="Dịch lại chương này bằng Gemini trên máy chủ">
          🌐 Dịch lại
        </button>
      </div>
    );
  }

  const selected = models.find((m) => m.id === model);

  return (
    <div
      className="mb-5 rounded-2xl border p-4"
      style={{ borderColor: 'var(--border)', background: 'var(--page-bg)' }}
      data-no-chrome-toggle
    >
      <div className="mb-2 flex items-center justify-between gap-3">
        <p className="text-sm font-bold" style={{ color: 'var(--ink)' }}>
          🌐 Dịch lại chương {chapterNumber}
        </p>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="cursor-pointer rounded-lg px-2 py-0.5 text-sm transition hover:opacity-70"
          style={{ color: 'var(--muted)' }}
          title="Đóng"
        >
          ✕
        </button>
      </div>

      {!userId ? (
        <p className="text-sm" style={{ color: 'var(--muted)' }}>
          Bạn cần{' '}
          <Link to="/auth" className="font-semibold underline" style={{ color: 'var(--brand)' }}>
            đăng nhập
          </Link>{' '}
          để dịch lại chương. Bản dịch mới sẽ được lưu vào hệ thống cho mọi người cùng đọc.
        </p>
      ) : (
        <>
          <label className="mb-1 block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
            Model Gemini (dịch bằng API key trên máy chủ)
          </label>
          <div className="flex flex-wrap items-stretch gap-2">
            <select
              value={model}
              onChange={(e) => pickModel(e.target.value)}
              disabled={busy || scanning}
              className="min-w-0 flex-1 cursor-pointer rounded-lg border px-2.5 py-2 text-sm outline-none"
              style={{ borderColor: 'var(--border)', background: 'var(--card-bg)', color: 'var(--ink)' }}
            >
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} · {m.badge}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void doScan()}
              disabled={busy || scanning}
              className="cursor-pointer rounded-lg border px-3 py-2 text-xs font-semibold transition hover:opacity-80 disabled:opacity-50"
              style={{ borderColor: 'var(--border)', background: 'var(--card-bg)', color: 'var(--ink)' }}
              title="Quét danh sách model trực tiếp từ Gemini API bằng key trên máy chủ"
            >
              {scanning ? 'Đang quét…' : '🔄 Quét model từ API'}
            </button>
          </div>
          {selected?.desc && (
            <p className="mt-1.5 text-xs" style={{ color: 'var(--muted)' }}>
              {selected.desc}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void doTranslate()}
              disabled={busy || scanning}
              className="cursor-pointer rounded-lg px-4 py-2 text-sm font-semibold transition hover:opacity-85 disabled:opacity-50"
              style={{ background: 'var(--ink)', color: 'var(--page-bg)' }}
            >
              {busy ? 'Đang dịch…' : 'Dịch lại ngay'}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              disabled={busy}
              className="cursor-pointer rounded-lg border px-4 py-2 text-sm font-semibold transition hover:opacity-80 disabled:opacity-50"
              style={{ borderColor: 'var(--border)', background: 'var(--card-bg)', color: 'var(--ink)' }}
            >
              Đóng
            </button>
          </div>
        </>
      )}

      {status && (
        <p
          className="mt-3 text-sm"
          style={{
            color:
              status.kind === 'err'
                ? '#dc2626'
                : status.kind === 'ok'
                  ? '#16a34a'
                  : 'var(--muted)',
          }}
        >
          {status.kind === 'ok' ? '✅ ' : status.kind === 'err' ? '❌ ' : '⏳ '}
          {status.text}
        </p>
      )}
    </div>
  );
}

export default function ReaderView({ source, novel, chapters, startChapter, userId }: Props) {
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);
  const [fontSize, setFontSize] = useState<number>(() => {
    try {
      return Number(localStorage.getItem('mt-reader-size')) || 18;
    } catch {
      return 18;
    }
  });
  const sentinelRef = useRef<HTMLDivElement>(null);
  const loadingRef = useRef(false);
  loadingRef.current = loading;
  const startedRef = useRef(false);

  const { toggle: toggleChrome, setHidden: setChromeHidden } = useChrome();
  const { template } = useTemplate();
  const tapRef = useRef<{ x: number; y: number; t: number } | null>(null);
  const [showHint, setShowHint] = useState(true);

  useEffect(() => {
    return () => setChromeHidden(false);
  }, [setChromeHidden]);

  useEffect(() => {
    const id = setTimeout(() => setShowHint(false), 5000);
    return () => clearTimeout(id);
  }, []);

  const changeFontSize = (delta: number) => {
    setFontSize((s) => {
      const next = Math.min(26, Math.max(15, s + delta));
      try {
        localStorage.setItem('mt-reader-size', String(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const onPointerDown = (e: React.PointerEvent) => {
    tapRef.current = { x: e.clientX, y: e.clientY, t: Date.now() };
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const start = tapRef.current;
    tapRef.current = null;
    if (!start) return;
    const dx = Math.abs(e.clientX - start.x);
    const dy = Math.abs(e.clientY - start.y);
    const dt = Date.now() - start.t;
    if (dx > 12 || dy > 12 || dt > 350) return;
    const el = e.target as HTMLElement | null;
    if (el?.closest('a, button, input, select, textarea, [role="button"], [data-no-chrome-toggle]')) return;
    setShowHint(false);
    toggleChrome();
  };

  const saveProgress = useCallback(
    async (chapterNum: number) => {
      if (!userId) return;
      try {
        const supabase = getSupabase();
        await supabase.from('reading_progress').upsert(
          {
            user_id: userId,
            source_id: source.id,
            novel_id: novel.id,
            chapter: chapterNum,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'user_id,source_id,novel_id' },
        );
        void bumpStat(userId, 'read_chapters', 1);
        const h = new Date().getHours();
        if (h >= 0 && h < 5) void bumpStat(userId, 'night_reads', 1);
        try {
          const { count } = await supabase
            .from('reading_progress')
            .select('novel_id', { count: 'exact', head: true })
            .eq('user_id', userId);
          if (count != null) void bumpStat(userId, 'novels_read', count, 'set');
        } catch {
          /* ignore */
        }
      } catch {
        /* ignore */
      }
    },
    [userId, source.id, novel.id],
  );

  const loadChapter = useCallback(
    async (num: number) => {
      setLoading(true);
      setError(null);
      try {
        let content: string;
        let dbTitle: string | undefined;
        try {
          const synced = await getSyncedChapter(`${source.id}:${novel.id}`, num);
          if (synced) {
            content = synced.content;
            dbTitle = synced.title?.trim() || undefined;
          } else {
            content = await fetchChapterContent(source, novel.id, num);
          }
        } catch {
          content = await fetchChapterContent(source, novel.id, num);
        }
        const meta = chapters.find((c) => c.number === num);
        setBlocks((prev) => {
          if (prev.some((b) => b.num === num)) return prev;
          return [...prev, { num, title: dbTitle ?? meta?.title ?? `Chương ${num}`, content }].sort(
            (a, b) => a.num - b.num,
          );
        });
        void saveProgress(num);
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Tải chương thất bại.';
        if (/\b404\b/.test(msg)) {
          setEnded(true);
          setError(null);
        } else {
          setError(msg);
        }
      } finally {
        setLoading(false);
      }
    },
    [source, novel.id, chapters, saveProgress],
  );

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void loadChapter(startChapter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lastNum = blocks.length ? Math.max(...blocks.map((b) => b.num)) : startChapter - 1;
  const nextNum: number | null = (() => {
    if (ended) return null;
    const nx = chapters
      .filter((c) => c.number > lastNum)
      .sort((a, b) => a.number - b.number)[0];
    return nx ? nx.number : null;
  })();

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || nextNum === null) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && !loadingRef.current) {
          void loadChapter(nextNum);
        }
      },
      { rootMargin: '800px' },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [nextNum, loadChapter]);

  const isCoPhong = template === 'co-phong';
  const isSwiss = template === 'toi-gian';

  return (
    <article
      className="relative mx-auto max-w-3xl px-4 py-6 sm:px-6"
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
    >
      {showHint && (
        <div className="pointer-events-none sticky top-3 z-10 mb-3 flex justify-center">
          <span
            className="rounded-full px-4 py-1.5 text-xs font-semibold shadow-lg backdrop-blur"
            style={{ background: 'var(--ink)', color: 'var(--page-bg)' }}
          >
            Chạm vào giữa màn hình để ẩn/hiện thanh điều hướng
          </span>
        </div>
      )}

      {/* Thanh tùy chỉnh cỡ chữ */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b pb-4" style={{ borderColor: 'var(--border)' }}>
        <div>
          <h1 className="font-display text-xl font-bold sm:text-2xl" style={{ color: 'var(--ink)' }}>
            {novel.title}
          </h1>
          {novel.author && (
            <p className="text-xs" style={{ color: 'var(--muted)' }}>
              Tác giả: {novel.author}
            </p>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => changeFontSize(-1)}
            className="cursor-pointer rounded-lg border px-2.5 py-1 text-xs font-bold transition hover:opacity-80"
            style={{ borderColor: 'var(--border)', background: 'var(--card-bg)', color: 'var(--ink)' }}
            title="Giảm cỡ chữ"
          >
            A-
          </button>
          <span className="px-1.5 text-xs font-semibold" style={{ color: 'var(--muted)' }}>
            {fontSize}px
          </span>
          <button
            type="button"
            onClick={() => changeFontSize(1)}
            className="cursor-pointer rounded-lg border px-2.5 py-1 text-xs font-bold transition hover:opacity-80"
            style={{ borderColor: 'var(--border)', background: 'var(--card-bg)', color: 'var(--ink)' }}
            title="Tăng cỡ chữ"
          >
            A+
          </button>
        </div>
      </div>

      <div className="space-y-12">
        {blocks.map((b) => (
          <section
            key={b.num}
            className={`animate-fade-up ${
              isCoPhong
                ? 'cophong-frame p-6 sm:p-10'
                : isSwiss
                  ? 'border p-6 sm:p-10'
                  : 'rounded-3xl border p-6 shadow-sm sm:p-10'
            }`}
            style={{
              borderColor: 'var(--border)',
              background: 'var(--card-bg)',
            }}
          >
            <div className="mb-6 flex items-center gap-3">
              <span className="h-px flex-1" style={{ background: 'var(--border)' }} />
              <h2
                className="font-display text-center text-lg font-bold sm:text-2xl"
                style={{ color: 'var(--brand)' }}
              >
                {b.title}
              </h2>
              <span className="h-px flex-1" style={{ background: 'var(--border)' }} />
            </div>
            <RetranslateBox
              novelKey={`${source.id}:${novel.id}`}
              chapterNumber={b.num}
              title={b.title}
              userId={userId}
              onDone={(content, newTitle) =>
                setBlocks((prev) =>
                  prev.map((x) =>
                    x.num === b.num ? { ...x, content, title: newTitle || x.title } : x,
                  ),
                )
              }
            />
            <div
              className="chapter-content"
              style={{ fontSize: `${fontSize}px`, color: 'var(--ink)' }}
            >
              {b.content ? (
                <ContentBody text={b.content} />
              ) : (
                <p className="italic" style={{ color: 'var(--muted)' }}>
                  (Chương này chưa có nội dung.)
                </p>
              )}
            </div>
          </section>
        ))}
      </div>

      {error && (
        <div className="mt-6 rounded-xl border border-red-300 bg-red-50 p-4 text-center text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          {error}{' '}
          <button onClick={() => nextNum !== null && loadChapter(nextNum)} className="underline">
            Thử lại
          </button>
        </div>
      )}

      <div ref={sentinelRef} className="py-10 text-center">
        {loading && (
          <p className="text-sm font-medium" style={{ color: 'var(--muted)' }}>
            Đang nối chương tiếp theo...
          </p>
        )}
        {!loading && (ended || nextNum === null) && blocks.length > 0 && (
          <p className="text-sm italic" style={{ color: 'var(--muted)' }}>
            — Đã tới chương mới nhất —
          </p>
        )}
        {!loading && ended && blocks.length === 0 && !error && (
          <p className="text-sm italic" style={{ color: 'var(--muted)' }}>
            Nguồn dữ liệu chưa có nội dung chương này.
          </p>
        )}
      </div>
    </article>
  );
}
