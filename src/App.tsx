import { HashRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Suspense, lazy } from 'react';
import type { ReactNode } from 'react';
import { ThemeProvider } from './context/ThemeContext';
import { TemplateProvider } from './context/TemplateContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ChromeProvider } from './context/ChromeContext';
import { isSupabaseConfigured } from './lib/supabase';
import Navbar from './components/Navbar';
import BottomTabBar from './components/BottomTabBar';
import { PresenceBootstrap } from './components/OnlineUsers';
import ToastHost from './components/ToastHost';
import HeavenlyAnnouncement from './components/HeavenlyAnnouncement';
import Home from './pages/Home';
import NovelDetail from './pages/NovelDetail';
import Reader from './pages/Reader';

// Trang ít dùng tải theo nhu cầu để gói JS trang chủ/đọc truyện nhẹ hơn
const Bookshelf = lazy(() => import('./pages/Bookshelf'));
const Profile = lazy(() => import('./pages/Profile'));
const Inventory = lazy(() => import('./components/Inventory'));
const Treasury = lazy(() => import('./components/Treasury'));
const Leaderboard = lazy(() => import('./components/Leaderboard'));
const UserProfile = lazy(() => import('./pages/UserProfile'));
const Search = lazy(() => import('./pages/Search'));
const Genres = lazy(() => import('./pages/Genres'));
const Admin = lazy(() => import('./pages/Admin'));
const Auth = lazy(() => import('./pages/Auth'));

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <p className="py-16 text-center text-stone-500">Đang tải...</p>;
  if (!user) return <Navigate to="/auth" replace />;
  return <>{children}</>;
}

function RequireAdmin({ children }: { children: ReactNode }) {
  const { user, isAdmin, loading } = useAuth();
  if (loading) return <p className="py-16 text-center text-stone-500">Đang tải...</p>;
  if (!user) return <Navigate to="/auth" replace />;
  if (!isAdmin) return <p className="py-16 text-center text-lg">⛔ Khu vực chỉ dành cho quản trị viên.</p>;
  return <>{children}</>;
}

function NotConfigured() {
  return (
    <div className="mx-auto max-w-xl px-4 py-16 text-center">
      <h1 className="font-display text-2xl font-bold">📚 Mê Truyện</h1>
      <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-6 text-left text-sm leading-relaxed">
        <p className="font-bold">⚠️ Chưa cấu hình Supabase</p>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>
            Copy <code>.env.example</code> thành <code>.env</code>
          </li>
          <li>
            Điền <code>VITE_SUPABASE_URL</code> và <code>VITE_SUPABASE_ANON_KEY</code> (lấy ở
            Supabase Dashboard → Project Settings → API)
          </li>
          <li>
            Chạy <code>npm run dev</code> lại
          </li>
        </ol>
        <p className="mt-2">Chi tiết xem file README.md (mục 1–2).</p>
      </div>
    </div>
  );
}

export default function App() {
  if (!isSupabaseConfigured) {
    return (
      <ThemeProvider>
        <NotConfigured />
      </ThemeProvider>
    );
  }
  return (
    <ThemeProvider>
      <TemplateProvider>
        <ChromeProvider>
        <AuthProvider>
          <HashRouter>
            <div
              className="flex min-h-screen flex-col"
              style={{ background: 'var(--page-bg)', color: 'var(--ink)' }}
            >
              <Navbar />
              <main className="flex-1">
                <Suspense fallback={<p className="py-16 text-center text-stone-500">Đang tải...</p>}>
                <Routes>
                  <Route path="/" element={<Home />} />
                  <Route path="/novel/:sourceId/:novelId" element={<NovelDetail />} />
                <Route path="/read/:sourceId/:novelId/:chapter" element={<Reader />} />
                <Route path="/auth" element={<Auth />} />
                <Route path="/leaderboard" element={<Leaderboard />} />
                <Route path="/user/:userId" element={<UserProfile />} />
                <Route path="/search" element={<Search />} />
                <Route path="/genres" element={<Genres />} />
                <Route
                  path="/bookshelf"
                  element={
                    <RequireAuth>
                      <Bookshelf />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/profile"
                  element={
                    <RequireAuth>
                      <Profile />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/inventory"
                  element={
                    <RequireAuth>
                      <Inventory />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/treasury"
                  element={
                    <RequireAuth>
                      <Treasury />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/admin"
                  element={
                    <RequireAdmin>
                      <Admin />
                    </RequireAdmin>
                  }
                />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
                </Suspense>
            </main>
            <footer
              className="border-t py-6 text-center text-xs"
              style={{
                borderColor: 'var(--border, rgba(120,113,108,0.18))',
                color: 'var(--muted)',
              }}
            >
              Mê Truyện — Thư các tu tiên • Đọc truyện tích lũy tu vi
            </footer>
            <BottomTabBar />
            <PresenceBootstrap />
            <ToastHost />
            <HeavenlyAnnouncement />
          </div>
        </HashRouter>
        </AuthProvider>
        </ChromeProvider>
      </TemplateProvider>
    </ThemeProvider>
  );
}
