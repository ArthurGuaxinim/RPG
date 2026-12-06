-- ============================================================================
-- COTVRPG — RPC atômica para gravar rolagens + Realtime de fichas
--
-- commit_roll_message replica a transação do endpoint .NET:
--   * (opcional) atualiza a ficha só se o data_json não mudou (concorrência
--     otimista — equivale ao UPDATE ... WHERE DataJson = original do .NET);
--   * insere a mensagem de rolagem.
-- É SECURITY DEFINER e só pode ser chamada pela Edge Function (service_role),
-- que já autenticou o usuário. Mesmo assim revalida a associação à campanha.
-- ============================================================================

create or replace function public.commit_roll_message(
    p_campaign_id        uuid,
    p_author_id          uuid,
    p_content            text,
    p_message_type       text,
    p_roll_details       jsonb,
    p_character_sheet_id uuid     default null,
    p_expected_data_json jsonb    default null,
    p_new_data_json      jsonb    default null
)
returns public.campaign_messages
language plpgsql
security definer
set search_path = public
as $$
declare
    v_msg  public.campaign_messages;
    v_rows integer;
begin
    -- Revalida associação ativa (defesa em profundidade; auth.uid() é nulo via service_role).
    if not exists (
        select 1 from public.campaign_members m
        where m.campaign_id = p_campaign_id and m.user_id = p_author_id and m.status = 'active'
    ) and not exists (
        select 1 from public.campaigns c
        where c.id = p_campaign_id and c.owner_id = p_author_id
    ) then
        raise exception 'forbidden' using errcode = '42501';
    end if;

    -- Atualização condicional da ficha (death save / hit dice).
    if p_character_sheet_id is not null then
        update public.character_sheets
           set data_json = p_new_data_json,
               updated_at = now()
         where id = p_character_sheet_id
           and campaign_id = p_campaign_id
           and data_json = p_expected_data_json;
        get diagnostics v_rows = row_count;
        if v_rows <> 1 then
            raise exception 'character_state_changed' using errcode = 'P0001';
        end if;
    end if;

    insert into public.campaign_messages
        (campaign_id, author_id, content, roll_details, message_type)
    values
        (p_campaign_id, p_author_id, p_content, p_roll_details, coalesce(p_message_type, 'roll'))
    returning * into v_msg;

    return v_msg;
end;
$$;

-- Apenas o service_role (Edge Function) pode executar.
revoke all on function public.commit_roll_message(
    uuid, uuid, text, text, jsonb, uuid, jsonb, jsonb) from public, anon, authenticated;

-- Realtime das fichas: outros jogadores veem a atualização de PV após um
-- Teste Contra a Morte / Dados de Vida (RLS continua valendo na assinatura).
do $$
begin
    if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'character_sheets'
    ) then
        alter publication supabase_realtime add table public.character_sheets;
    end if;
end;
$$;
