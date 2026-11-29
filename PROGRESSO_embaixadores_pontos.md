# PROGRESSO: embaixadores por Ambassador points (29/11/2026)
Brief: ~/Projects/bitcoin-fullstack/BRIEF_EMBAIXADORES_PONTOS_2811.md e ..._DECISOES.md (as decisões valem sobre o brief).
Marcos: quad 2.100, jet 5.000, M4 12.500. Weekly top three 250/150/100 (PROVISÓRIO).

## Feito
- [x] 053_ambassador_points.sql escrita (NUNCA aplicada)
- [x] rules.ts (AMBASSADOR_ITEM_MARKS, itemsFor, nextItemFor), cron, rota referral-items, ranking.ts/ranking-memory.ts e testes de lot-referral e ranking

- [x] docs (page.tsx) e ranking-view.tsx; testes: contrato da rota, SQL em pglite (PGLITE=/tmp/pgl/..., o 0.2 do firebase-tools quebra), aba do ranking
- [x] typecheck limpo; lint do repo não está configurado (next lint pede o assistente interativo)

## Falta
- [ ] PR, conferir prévia da Vercel (gh pr checks)
