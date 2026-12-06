-- ============================================================================
-- COTVRPG — Convite por CÓDIGO (modelo do Encounter-Hub).
--
-- Além do convite por nome de usuário (campaign_invites + notificação), cada
-- campanha passa a ter um `invite_code` curto que o mestre compartilha. Quem
-- tem o código entra pela RPC join_campaign_by_code, sem precisar que o mestre
-- saiba o nome de usuário exato nem depender de notificação.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Coluna do código + unicidade.
-- ---------------------------------------------------------------------------
alter table public.campaigns
    add column if not exists invite_code text;

-- ---------------------------------------------------------------------------
-- Gera um código único (8 hex maiúsculos, ex.: "A1B2C3D4").
-- ---------------------------------------------------------------------------
create or replace function public.generate_invite_code()
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
    v_code text;
begin
    loop
        v_code := upper(encode(extensions.gen_random_bytes(4), 'hex'));
        exit when not exists (select 1 from public.campaigns where invite_code = v_code);
    end loop;
    return v_code;
end;
$$;
revoke all on function public.generate_invite_code() from public, anon, authenticated;

-- Preenche campanhas já existentes que ainda não têm código.
update public.campaigns set invite_code = public.generate_invite_code()
 where invite_code is null;

create unique index if not exists campaigns_invite_code_key
    on public.campaigns (invite_code);

-- ---------------------------------------------------------------------------
-- create_campaign: recriada para já gerar o invite_code.
-- (mesma validação da fase 2; só acrescenta o código)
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

    insert into public.campaigns (name, description, system_name, cover_url, owner_id, privacy, invite_code)
    values (v_name, v_desc, v_sys,
            nullif(btrim(coalesce(p_cover_url, '')), ''), v_uid, p_privacy,
            public.generate_invite_code())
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
-- regenerate_campaign_invite_code: o mestre troca o código (invalida o antigo).
-- ---------------------------------------------------------------------------
create or replace function public.regenerate_campaign_invite_code(p_campaign_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
    v_uid  uuid := auth.uid();
    v_code text;
    v_owner uuid;
begin
    select owner_id into v_owner from public.campaigns where id = p_campaign_id;
    if v_owner is null then raise exception 'Campanha não encontrada.'; end if;
    if v_owner <> v_uid then raise exception 'Apenas o mestre pode gerar um novo convite.'; end if;

    v_code := public.generate_invite_code();
    update public.campaigns set invite_code = v_code, updated_at = now() where id = p_campaign_id;
    return v_code;
end;
$$;
revoke all on function public.regenerate_campaign_invite_code(uuid) from public, anon;
grant execute on function public.regenerate_campaign_invite_code(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- join_campaign_by_code: entra na campanha usando o código compartilhado.
-- Retorna {campaignId, name, alreadyMember}.
-- ---------------------------------------------------------------------------
create or replace function public.join_campaign_by_code(p_code text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
    v_uid      uuid := auth.uid();
    v_code     text := upper(btrim(coalesce(p_code, '')));
    v_campaign record;
    v_existing text;
begin
    if v_uid is null then raise exception 'Sessão inválida.'; end if;
    if v_code = '' then raise exception 'Informe o código de convite.'; end if;

    select id, name, status, owner_id into v_campaign
      from public.campaigns where invite_code = v_code;
    if v_campaign.id is null then raise exception 'Código de convite inválido.'; end if;
    if v_campaign.status <> 'active' then raise exception 'Esta campanha não está disponível.'; end if;

    select status into v_existing
      from public.campaign_members
     where campaign_id = v_campaign.id and user_id = v_uid;

    if v_existing = 'active' then
        return json_build_object('campaignId', v_campaign.id, 'name', v_campaign.name, 'alreadyMember', true);
    end if;

    insert into public.campaign_members (campaign_id, user_id, role, status, joined_at)
    values (v_campaign.id, v_uid, 'player', 'active', now())
    on conflict (campaign_id, user_id)
    do update set role = 'player', status = 'active', joined_at = now();

    if v_campaign.owner_id <> v_uid then
        perform public.notify_user(v_campaign.owner_id, 'campaign_invite_accepted',
            'Novo jogador', 'Um jogador entrou na campanha ' || v_campaign.name || ' pelo código.',
            'campaign', v_campaign.id);
    end if;

    return json_build_object('campaignId', v_campaign.id, 'name', v_campaign.name, 'alreadyMember', false);
end;
$$;
revoke all on function public.join_campaign_by_code(text) from public, anon;
grant execute on function public.join_campaign_by_code(text) to authenticated;
