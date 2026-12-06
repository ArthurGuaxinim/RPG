-- ============================================================================
-- COTVRPG — GRANTs de tabela para os papéis do Supabase.
--
-- As tabelas foram criadas por SQL puro (migrations), então o Postgres NÃO
-- concedeu automaticamente privilégio aos papéis `anon`/`authenticated`. Sem
-- isso, qualquer SELECT/INSERT do cliente logado falha com
-- "permission denied for table ...", mesmo com RLS e políticas corretas.
--
-- Modelo do Supabase: o papel recebe o privilégio na tabela e é o RLS (já
-- habilitado nas 18 tabelas) que filtra linha a linha. O grant abre a porta;
-- a política decide o que passa.
-- ============================================================================

-- Acesso ao schema.
grant usage on schema public to anon, authenticated;

-- Privilégios de tabela: o usuário logado pode operar; o RLS é quem restringe.
grant select, insert, update, delete on all tables in schema public to authenticated;

-- Sequências (caso alguma tabela use serial/bigserial).
grant usage, select on all sequences in schema public to authenticated;

-- Tabelas/sequências criadas no futuro herdam os mesmos privilégios.
alter default privileges in schema public
    grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public
    grant usage, select on sequences to authenticated;
