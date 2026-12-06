-- ============================================================================
-- COTVRPG — Row Level Security (RLS)
-- Fase 0: baseline de segurança. Autorização fina por endpoint será ajustada
-- quando cada grupo de endpoints for portado (Fases 1-5).
--
-- Papéis: o "mestre/GM" é o membro com role='owner' (ou campaigns.owner_id).
-- Jogadores têm role='player'.
--
-- Funções auxiliares são SECURITY DEFINER para quebrar a recursão de RLS
-- (campaigns <-> campaign_members se referenciariam mutuamente).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Funções auxiliares (ignoram RLS por serem SECURITY DEFINER)
-- ---------------------------------------------------------------------------
create or replace function public.is_campaign_member(cid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (
        select 1 from public.campaign_members m
        where m.campaign_id = cid and m.user_id = auth.uid() and m.status = 'active'
    ) or exists (
        select 1 from public.campaigns c
        where c.id = cid and c.owner_id = auth.uid()
    );
$$;

create or replace function public.is_campaign_owner(cid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (
        select 1 from public.campaigns c
        where c.id = cid and c.owner_id = auth.uid()
    ) or exists (
        select 1 from public.campaign_members m
        where m.campaign_id = cid and m.user_id = auth.uid()
          and m.role = 'owner' and m.status = 'active'
    );
$$;

-- Resolve a campanha a partir de um mapa, depois reaproveita as funções acima.
create or replace function public.is_map_member(mid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select public.is_campaign_member(
        (select campaign_id from public.campaign_maps where id = mid)
    );
$$;

create or replace function public.is_map_owner(mid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select public.is_campaign_owner(
        (select campaign_id from public.campaign_maps where id = mid)
    );
$$;

-- ---------------------------------------------------------------------------
-- Habilita RLS em todas as tabelas
-- ---------------------------------------------------------------------------
alter table public.profiles                  enable row level security;
alter table public.user_preferences          enable row level security;
alter table public.campaigns                 enable row level security;
alter table public.campaign_members          enable row level security;
alter table public.campaign_invites          enable row level security;
alter table public.friendships               enable row level security;
alter table public.platform_notifications    enable row level security;
alter table public.campaign_messages         enable row level security;
alter table public.campaign_maps             enable row level security;
alter table public.map_cameras               enable row level security;
alter table public.campaign_token_assets     enable row level security;
alter table public.map_tokens                enable row level security;
alter table public.campaign_schedule_events  enable row level security;
alter table public.map_lights                enable row level security;
alter table public.map_walls                 enable row level security;
alter table public.map_fog_areas             enable row level security;
alter table public.character_sheet_templates enable row level security;
alter table public.character_sheets          enable row level security;

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------
create policy profiles_select on public.profiles
    for select to authenticated using (true);
create policy profiles_insert_self on public.profiles
    for insert to authenticated with check (id = auth.uid());
create policy profiles_update_self on public.profiles
    for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- ---------------------------------------------------------------------------
-- user_preferences
-- ---------------------------------------------------------------------------
create policy user_preferences_all_self on public.user_preferences
    for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- campaigns
-- ---------------------------------------------------------------------------
create policy campaigns_select on public.campaigns
    for select to authenticated using (privacy = 'public' or public.is_campaign_member(id));
create policy campaigns_insert_owner on public.campaigns
    for insert to authenticated with check (owner_id = auth.uid());
create policy campaigns_update_owner on public.campaigns
    for update to authenticated using (public.is_campaign_owner(id)) with check (public.is_campaign_owner(id));
create policy campaigns_delete_owner on public.campaigns
    for delete to authenticated using (public.is_campaign_owner(id));

-- ---------------------------------------------------------------------------
-- campaign_members
-- ---------------------------------------------------------------------------
create policy campaign_members_select on public.campaign_members
    for select to authenticated using (public.is_campaign_member(campaign_id));
-- Dono gerencia membros; um usuário pode atualizar a própria linha (favorito/último acesso).
create policy campaign_members_insert_owner on public.campaign_members
    for insert to authenticated with check (public.is_campaign_owner(campaign_id) or user_id = auth.uid());
create policy campaign_members_update on public.campaign_members
    for update to authenticated
    using (public.is_campaign_owner(campaign_id) or user_id = auth.uid())
    with check (public.is_campaign_owner(campaign_id) or user_id = auth.uid());
create policy campaign_members_delete on public.campaign_members
    for delete to authenticated
    using (public.is_campaign_owner(campaign_id) or user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- campaign_invites
-- ---------------------------------------------------------------------------
create policy campaign_invites_select on public.campaign_invites
    for select to authenticated
    using (public.is_campaign_owner(campaign_id) or recipient_id = auth.uid());
create policy campaign_invites_insert_owner on public.campaign_invites
    for insert to authenticated with check (public.is_campaign_owner(campaign_id));
create policy campaign_invites_update on public.campaign_invites
    for update to authenticated
    using (public.is_campaign_owner(campaign_id) or recipient_id = auth.uid())
    with check (public.is_campaign_owner(campaign_id) or recipient_id = auth.uid());

-- ---------------------------------------------------------------------------
-- friendships
-- ---------------------------------------------------------------------------
create policy friendships_select on public.friendships
    for select to authenticated using (requester_id = auth.uid() or recipient_id = auth.uid());
create policy friendships_insert on public.friendships
    for insert to authenticated with check (requester_id = auth.uid());
create policy friendships_update on public.friendships
    for update to authenticated
    using (requester_id = auth.uid() or recipient_id = auth.uid())
    with check (requester_id = auth.uid() or recipient_id = auth.uid());
create policy friendships_delete on public.friendships
    for delete to authenticated using (requester_id = auth.uid() or recipient_id = auth.uid());

-- ---------------------------------------------------------------------------
-- platform_notifications  (apenas o destinatário lê/marca; criação via servidor)
-- ---------------------------------------------------------------------------
create policy platform_notifications_select on public.platform_notifications
    for select to authenticated using (recipient_id = auth.uid());
create policy platform_notifications_update on public.platform_notifications
    for update to authenticated using (recipient_id = auth.uid()) with check (recipient_id = auth.uid());
-- (Sem policy de INSERT: notificações são criadas por Edge Function / service_role.)

-- ---------------------------------------------------------------------------
-- campaign_messages  (rolagens entram por Edge Function; chat comum direto)
-- ---------------------------------------------------------------------------
create policy campaign_messages_select on public.campaign_messages
    for select to authenticated using (public.is_campaign_member(campaign_id));
create policy campaign_messages_insert on public.campaign_messages
    for insert to authenticated
    with check (author_id = auth.uid() and public.is_campaign_member(campaign_id));
create policy campaign_messages_update on public.campaign_messages
    for update to authenticated
    using (author_id = auth.uid() or public.is_campaign_owner(campaign_id))
    with check (author_id = auth.uid() or public.is_campaign_owner(campaign_id));
create policy campaign_messages_delete on public.campaign_messages
    for delete to authenticated
    using (author_id = auth.uid() or public.is_campaign_owner(campaign_id));

-- ---------------------------------------------------------------------------
-- campaign_maps  (membros leem; dono escreve)
-- ---------------------------------------------------------------------------
create policy campaign_maps_select on public.campaign_maps
    for select to authenticated using (public.is_campaign_member(campaign_id));
create policy campaign_maps_write on public.campaign_maps
    for all to authenticated
    using (public.is_campaign_owner(campaign_id))
    with check (public.is_campaign_owner(campaign_id));

-- ---------------------------------------------------------------------------
-- map_cameras  (cada usuário gerencia o próprio viewport)
-- ---------------------------------------------------------------------------
create policy map_cameras_all_self on public.map_cameras
    for all to authenticated
    using (user_id = auth.uid() and public.is_map_member(map_id))
    with check (user_id = auth.uid() and public.is_map_member(map_id));

-- ---------------------------------------------------------------------------
-- campaign_token_assets  (membros leem; dono gerencia — upload via Storage/Function)
-- ---------------------------------------------------------------------------
create policy campaign_token_assets_select on public.campaign_token_assets
    for select to authenticated using (public.is_campaign_member(campaign_id));
create policy campaign_token_assets_write on public.campaign_token_assets
    for all to authenticated
    using (public.is_campaign_owner(campaign_id))
    with check (public.is_campaign_owner(campaign_id));

-- ---------------------------------------------------------------------------
-- map_tokens  (membros leem; dono gerencia; quem controla/possui pode MOVER)
-- ---------------------------------------------------------------------------
create policy map_tokens_select on public.map_tokens
    for select to authenticated using (public.is_campaign_member(campaign_id));
create policy map_tokens_insert_owner on public.map_tokens
    for insert to authenticated with check (public.is_campaign_owner(campaign_id));
create policy map_tokens_update on public.map_tokens
    for update to authenticated
    using (public.is_campaign_owner(campaign_id)
           or controller_user_id = auth.uid() or owner_user_id = auth.uid())
    with check (public.is_campaign_owner(campaign_id)
           or controller_user_id = auth.uid() or owner_user_id = auth.uid());
create policy map_tokens_delete_owner on public.map_tokens
    for delete to authenticated using (public.is_campaign_owner(campaign_id));

-- ---------------------------------------------------------------------------
-- campaign_schedule_events  (membros leem; dono escreve)
-- ---------------------------------------------------------------------------
create policy campaign_schedule_events_select on public.campaign_schedule_events
    for select to authenticated using (public.is_campaign_member(campaign_id));
create policy campaign_schedule_events_write on public.campaign_schedule_events
    for all to authenticated
    using (public.is_campaign_owner(campaign_id))
    with check (public.is_campaign_owner(campaign_id));

-- ---------------------------------------------------------------------------
-- map_lights / map_walls / map_fog_areas  (membros leem; dono escreve)
-- ---------------------------------------------------------------------------
create policy map_lights_select on public.map_lights
    for select to authenticated using (public.is_campaign_member(campaign_id));
create policy map_lights_write on public.map_lights
    for all to authenticated
    using (public.is_campaign_owner(campaign_id)) with check (public.is_campaign_owner(campaign_id));

create policy map_walls_select on public.map_walls
    for select to authenticated using (public.is_campaign_member(campaign_id));
create policy map_walls_write on public.map_walls
    for all to authenticated
    using (public.is_campaign_owner(campaign_id)) with check (public.is_campaign_owner(campaign_id));

create policy map_fog_areas_select on public.map_fog_areas
    for select to authenticated using (public.is_campaign_member(campaign_id));
create policy map_fog_areas_write on public.map_fog_areas
    for all to authenticated
    using (public.is_campaign_owner(campaign_id)) with check (public.is_campaign_owner(campaign_id));

-- ---------------------------------------------------------------------------
-- character_sheet_templates  (todos autenticados leem; escrita via servidor)
-- ---------------------------------------------------------------------------
create policy character_sheet_templates_select on public.character_sheet_templates
    for select to authenticated using (true);
-- (Sem policy de escrita: templates embutidos são semeados por migração/service_role.)

-- ---------------------------------------------------------------------------
-- character_sheets  (membros leem; dono da ficha ou mestre escreve)
-- ---------------------------------------------------------------------------
create policy character_sheets_select on public.character_sheets
    for select to authenticated using (public.is_campaign_member(campaign_id));
create policy character_sheets_insert on public.character_sheets
    for insert to authenticated
    with check (public.is_campaign_member(campaign_id)
                and (owner_user_id = auth.uid() or public.is_campaign_owner(campaign_id)));
create policy character_sheets_update on public.character_sheets
    for update to authenticated
    using (owner_user_id = auth.uid() or public.is_campaign_owner(campaign_id))
    with check (owner_user_id = auth.uid() or public.is_campaign_owner(campaign_id));
create policy character_sheets_delete on public.character_sheets
    for delete to authenticated
    using (owner_user_id = auth.uid() or public.is_campaign_owner(campaign_id));
