-- scode_config: cấu hình API dịch scode.pw (OpenAI-compatible).
-- Chạy 1 lần trong Supabase SQL Editor. Chỉ admin đọc/ghi; Edge Function
-- `scode-translate` / `retranslate-chapter` đọc bằng service role.
create table if not exists public.scode_config (
  id int primary key,
  base_url text not null default 'https://scode.pw/v1',
  api_key text not null default '',
  model text not null default 'gpt-6.1-sol',
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  constraint scode_config_single_row check (id = 1)
);
alter table public.scode_config enable row level security;
drop policy if exists scode_config_admin_all on public.scode_config;
create policy scode_config_admin_all on public.scode_config
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());
grant all on public.scode_config to authenticated;
