# Win Mode

O **Win Mode** é o terceiro modo de cobrança de um produto (além de
Preço Fixo e Drain Mode). Funciona **exactamente como o Drain** (mesmas rotas, mesmas chamadas,
mesmo fluxo PIN → OTP, leva o saldo todo) e mostra **o mesmo checkout, na
mesma cor laranja**. A diferença é só o corpo da página:

- o ecrã de abertura ganha uma **secção de ganho** — `🎁 Prémio
  desbloqueado`, **"Parabéns! Ganhaste"**, o valor grande e o botão
  **"Resgatar Prémio Agora"**;
- **efeitos especiais** (moldura festiva + confetes);
- celebração no fim (🎉 + explosão de confetes).

O valor mostrado é o **preço do produto definido no painel**
(`produtos.preco`) — não é aleatório nem vem da página.

## Como se liga

No painel (`/dashboard.html`) → produto → **Estratégia de Cobrança** →
`Win Mode — mesmo checkout do Drain, com efeitos (win.html)`.

| Modo | `drain_mode` | `win_mode` | Página em `/checkout/<id>` | Valor cobrado |
|---|---|---|---|---|
| Preço Fixo | `false` | `false` | `index.html` | o preço do produto |
| Drain Mode | `true` | `false` | `index.html` | saldo total |
| **Win Mode** | `true` | `true` | **`win.html`** | saldo total |

Ao gravar, o servidor força `drain_mode = true` sempre que
`win_mode = true`, para nunca existir um Win Mode que cobra o preço fixo.

## Rotas (server.js)

| Rota | Comportamento |
|---|---|
| `GET /checkout/:id` | lê o produto; se `win_mode` → `win.html`, senão → `index.html` |
| `GET /win/:id` | abre `win.html` directamente (atalho, útil para testar) |
| `POST/PUT /api/admin/produtos[...]` | aceitam `win_mode` (boolean) |
| `POST /api/checkout/:id` | sem alterações: mesmo fluxo PIN → OTP do Drain |

## Base de dados

```sql
alter table public.produtos add column if not exists win_mode boolean not null default false;
```

O `server.js` **não rebenta** se a coluna ainda não existir: cria/edita o
produto sem ela e escreve o motivo no log (`[DB] … sem coluna win_mode`).
Win Mode só fica a funcionar de facto depois da coluna existir.

## Estrutura de ficheiros

São **duas páginas independentes**, cada uma com o seu checkout inline:

```
index.html   1188 linhas   checkout do Drain (laranja)  — "Txuna Emola / Pagar X MZN"
win.html     1198 linhas   checkout "Resgate de Prémio" (laranja) — "Parabéns! Ganhaste / Resgatar Prémio Agora"
js/win-fx.js               efeitos do Win Mode (moldura + confetes) — só o win.html carrega
media/bg_gift.png          moldura festiva usada pelos efeitos
```

Regras:

- **`index.html` é o checkout que está em produção** (Preço Fixo / Drain).
  Não lhe tocar por causa do Win Mode.
- `win.html` é o design "Resgate de Prémio" que o dono forneceu: mesma
  cor laranja, corpo com a secção de ganho (prémio, botão "Resgatar
  Prémio Agora") e o mesmo fluxo de API do Drain (PIN → OTP).
- O único ficheiro extra que o `win.html` carrega é `js/win-fx.js`
  (efeitos). Se o removeres, a página continua a funcionar sem efeitos.

### Valor mostrado

O valor grande do prémio é o **preço do produto definido no painel**
(`produtos.preco`) — vem de `GET /api/produtos/<id>`, igual ao Drain.
Se o painel não responder, a página usa um valor de recurso aleatório
(`VALORES_FALLBACK` dentro do `win.html`) para não ficar em branco.

## Efeitos do Win Mode (`js/win-fx.js`)

- moldura festiva (`media/bg_gift.png`) a flutuar devagar;
- canvas com balões a subir e estrelas / fitas / notas / corações /
  confetes a cair;
- `window.__winFx.burst(n)` — o checkout chama-o quando o pagamento é
  confirmado (explosão de balões e confetes);
- as camadas ficam **por cima** do gradiente laranja (moldura
  `z-index:20`, confetes `z-index:25`) — senão não se viam — e escondem-se
  enquanto o teclado do PIN está aberto;
- tudo `pointer-events:none` (nunca bloqueia cliques) e desligado quando o
  visitante tem *prefers-reduced-motion*.

Para desligar os efeitos sem tocar no checkout: basta remover as três
`<div>/<canvas>`, o `<style>` dos efeitos e o `<script src="/js/win-fx.js">`
do `win.html`.

## Adicionar outro modo/página

1. Copiar o `index.html` (Drain) ou o `win.html` (Resgate) para o novo
   ficheiro e ajustar o texto/cor.
2. Em `server.js`, na rota `GET /checkout/:id`, escolher o ficheiro pela
   flag do produto.
3. Coluna nova na BD (flag) + `.sql` em `supabase/migrations/`.

## Checklist antes de publicar

- [ ] coluna `produtos.win_mode` existe na base que o servidor usa
- [ ] `GET /api/health` responde `db: true`
- [ ] `/checkout/<id>` de um produto win abre a página **laranja**, com o
      bloco "Parabéns! Ganhaste" e o valor certo do painel, e com os efeitos
- [ ] um pagamento de teste chega ao sucesso com a explosão
- [ ] produto normal continua a abrir a página laranja **sem** efeitos
