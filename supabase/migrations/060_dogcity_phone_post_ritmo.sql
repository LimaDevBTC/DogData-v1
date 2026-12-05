-- DOG Phone, Social City: o ritmo de publicar (04/12/2026).
--
-- Até aqui `dogcity_phone_post_add` media o intervalo (p_gap_s) e o teto do dia (p_cap_day) sobre TUDO o que a conta
-- publicou, sem separar post do feed de resposta num fio. Com 20 s de intervalo e 30 por dia, uma conversa num fio travava:
-- quem respondia esperava 20 s entre duas respostas e, depois de 30 no dia, não publicava mais nada.
--
-- Agora cada tipo tem a sua conta: o intervalo e o teto de uma RESPOSTA olham só as respostas da conta, e os de um POST do
-- feed olham só os posts do feed. Quem chama (lib/phone/extra.ts) passa números diferentes para cada tipo (resposta é
-- conversa: intervalo curto e teto alto; post do feed aparece para a cidade inteira: intervalo e teto mais apertados).
--
-- Mesma assinatura da 048: `create or replace` mantém os direitos (só service_role executa) e o servidor antigo continua
-- funcionando contra a função nova, e o novo contra a antiga. Nenhuma tabela muda.
create or replace function public.dogcity_phone_post_add(p_me uuid, p_body text, p_cap_day int, p_gap_s int, p_reply bigint default null, p_photo bigint default null) returns jsonb
language plpgsql as $$
declare
  v_id bigint;
begin
  perform public.dogcity_phone_lock(p_me);
  -- quem publica precisa de um @handle (é o nome que aparece no post)
  if (public.dogcity_phone_card(p_me) ->> 'handle') is null then
    return jsonb_build_object('status', 'no_handle');
  end if;
  -- o intervalo e o teto do dia, cada um só entre os do mesmo tipo (resposta com resposta, post do feed com post do feed)
  if exists (select 1 from public.dogcity_phone_post
             where author = p_me and (reply_to is null) = (p_reply is null) and created_at > now() - make_interval(secs => p_gap_s)) then
    return jsonb_build_object('status', 'rate');
  end if;
  if (select count(*) from public.dogcity_phone_post
      where author = p_me and (reply_to is null) = (p_reply is null) and created_at > now() - interval '1 day') >= p_cap_day then
    return jsonb_build_object('status', 'cap_day');
  end if;
  -- resposta: só a um post vivo do feed (não a outra resposta), e nunca atravessando um bloqueio
  if p_reply is not null and not exists (
    select 1 from public.dogcity_phone_post p
    where p.id = p_reply and p.deleted_at is null and p.reply_to is null
      and not exists (select 1 from public.dogcity_phone_block k
                       where (k.blocker = p_me and k.blocked = p.author) or (k.blocker = p.author and k.blocked = p_me))
  ) then
    return jsonb_build_object('status', 'not_found');
  end if;
  -- texto ou foto: um dos dois tem de existir
  if p_photo is null and char_length(coalesce(p_body, '')) < 1 then
    return jsonb_build_object('status', 'empty');
  end if;
  -- a foto: só uma da própria conta, viva (tirada na Câmera e guardada pela rota de fotos)
  if p_photo is not null and not exists (select 1 from public.dogcity_phone_photo f where f.id = p_photo and f.owner = p_me and f.deleted_at is null) then
    return jsonb_build_object('status', 'no_photo');
  end if;
  insert into public.dogcity_phone_post (author, body, reply_to, photo) values (p_me, coalesce(p_body, ''), p_reply, p_photo) returning id into v_id;
  return jsonb_build_object('status', 'ok', 'id', v_id);
end;
$$;
