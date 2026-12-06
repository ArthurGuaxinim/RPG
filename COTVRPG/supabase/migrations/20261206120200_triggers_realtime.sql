-- ============================================================================
-- COTVRPG — Triggers e Realtime
-- Fase 0: cria profile+preferences no cadastro, mantém updated_at, e publica
-- as tabelas colaborativas no canal Realtime do Supabase.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1) Ao criar um usuário no Supabase Auth, cria profile + user_preferences.
--    username/display_name vêm de raw_user_meta_data (enviado no signUp).
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    v_username text;
    v_display  text;
begin
    v_username := coalesce(
        nullif(new.raw_user_meta_data ->> 'username', ''),
        split_part(new.email, '@', 1),
        'user_' || substr(new.id::text, 1, 8)
    );
    v_display := coalesce(
        nullif(new.raw_user_meta_data ->> 'display_name', ''),
        v_username
    );

    insert into public.profiles (id, username, display_name)
    values (new.id, left(v_username, 32), left(v_display, 64))
    on conflict (id) do nothing;

    insert into public.user_preferences (user_id)
    values (new.id)
    on conflict (user_id) do nothing;

    return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
    after insert on auth.users
    for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- 2) updated_at automático em UPDATE.
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
    new.updated_at := now();
    return new;
end;
$$;

do $$
declare
    t text;
    tables text[] := array[
        'profiles', 'user_preferences', 'campaigns', 'campaign_maps',
        'map_cameras', 'map_tokens', 'campaign_schedule_events',
        'map_lights', 'map_walls', 'map_fog_areas',
        'character_sheet_templates', 'character_sheets'
    ];
begin
    foreach t in array tables loop
        execute format(
            'drop trigger if exists set_updated_at on public.%I;', t);
        execute format(
            'create trigger set_updated_at before update on public.%I
             for each row execute function public.set_updated_at();', t);
    end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3) Realtime: publica as tabelas colaborativas (substitui o SignalR Hub).
--    O frontend assina mudanças (INSERT/UPDATE/DELETE) nestas tabelas.
-- ---------------------------------------------------------------------------
do $$
declare
    t text;
    tables text[] := array[
        'campaign_messages', 'campaign_maps', 'map_tokens',
        'map_lights', 'map_walls', 'map_fog_areas', 'campaign_members'
    ];
begin
    foreach t in array tables loop
        -- Evita erro se a tabela já estiver na publicação.
        if not exists (
            select 1 from pg_publication_tables
            where pubname = 'supabase_realtime'
              and schemaname = 'public'
              and tablename = t
        ) then
            execute format('alter publication supabase_realtime add table public.%I;', t);
        end if;
    end loop;
end;
$$;
