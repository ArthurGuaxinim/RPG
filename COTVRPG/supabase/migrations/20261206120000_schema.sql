-- ============================================================================
-- COTVRPG — Esquema Postgres (migração do backend .NET/SQLite para Supabase)
-- Fase 0: tabelas, chaves, índices.
--
-- Mapeamento em relação ao modelo EF Core original:
--   * User            -> profiles (PK = auth.users.id). E-mail e senha ficam em
--                        auth.users (Supabase Auth). PasswordHash NÃO é migrado.
--   * Session         -> REMOVIDO (Supabase Auth cuida de sessões/JWT).
--   * PasswordResetToken -> REMOVIDO (fluxo de reset é do Supabase Auth).
--   * CampaignRollDetails -> coluna jsonb `roll_details` em campaign_messages.
--   Demais entidades viram tabelas snake_case abaixo.
-- ============================================================================

-- gen_random_uuid() é nativo no Postgres 13+ (Supabase). Garantia extra:
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- profiles  (substitui User)
-- ---------------------------------------------------------------------------
create table public.profiles (
    id            uuid primary key references auth.users (id) on delete cascade,
    username      text not null,
    display_name  text not null default '',
    avatar_url    text,
    account_state text not null default 'active',
    created_at    timestamptz not null default now(),
    updated_at    timestamptz not null default now(),
    constraint profiles_username_len check (char_length(username) between 1 and 32),
    constraint profiles_display_name_len check (char_length(display_name) <= 64)
);
create unique index profiles_username_key on public.profiles (lower(username));

