-- DOG PHONE: o lugar da foto (29/11/2026). A Câmera do jogo passa a mandar onde o $DOG estava quando tirou a foto: o ponto
-- (x, z) do MUNDO DO JOGO, em metros. É coordenada da cidade virtual, não localização de ninguém. O Social City mostra o
-- lugar embaixo da foto do post ("Near Satoshi Plaza") e o toque abre o Mapa do DOG Phone com o alfinete ali.
-- Foto antiga (e a de perfil) fica sem lugar: as colunas são opcionais e o feed devolve null.
-- Depende da 048 (fotos) e da 049 (avatar, a galeria sem o avatar).

alter table public.dogcity_phone_photo add column if not exists x real;
alter table public.dogcity_phone_photo add column if not exists z real;
alter table public.dogcity_phone_photo drop constraint if exists dogcity_phone_photo_place_check;
-- os dois juntos ou nenhum, finitos e dentro de um teto largo do mundo (a cidade tem uns 7 km de raio)
alter table public.dogcity_phone_photo add constraint dogcity_phone_photo_place_check check (
  (x is null and z is null)
  or (x is not null and z is not null and x between -50000 and 50000 and z between -50000 and 50000)
);

-- registra a foto, agora com o lugar (opcional). A assinatura antiga sai para a chamada por nome não ficar ambígua.
drop function if exists public.dogcity_phone_photo_add(uuid, text, int, int, int, text, int, int);
create or replace function public.dogcity_phone_photo_add(p_me uuid, p_path text, p_bytes int, p_w int, p_h int, p_kind text, p_cap_day int, p_cap_total int, p_x real default null, p_z real default null) returns jsonb
language plpgsql as $$
declare
  v_id bigint;
begin
  perform public.dogcity_phone_lock(p_me);
  if (select count(*) from public.dogcity_phone_photo where owner = p_me and created_at > now() - interval '1 day') >= p_cap_day then
    return jsonb_build_object('status', 'cap_day');
  end if;
  if (select count(*) from public.dogcity_phone_photo where owner = p_me and deleted_at is null) >= p_cap_total then
    return jsonb_build_object('status', 'cap_total');
  end if;
  insert into public.dogcity_phone_photo (owner, path, bytes, w, h, kind, x, z)
  values (p_me, p_path, p_bytes, p_w, p_h, p_kind,
          case when p_x is not null and p_z is not null then p_x end,
          case when p_x is not null and p_z is not null then p_z end)
  returning id into v_id;
  return jsonb_build_object('status', 'ok', 'id', v_id);
end;
$$;

-- a galeria (a da 049, sem o avatar) com o lugar
create or replace function public.dogcity_phone_photo_list(p_me uuid, p_before bigint, p_limit int) returns jsonb
language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'at', x.created_at, 'w', x.w, 'h', x.h, 'kind', x.kind,
    'place', case when x.x is not null and x.z is not null then jsonb_build_object('x', x.x, 'z', x.z) end) order by x.id desc), '[]'::jsonb)
  from (
    select p.id, p.created_at, p.w, p.h, p.kind, p.x, p.z from public.dogcity_phone_photo p
    where p.owner = p_me and p.deleted_at is null and p.kind <> 'avatar' and (p_before is null or p.id < p_before)
    order by p.id desc limit greatest(1, least(p_limit, 61))
  ) x;
$$;

-- o feed (o da 048) com o lugar da foto do post: só enquanto a foto existir, como a própria foto
create or replace function public.dogcity_phone_feed(p_me uuid, p_author uuid, p_before bigint, p_limit int, p_thread bigint default null) returns jsonb
language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', x.id, 'text', x.body, 'at', x.created_at, 'mine', x.author = p_me,
    'author', public.dogcity_phone_card(x.author),
    'reply_to', x.reply_to,
    'photo', (select f.id from public.dogcity_phone_photo f where f.id = x.photo and f.deleted_at is null),
    'place', (select jsonb_build_object('x', f.x, 'z', f.z) from public.dogcity_phone_photo f
              where f.id = x.photo and f.deleted_at is null and f.x is not null and f.z is not null),
    'replies', (select count(*) from public.dogcity_phone_post r where r.reply_to = x.id and r.deleted_at is null
                 and not exists (select 1 from public.dogcity_phone_block k
                                  where (k.blocker = p_me and k.blocked = r.author) or (k.blocker = r.author and k.blocked = p_me))),
    'likes', (select count(*) from public.dogcity_phone_post_like l where l.post = x.id),
    'liked', exists (select 1 from public.dogcity_phone_post_like l where l.post = x.id and l.account = p_me)
  ) order by x.id desc), '[]'::jsonb)
  from (
    select p.id, p.body, p.created_at, p.author, p.reply_to, p.photo from public.dogcity_phone_post p
    where p.deleted_at is null
      and (case when p_thread is null then p.reply_to is null else (p.id = p_thread or p.reply_to = p_thread) end)
      and (p_author is null or p.author = p_author)
      and (p_before is null or p.id < p_before)
      and not exists (select 1 from public.dogcity_phone_block k
                       where (k.blocker = p_me and k.blocked = p.author) or (k.blocker = p.author and k.blocked = p_me))
    order by p.id desc limit greatest(1, least(p_limit, 51))
  ) x;
$$;

comment on column public.dogcity_phone_photo.x is 'DOG Phone: onde a foto foi tirada, x do mundo do jogo (m). Null = sem lugar.';
comment on column public.dogcity_phone_photo.z is 'DOG Phone: onde a foto foi tirada, z do mundo do jogo (m). Null = sem lugar.';

-- Acesso: como na 048, só o servidor (service_role) chama as funções do celular. Condicional para o Postgres local dos testes.
do $$
declare r record;
begin
  if exists (select 1 from pg_roles where rolname = 'anon') and exists (select 1 from pg_roles where rolname = 'service_role') then
    for r in select p.oid::regprocedure as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname in ('dogcity_phone_photo_add', 'dogcity_phone_photo_list', 'dogcity_phone_feed') loop
      execute format('revoke all on function %s from public, anon, authenticated', r.f);
      execute format('grant execute on function %s to service_role', r.f);
    end loop;
  end if;
end;
$$;
