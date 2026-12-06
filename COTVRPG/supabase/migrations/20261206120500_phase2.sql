-- ============================================================================
-- COTVRPG — Fase 2/3: RPCs de escrita (operações que cruzam o RLS) e ajuste
-- fino das políticas de SELECT para esconder o que o jogador não pode ver
-- (tokens/luzes/paredes/névoa ocultos), replicando o backend .NET.
--
-- As RPCs são SECURITY DEFINER e usam auth.uid() (chamadas pelo cliente
-- autenticado). Elas revalidam permissões e criam notificações (que não têm
-- policy de INSERT para o cliente comum).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Helper: há um convite pendente desta campanha para o usuário atual?
-- (permite o convidado ler o nome/capa de uma campanha privada no convite)
-- ---------------------------------------------------------------------------
create or replace function public.has_pending_invite(cid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (
        select 1 from public.campaign_invites i
        where i.campaign_id = cid
          and i.recipient_id = auth.uid()
          and i.status = 'pending'
    );
$$;

drop policy if exists campaigns_select on public.campaigns;
create policy campaigns_select on public.campaigns
    for select to authenticated
    using (
        privacy = 'public'
        or public.is_campaign_member(id)
        or public.has_pending_invite(id)
    );

-- ---------------------------------------------------------------------------
-- Visibilidade de elementos de mapa: jogador só vê o que o mestre liberou.
-- ---------------------------------------------------------------------------
drop policy if exists map_tokens_select on public.map_tokens;
create policy map_tokens_select on public.map_tokens
    for select to authenticated
    using (
        public.is_campaign_owner(campaign_id)
        or (public.is_campaign_member(campaign_id) and visible)
    );

drop policy if exists map_lights_select on public.map_lights;
create policy map_lights_select on public.map_lights
    for select to authenticated
    using (
        public.is_campaign_owner(campaign_id)
        or (public.is_campaign_member(campaign_id) and enabled)
    );

-- Paredes são um detalhe estrutural: apenas o mestre as enxerga.
drop policy if exists map_walls_select on public.map_walls;
create policy map_walls_select on public.map_walls
    for select to authenticated
    using (public.is_campaign_owner(campaign_id));

drop policy if exists map_fog_areas_select on public.map_fog_areas;
create policy map_fog_areas_select on public.map_fog_areas
    for select to authenticated
    using (
        public.is_campaign_owner(campaign_id)
        or (public.is_campaign_member(campaign_id) and mode = 'revealed')
    );

-- Fichas: o GET do .NET só devolvia a própria ficha ao jogador (mestre vê
-- todas). Replicamos isso no SELECT para não vazar fichas alheias nem pelo
-- Realtime. (O resultado da rolagem aparece no chat para todos; o PV detalhado
-- fica com o dono da ficha e com o mestre.)
drop policy if exists character_sheets_select on public.character_sheets;
create policy character_sheets_select on public.character_sheets
    for select to authenticated
    using (owner_user_id = auth.uid() or public.is_campaign_owner(campaign_id));

-- Realtime de DELETE/UPDATE precisa dos valores antigos completos (map_id etc.),
-- senão o payload.old traz só a chave primária.
alter table public.map_tokens     replica identity full;
alter table public.map_lights     replica identity full;
alter table public.map_walls      replica identity full;
alter table public.map_fog_areas  replica identity full;

-- ---------------------------------------------------------------------------
-- Notificação interna (só chamada por outras RPCs SECURITY DEFINER).
-- ---------------------------------------------------------------------------
create or replace function public.notify_user(
    p_recipient_id   uuid,
    p_type           text,
    p_title          text,
    p_message        text,
    p_reference_type text default null,
    p_reference_id   uuid  default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    insert into public.platform_notifications
        (recipient_id, type, title, message, reference_type, reference_id)
    values
        (p_recipient_id, p_type, p_title, p_message, p_reference_type, p_reference_id::text);
end;
$$;
revoke all on function public.notify_user(uuid, text, text, text, text, uuid)
    from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- create_campaign: cria a campanha + membro dono atomicamente.
-- ---------------------------------------------------------------------------
create or replace function public.create_campaign(
    p_name        text,
    p_description text,
    p_system_name text,
    p_cover_url   text,
    p_privacy     text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
    v_uid  uuid := auth.uid();
    v_id   uuid;
    v_name text := btrim(coalesce(p_name, ''));
    v_sys  text := btrim(coalesce(p_system_name, ''));
    v_desc text := btrim(coalesce(p_description, ''));
begin
    if v_uid is null then raise exception 'Sessão inválida.'; end if;
    if char_length(v_name) < 3 or char_length(v_name) > 100 then
        raise exception 'O nome deve ter entre 3 e 100 caracteres.';
    end if;
    if char_length(v_desc) > 4000 then
        raise exception 'A descrição é muito longa.';
    end if;
    if char_length(v_sys) < 2 or char_length(v_sys) > 100 then
        raise exception 'Informe o sistema de RPG.';
    end if;
    if p_privacy not in ('private', 'public') then
        raise exception 'Privacidade inválida.';
    end if;

    insert into public.campaigns (name, description, system_name, cover_url, owner_id, privacy)
    values (v_name, v_desc, v_sys,
            nullif(btrim(coalesce(p_cover_url, '')), ''), v_uid, p_privacy)
    returning id into v_id;

    insert into public.campaign_members (campaign_id, user_id, role, status)
    values (v_id, v_uid, 'owner', 'active');

    return v_id;
end;
$$;
revoke all on function public.create_campaign(text, text, text, text, text)
    from public, anon;
grant execute on function public.create_campaign(text, text, text, text, text)
    to authenticated;

-- ---------------------------------------------------------------------------
-- create_campaign_invite: gera um convite (com código) e, se for a um usuário
-- específico, cria a notificação. Retorna {id, code, expiresAt}.
-- ---------------------------------------------------------------------------
create or replace function public.create_campaign_invite(
    p_campaign_id     uuid,
    p_username        text default null,
    p_expiration_days integer default 7
)
returns json
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
    v_uid       uuid := auth.uid();
    v_name      text := btrim(coalesce(p_username, ''));
    v_recipient uuid;
    v_code      text;
    v_days      integer := case when p_expiration_days between 1 and 30 then p_expiration_days else 7 end;
    v_expires   timestamptz := now() + make_interval(days => v_days);
    v_campaign  record;
    v_invite_id uuid;
begin
    select id, name, owner_id into v_campaign from public.campaigns where id = p_campaign_id;
    if v_campaign.id is null then raise exception 'Campanha não encontrada.'; end if;
    if v_campaign.owner_id <> v_uid then raise exception 'Apenas o mestre pode convidar.'; end if;

    if v_name <> '' then
        select id into v_recipient from public.profiles where lower(username) = lower(v_name);
        if v_recipient is null then raise exception 'Usuário não encontrado.'; end if;
        if v_recipient = v_uid then raise exception 'Não é possível convidar a si mesmo.'; end if;
        if exists (select 1 from public.campaign_members m
                   where m.campaign_id = p_campaign_id and m.user_id = v_recipient and m.status = 'active') then
            raise exception 'O usuário já participa da campanha.';
        end if;
        if exists (select 1 from public.campaign_invites i
                   where i.campaign_id = p_campaign_id and i.recipient_id = v_recipient
                     and i.status = 'pending' and i.expires_at > now()) then
            raise exception 'Já existe um convite pendente.';
        end if;
    end if;

    v_code := encode(extensions.gen_random_bytes(24), 'hex');
    insert into public.campaign_invites (campaign_id, invited_by_id, recipient_id, code_hash, expires_at)
    values (p_campaign_id, v_uid, v_recipient,
            encode(extensions.digest(v_code, 'sha256'), 'hex'), v_expires)
    returning id into v_invite_id;

    if v_recipient is not null then
        perform public.notify_user(v_recipient, 'campaign_invite', 'Convite para campanha',
            'Você foi convidado para participar de ' || v_campaign.name || '.',
            'campaign_invite', v_invite_id);
    end if;

    return json_build_object('id', v_invite_id, 'code', v_code, 'expiresAt', v_expires);
end;
$$;
revoke all on function public.create_campaign_invite(uuid, text, integer) from public, anon;
grant execute on function public.create_campaign_invite(uuid, text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- respond_campaign_invite: aceita/recusa um convite endereçado ao usuário.
-- ---------------------------------------------------------------------------
create or replace function public.respond_campaign_invite(
    p_invite_id uuid,
    p_action    text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
    v_uid    uuid := auth.uid();
    v_invite record;
    v_status text;
begin
    if p_action not in ('accept', 'decline') then raise exception 'Ação inválida.'; end if;
    select i.*, c.status as campaign_status, c.name as campaign_name
      into v_invite
      from public.campaign_invites i
      join public.campaigns c on c.id = i.campaign_id
     where i.id = p_invite_id;
    if v_invite.id is null then raise exception 'Convite não encontrado.'; end if;
    if v_invite.recipient_id <> v_uid then raise exception 'Este convite não é seu.'; end if;
    if v_invite.status <> 'pending' then raise exception 'Este convite já foi respondido.'; end if;
    if v_invite.expires_at <= now() then
        update public.campaign_invites set status = 'expired', resolved_at = now() where id = p_invite_id;
        raise exception 'Este convite expirou.';
    end if;
    if p_action = 'accept' and v_invite.campaign_status <> 'active' then
        raise exception 'Esta campanha não está disponível.';
    end if;

    v_status := case when p_action = 'accept' then 'accepted' else 'declined' end;
    update public.campaign_invites set status = v_status, resolved_at = now()
     where id = p_invite_id and status = 'pending';

    if p_action = 'accept' then
        insert into public.campaign_members (campaign_id, user_id, role, status, joined_at)
        values (v_invite.campaign_id, v_uid, 'player', 'active', now())
        on conflict (campaign_id, user_id)
        do update set role = 'player', status = 'active', joined_at = now();

        perform public.notify_user(v_invite.invited_by_id, 'campaign_invite_accepted',
            'Convite aceito', 'Um jogador entrou na campanha ' || v_invite.campaign_name || '.',
            'campaign', v_invite.campaign_id);
    end if;

    return v_status;
end;
$$;
revoke all on function public.respond_campaign_invite(uuid, text) from public, anon;
grant execute on function public.respond_campaign_invite(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- remove_campaign_member: saída do próprio jogador OU expulsão pelo mestre.
-- (soft: status='removed', igual ao .NET)
-- ---------------------------------------------------------------------------
create or replace function public.remove_campaign_member(
    p_campaign_id uuid,
    p_member_id   uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v_uid      uuid := auth.uid();
    v_campaign record;
begin
    select id, owner_id, name into v_campaign from public.campaigns where id = p_campaign_id;
    if v_campaign.id is null then raise exception 'Campanha não encontrada.'; end if;
    if p_member_id = v_campaign.owner_id then
        raise exception 'O mestre não pode sair; transfira ou encerre a campanha.';
    end if;
    if p_member_id <> v_uid and v_campaign.owner_id <> v_uid then
        raise exception 'Sem permissão.';
    end if;
    if not exists (select 1 from public.campaign_members
                   where campaign_id = p_campaign_id and user_id = p_member_id and status = 'active') then
        raise exception 'Participante não encontrado.';
    end if;

    update public.campaign_members set status = 'removed'
     where campaign_id = p_campaign_id and user_id = p_member_id;
    update public.campaigns set updated_at = now() where id = p_campaign_id;

    perform public.notify_user(p_member_id, 'membership_removed', 'Participação alterada',
        'Você foi removido da campanha ' || v_campaign.name || '.', 'campaign', p_campaign_id);
end;
$$;
revoke all on function public.remove_campaign_member(uuid, uuid) from public, anon;
grant execute on function public.remove_campaign_member(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- send_friend_request: cria/reusa uma solicitação pendente e notifica.
-- ---------------------------------------------------------------------------
create or replace function public.send_friend_request(p_recipient_id uuid)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
    v_uid uuid := auth.uid();
    v_id  uuid;
begin
    if p_recipient_id = v_uid then raise exception 'Não é possível enviar amizade para si mesmo.'; end if;
    if not exists (select 1 from public.profiles where id = p_recipient_id) then
        raise exception 'Usuário não encontrado.';
    end if;
    if exists (
        select 1 from public.friendships f
        where ((f.requester_id = v_uid and f.recipient_id = p_recipient_id)
            or (f.requester_id = p_recipient_id and f.recipient_id = v_uid))
          and f.status in ('pending', 'accepted')
    ) then
        raise exception 'Já existe uma relação ou solicitação.';
    end if;

    -- Reaproveita a linha do par se existir (declined/cancelled), senão cria.
    select id into v_id from public.friendships
     where (requester_id = v_uid and recipient_id = p_recipient_id)
        or (requester_id = p_recipient_id and recipient_id = v_uid)
     limit 1;
    if v_id is null then
        insert into public.friendships (requester_id, recipient_id, status)
        values (v_uid, p_recipient_id, 'pending')
        returning id into v_id;
    else
        update public.friendships
           set requester_id = v_uid, recipient_id = p_recipient_id,
               status = 'pending', created_at = now(), accepted_at = null
         where id = v_id;
    end if;

    perform public.notify_user(p_recipient_id, 'friend_request', 'Solicitação de amizade',
        'Você recebeu uma nova solicitação de amizade.', 'friend_request', v_id);

    return json_build_object('id', v_id, 'status', 'pending');
end;
$$;
revoke all on function public.send_friend_request(uuid) from public, anon;
grant execute on function public.send_friend_request(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- respond_friend_request: aceita/recusa/cancela uma solicitação.
-- ---------------------------------------------------------------------------
create or replace function public.respond_friend_request(
    p_friendship_id uuid,
    p_action        text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
    v_uid    uuid := auth.uid();
    v_fr     record;
    v_status text;
begin
    if p_action not in ('accept', 'decline', 'cancel') then raise exception 'Ação inválida.'; end if;
    select * into v_fr from public.friendships where id = p_friendship_id;
    if v_fr.id is null then raise exception 'Solicitação não encontrada.'; end if;
    if p_action = 'cancel' then
        if v_fr.requester_id <> v_uid then raise exception 'Sem permissão.'; end if;
    elsif v_fr.recipient_id <> v_uid then
        raise exception 'Sem permissão.';
    end if;
    if v_fr.status <> 'pending' then raise exception 'Esta solicitação já foi respondida.'; end if;

    v_status := case p_action when 'accept' then 'accepted'
                              when 'decline' then 'declined'
                              else 'cancelled' end;
    update public.friendships
       set status = v_status,
           accepted_at = case when p_action = 'accept' then now() else null end
     where id = p_friendship_id;

    if p_action = 'accept' then
        perform public.notify_user(v_fr.requester_id, 'friend_accepted', 'Solicitação aceita',
            'Sua solicitação de amizade foi aceita.', 'friendship', v_fr.id);
    end if;

    return v_status;
end;
$$;
revoke all on function public.respond_friend_request(uuid, text) from public, anon;
grant execute on function public.respond_friend_request(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Guarda de tokens: um jogador (não-mestre) só pode MOVER tokens que controla
-- (x/y/tamanho/rotação). Não pode trocar dono/controlador/visibilidade/etc.,
-- nem mover token travado ou invisível. (RLS já restringe QUEM atualiza; este
-- gatilho restringe O QUE pode mudar — espelha o endpoint .NET.)
-- ---------------------------------------------------------------------------
create or replace function public.enforce_token_player_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if not public.is_campaign_owner(new.campaign_id) then
        if old.locked or not old.visible then
            raise exception 'Você não pode mover este token.' using errcode = '42501';
        end if;
        if new.asset_id      is distinct from old.asset_id
        or new.name          is distinct from old.name
        or new.type          is distinct from old.type
        or new.locked        is distinct from old.locked
        or new.visible       is distinct from old.visible
        or new.owner_user_id is distinct from old.owner_user_id
        or new.controller_user_id is distinct from old.controller_user_id
        or new.vision_enabled is distinct from old.vision_enabled
        or new.vision_range  is distinct from old.vision_range then
            raise exception 'Você só pode reposicionar este token.' using errcode = '42501';
        end if;
    end if;
    return new;
end;
$$;

drop trigger if exists enforce_token_player_update on public.map_tokens;
create trigger enforce_token_player_update
    before update on public.map_tokens
    for each row execute function public.enforce_token_player_update();