-- ---------------------------------------------------------------------------
-- user_preferences
-- ---------------------------------------------------------------------------
create table public.user_preferences (
    user_id               uuid primary key references public.profiles (id) on delete cascade,
    theme                 text not null default 'dark',
    language              text not null default 'pt-BR',
    notifications_enabled boolean not null default true,
    updated_at            timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- campaigns
-- ---------------------------------------------------------------------------
create table public.campaigns (
    id          uuid primary key default gen_random_uuid(),
    name        text not null,
    description text not null default '',
    system_name text not null default '',
    cover_url   text,
    owner_id    uuid not null references public.profiles (id) on delete restrict,
    privacy     text not null default 'private',
    status      text not null default 'active',
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now(),
    ended_at    timestamptz,
    constraint campaigns_name_len check (char_length(name) between 1 and 100)
);
create index campaigns_owner_idx on public.campaigns (owner_id);

-- ---------------------------------------------------------------------------
-- campaign_members  (PK composta)
-- ---------------------------------------------------------------------------
create table public.campaign_members (
    campaign_id      uuid not null references public.campaigns (id) on delete cascade,
    user_id          uuid not null references public.profiles (id) on delete cascade,
    role             text not null default 'player',   -- 'owner' | 'player'
    status           text not null default 'active',
    favorite         boolean not null default false,
    joined_at        timestamptz not null default now(),
    last_accessed_at timestamptz,
    primary key (campaign_id, user_id)
);
create index campaign_members_user_idx on public.campaign_members (user_id);

-- ---------------------------------------------------------------------------
-- campaign_invites
-- ---------------------------------------------------------------------------
create table public.campaign_invites (
    id            uuid primary key default gen_random_uuid(),
    campaign_id   uuid not null references public.campaigns (id) on delete cascade,
    invited_by_id uuid not null references public.profiles (id) on delete restrict,
    recipient_id  uuid references public.profiles (id) on delete cascade,
    code_hash     text not null,
    status        text not null default 'pending',
    created_at    timestamptz not null default now(),
    expires_at    timestamptz not null default (now() + interval '7 days'),
    resolved_at   timestamptz
);
create unique index campaign_invites_code_hash_key on public.campaign_invites (code_hash);
create index campaign_invites_campaign_idx on public.campaign_invites (campaign_id);
create index campaign_invites_recipient_idx on public.campaign_invites (recipient_id);

-- ---------------------------------------------------------------------------
-- friendships
-- ---------------------------------------------------------------------------
create table public.friendships (
    id           uuid primary key default gen_random_uuid(),
    requester_id uuid not null references public.profiles (id) on delete restrict,
    recipient_id uuid not null references public.profiles (id) on delete restrict,
    status       text not null default 'pending',
    created_at   timestamptz not null default now(),
    accepted_at  timestamptz,
    constraint friendships_pair_key unique (requester_id, recipient_id),
    constraint friendships_no_self check (requester_id <> recipient_id)
);

-- ---------------------------------------------------------------------------
-- platform_notifications
-- ---------------------------------------------------------------------------
create table public.platform_notifications (
    id             uuid primary key default gen_random_uuid(),
    recipient_id   uuid not null references public.profiles (id) on delete cascade,
    type           text not null default '',
    title          text not null default '',
    message        text not null default '',
    reference_type text,
    reference_id   text,
    is_read        boolean not null default false,
    created_at     timestamptz not null default now()
);
create index platform_notifications_recipient_idx
    on public.platform_notifications (recipient_id, is_read, created_at);

-- ---------------------------------------------------------------------------
-- campaign_messages  (chat + resultado de rolagem em roll_details jsonb)
-- ---------------------------------------------------------------------------
create table public.campaign_messages (
    id           uuid primary key default gen_random_uuid(),
    campaign_id  uuid not null references public.campaigns (id) on delete cascade,
    author_id    uuid not null references public.profiles (id) on delete restrict,
    content      text not null default '',
    roll_details jsonb,
    message_type text not null default 'chat',
    created_at   timestamptz not null default now(),
    edited_at    timestamptz,
    is_deleted   boolean not null default false,
    constraint campaign_messages_content_len check (char_length(content) <= 2000)
);
create index campaign_messages_campaign_idx on public.campaign_messages (campaign_id, created_at);

-- ---------------------------------------------------------------------------
-- campaign_maps
-- ---------------------------------------------------------------------------
create table public.campaign_maps (
    id               uuid primary key default gen_random_uuid(),
    campaign_id      uuid not null references public.campaigns (id) on delete cascade,
    name             text not null default '',
    description      text,
    width            integer not null default 3000,
    height           integer not null default 2000,
    image_url        text,
    unit             text not null default 'm',
    scale_size       double precision not null default 1.5,
    grid_size        integer not null default 50,
    grid_enabled     boolean not null default true,
    grid_color       text not null default '#8f98aa',
    grid_opacity     double precision not null default 0.55,
    grid_thickness   double precision not null default 1,
    grid_offset_x    integer not null default 0,
    grid_offset_y    integer not null default 0,
    background_color text not null default '#171b28',
    fog_enabled      boolean not null default false,
    created_at       timestamptz not null default now(),
    updated_at       timestamptz not null default now()
);
create index campaign_maps_campaign_idx on public.campaign_maps (campaign_id, updated_at);

-- ---------------------------------------------------------------------------
-- map_cameras  (viewport por usuário, PK composta)
-- ---------------------------------------------------------------------------
create table public.map_cameras (
    map_id     uuid not null references public.campaign_maps (id) on delete cascade,
    user_id    uuid not null references public.profiles (id) on delete cascade,
    camera_x   double precision not null default 0,
    camera_y   double precision not null default 0,
    zoom       double precision not null default 1,
    updated_at timestamptz not null default now(),
    primary key (map_id, user_id)
);

-- ---------------------------------------------------------------------------
-- campaign_token_assets  (imagens de token; bytes vão para o Storage)
-- ---------------------------------------------------------------------------
create table public.campaign_token_assets (
    id           uuid primary key default gen_random_uuid(),
    campaign_id  uuid not null references public.campaigns (id) on delete cascade,
    sha256       text not null,
    file_name    text not null default '',
    image_url    text not null default '',
    content_type text not null default '',
    width        integer not null default 0,
    height       integer not null default 0,
    length       bigint not null default 0,
    created_at   timestamptz not null default now(),
    constraint campaign_token_assets_sha_key unique (campaign_id, sha256)
);

-- ---------------------------------------------------------------------------
-- map_tokens
-- ---------------------------------------------------------------------------
create table public.map_tokens (
    id                 uuid primary key default gen_random_uuid(),
    campaign_id        uuid not null references public.campaigns (id) on delete cascade,
    map_id             uuid not null references public.campaign_maps (id) on delete cascade,
    asset_id           uuid not null references public.campaign_token_assets (id) on delete cascade,
    name               text not null default '',
    type               text not null default 'decorative',
    x                  double precision not null default 0,
    y                  double precision not null default 0,
    size               double precision not null default 50,
    rotation           double precision not null default 0,
    locked             boolean not null default false,
    visible            boolean not null default true,
    owner_user_id      uuid references public.profiles (id) on delete set null,
    controller_user_id uuid references public.profiles (id) on delete set null,
    vision_enabled     boolean not null default false,
    vision_range       double precision not null default 0,
    version            integer not null default 1,
    created_at         timestamptz not null default now(),
    updated_at         timestamptz not null default now()
);
create index map_tokens_map_idx on public.map_tokens (campaign_id, map_id, updated_at);

-- ---------------------------------------------------------------------------
-- campaign_schedule_events
-- ---------------------------------------------------------------------------
create table public.campaign_schedule_events (
    id          uuid primary key default gen_random_uuid(),
    campaign_id uuid not null references public.campaigns (id) on delete cascade,
    title       text not null default '',
    starts_at   timestamptz not null,
    ends_at     timestamptz,
    description text,
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now()
);
create index campaign_schedule_events_idx on public.campaign_schedule_events (campaign_id, starts_at);

-- ---------------------------------------------------------------------------
-- map_lights
-- ---------------------------------------------------------------------------
create table public.map_lights (
    id          uuid primary key default gen_random_uuid(),
    campaign_id uuid not null references public.campaigns (id) on delete cascade,
    map_id      uuid not null references public.campaign_maps (id) on delete cascade,
    x           double precision not null default 0,
    y           double precision not null default 0,
    radius      double precision not null default 300,
    intensity   double precision not null default 1,
    color       text not null default '#ffcc88',
    opacity     double precision not null default 0.65,
    type        text not null default 'normal',
    enabled     boolean not null default true,
    version     integer not null default 1,
    updated_at  timestamptz not null default now()
);
create index map_lights_map_idx on public.map_lights (campaign_id, map_id, updated_at);

-- ---------------------------------------------------------------------------
-- map_walls
-- ---------------------------------------------------------------------------
create table public.map_walls (
    id            uuid primary key default gen_random_uuid(),
    campaign_id   uuid not null references public.campaigns (id) on delete cascade,
    map_id        uuid not null references public.campaign_maps (id) on delete cascade,
    x1            double precision not null default 0,
    y1            double precision not null default 0,
    x2            double precision not null default 0,
    y2            double precision not null default 0,
    thickness     double precision not null default 8,
    blocks_vision boolean not null default true,
    blocks_light  boolean not null default true,
    version       integer not null default 1,
    updated_at    timestamptz not null default now()
);
create index map_walls_map_idx on public.map_walls (campaign_id, map_id, updated_at);

-- ---------------------------------------------------------------------------
-- map_fog_areas
-- ---------------------------------------------------------------------------
create table public.map_fog_areas (
    id          uuid primary key default gen_random_uuid(),
    campaign_id uuid not null references public.campaigns (id) on delete cascade,
    map_id      uuid not null references public.campaign_maps (id) on delete cascade,
    mode        text not null default 'revealed',
    x           double precision not null default 0,
    y           double precision not null default 0,
    radius      double precision not null default 200,
    version     integer not null default 1,
    updated_at  timestamptz not null default now()
);
create index map_fog_areas_map_idx on public.map_fog_areas (campaign_id, map_id, updated_at);

-- ---------------------------------------------------------------------------
-- character_sheet_templates
-- ---------------------------------------------------------------------------
create table public.character_sheet_templates (
    id            uuid primary key default gen_random_uuid(),
    name          text not null default '',
    system_name   text not null default '',
    description   text not null default '',
    is_built_in   boolean not null default false,
    sections_json jsonb not null default '[]'::jsonb,
    created_at    timestamptz not null default now(),
    updated_at    timestamptz not null default now()
);
create index character_sheet_templates_idx on public.character_sheet_templates (system_name, name);

-- ---------------------------------------------------------------------------
-- character_sheets
-- ---------------------------------------------------------------------------
create table public.character_sheets (
    id            uuid primary key default gen_random_uuid(),
    campaign_id   uuid not null references public.campaigns (id) on delete cascade,
    owner_user_id uuid not null references public.profiles (id) on delete cascade,
    template_id   uuid references public.character_sheet_templates (id) on delete set null,
    name          text not null default '',
    description   text not null default '',
    portrait_url  text,
    data_json     jsonb not null default '{}'::jsonb,
    created_at    timestamptz not null default now(),
    updated_at    timestamptz not null default now()
);
create index character_sheets_idx on public.character_sheets (campaign_id, owner_user_id, updated_at);
