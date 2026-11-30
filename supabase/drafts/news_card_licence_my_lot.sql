-- DRAFT, NOT APPLIED (conversion plan A6). Do not run until the game has the destination below.
--
-- A "news" card for lot owners who have no licence yet. Same table and shape as migration 040.
--   audience  {lot}               owners of a lot (the game filters on it, see migration 040)
--   cta       licenca_meu_lote    a destination the GAME registry must define first (it ships with the game PR for A6).
--                                 Until it exists, leave `published` false: an unknown destination has no button target.
--   image     licence_house       the game resolves it as novidades/licence_house.webp. The picture does not exist yet.
--                                 Add the file to the game before publishing, or point `image` at an existing one.
--   published false               the maintainer flips it to true when both of the above are live.
-- Limits enforced by the route: title 60, body 160, cta 24 characters. English only, no dashes, no price, no time promise.
--   title 29, body 108, cta 14.
-- Re-run safe: "on conflict do nothing" never overwrites later edits.

insert into public.dogcity_game_news (id, tag, priority, starts_at, image, cta, audience, texts, published)
values (
  'licence-my-lot', 'new', 90, now(), 'licence_house',
  '{"destino": "licenca_meu_lote"}'::jsonb,
  '{lot}',
  $json$
  {
    "en": {
      "title": "Your lot is ready for a house",
      "body": "A licence builds your house on your lot. Choose Personal, Commercial or Patron and see it appear in the city.",
      "cta": "Get my licence"
    }
  }
  $json$::jsonb,
  false
)
on conflict (id) do nothing;
