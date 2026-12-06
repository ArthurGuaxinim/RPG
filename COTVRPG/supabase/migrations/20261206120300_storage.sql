-- ============================================================================
-- COTVRPG — Storage (substitui private-assets: mapas e tokens)
-- Dois buckets privados. Convenção de caminho: "<campaign_id>/<arquivo>",
-- para que as políticas possam verificar a associação à campanha pela 1ª pasta.
-- ============================================================================

insert into storage.buckets (id, name, public)
values ('campaign-maps', 'campaign-maps', false)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public)
values ('campaign-tokens', 'campaign-tokens', false)
on conflict (id) do nothing;

-- Mapas: membros leem; dono (mestre) envia/edita/remove.
create policy campaign_maps_read on storage.objects
    for select to authenticated
    using (
        bucket_id = 'campaign-maps'
        and public.is_campaign_member(((storage.foldername(name))[1])::uuid)
    );
create policy campaign_maps_write on storage.objects
    for insert to authenticated
    with check (
        bucket_id = 'campaign-maps'
        and public.is_campaign_owner(((storage.foldername(name))[1])::uuid)
    );
create policy campaign_maps_modify on storage.objects
    for update to authenticated
    using (
        bucket_id = 'campaign-maps'
        and public.is_campaign_owner(((storage.foldername(name))[1])::uuid)
    );
create policy campaign_maps_delete on storage.objects
    for delete to authenticated
    using (
        bucket_id = 'campaign-maps'
        and public.is_campaign_owner(((storage.foldername(name))[1])::uuid)
    );

-- Tokens: membros leem; dono (mestre) envia/edita/remove.
create policy campaign_tokens_read on storage.objects
    for select to authenticated
    using (
        bucket_id = 'campaign-tokens'
        and public.is_campaign_member(((storage.foldername(name))[1])::uuid)
    );
create policy campaign_tokens_write on storage.objects
    for insert to authenticated
    with check (
        bucket_id = 'campaign-tokens'
        and public.is_campaign_owner(((storage.foldername(name))[1])::uuid)
    );
create policy campaign_tokens_modify on storage.objects
    for update to authenticated
    using (
        bucket_id = 'campaign-tokens'
        and public.is_campaign_owner(((storage.foldername(name))[1])::uuid)
    );
create policy campaign_tokens_delete on storage.objects
    for delete to authenticated
    using (
        bucket_id = 'campaign-tokens'
        and public.is_campaign_owner(((storage.foldername(name))[1])::uuid)
    );
