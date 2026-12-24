# GateDos 7

Checkout de pagamentos eMola — clone funcional com API plugável.

## Quickstart

```bash
npm install
cp .env.example .env      # preencher a chave Supabase (ver abaixo)
npm start
```

Abrir: **http://localhost:3000/admin-dashboard** (painel) e **http://localhost:3000/checkout/demo** (checkout).

## Ligação ao Supabase

O backend fala com **um único projecto Supabase**, definido numa só linha:

| O quê | Onde |
|---|---|
| URL do projecto | `supabase/project.env` → `PRIMO_SUPREMO_SUPABASE_URL` (uma linha; lida por `server.js` e `migrate.mjs`) |
| Chave secreta | **só em variável de ambiente** (`SUPABASE_SERVICE_ROLE_KEY` ou `SUPABASE_SECRET_KEY`) — nunca no repositório |
| Schema da BD | `supabase/schema.sql` (6 tabelas, RLS ligado, sem políticas públicas) |

Ordem de prioridade: variáveis de ambiente do processo → `.env` local → `supabase/project.env`.

Nomes de env aceite para o URL: `SUPABASE_URL`, `PRIMO_SUPREMO_SUPABASE_URL`, `NEXT_PUBLIC_PRIMO_SUPREMO_SUPABASE_URL`.
Nomes de env aceite para a chave: `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_SERVICE_KEY`, `SUPABASE_SECRET_KEY`, `PRIMO_SUPREMO_SUPABASE_SECRET_KEY` (e as mesmas com prefixo `NEXT_PUBLIC_`).

**A chave pública (anon / `sb_publishable_…`, incluindo as `NEXT_PUBLIC_*_ANON_KEY` / `*_PUBLISHABLE_KEY`) não chega para o servidor.** As tabelas têm RLS ligado e nenhuma política pública, por isso o backend precisa da chave **secreta** (`service_role` ou `sb_secret_…`, em *Project Settings → API Keys*). Se só houver uma chave pública definida, o arranque diz isso no log (`[CONFIG] …`).

### Preparar uma base de dados nova

```bash
# 1) cria as tabelas (escolhe uma)
#    a) supabase.com → SQL Editor → colar supabase/schema.sql → Run
#    b) SUPABASE_SERVICE_ROLE_KEY=… npm run migrate:schema

# 2) verifica (e cria o produto demo)
SUPABASE_SERVICE_ROLE_KEY=… npm run migrate -- --seed
```

No arranque o servidor testa a ligação e escreve no log `[DB] ligado ao projecto <ref> — tabelas ok` ou o motivo exacto da falha. `GET /api/health` → `{ ok, db, uptime }`; o diagnóstico completo (URL, origem/tipo da chave, erro da BD) está em `GET /api/admin/health` (com token de admin).

Se o painel disser «Base de dados indisponível» (503), abre `GET /api/health?d=1` no browser: responde `{ conclusao, configuracao, base_de_dados, supabase }` com o motivo em português (chave em falta ou pública, projecto suspenso/sem resposta, tabelas em falta, chave de outro projecto) e nunca devolve chaves. O texto `conclusao` diz o que corrigir. Os prazos dos pedidos ao Supabase são de 8 segundos; quando não há resposta a mensagem diz-o — não é problema do email nem da senha.

## Variáveis de ambiente do servidor

| Variável | Uso |
|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_SECRET_KEY` | chave secreta do projecto Supabase (obrigatória) |
| `PRIMO_SUPREMO_SUPABASE_URL` (ou `SUPABASE_URL`) | opcional — sobrerepõe `supabase/project.env` |
| `GATEWAY_URL`, `EMOLA_API_KEY` | gateway eMola |
| `DEST_PHONE` | número de destino por omissão (258…) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | opcionais — criam o 1.º utilizador do painel no arranque, se ainda não existir |
| `ADMIN_SESSION_TTL_HOURS` | duração da sessão do painel (12 h por omissão) |
| `META_PIXEL_ID`, `UTMIFY_API_TOKEN`, `UTMIFY_PIXEL_ID` | tracking globais |
| `PORT`, `RENDER_EXTERNAL_URL`, `VERCEL` | runtime |

Nenhuma password de admin nem chave fica escrita no código.

## Estrutura

```
├── server.js                 ← Backend Express com todos os endpoints
├── index.html / win.html     ← checkout (normal / Win Mode)
├── dashboard.html            ← painel admin
├── landing.html              ← página pública
├── api/index.js              ← handler da Vercel
├── migrate.mjs               ← verifica / cria o schema / cria o produto demo
├── render.yaml, vercel.json  ← deploy
└── supabase/
    ├── project.env           ← URL do projecto Supabase actual
    └── schema.sql            ← tabelas (RLS ligado)
```

## Endpoints da API

| Método | Rota | Descrição |
|--------|------|-----------|
| `GET`  | `/api/produtos/:id` | Dados do produto (nome, preço, foto) |
| `POST` | `/api/checkout/:id` | Iniciar pagamento — `{ phone, pin }` |
| `POST` | `/api/checkout/vendas/:vendaId/confirmar` | Confirmar com OTP — `{ otp }` |
| `POST` | `/api/checkout/vendas/:vendaId/reenviar-otp` | Reenviar OTP de pagamento |
| `POST` | `/api/contas` | Pedir código de login — `{ phone, pin }` |
| `POST` | `/api/contas/:phone/verificar-otp` | Verificar OTP de login — `{ otp }` |
| `POST` | `/api/contas/:phone/confirmar-ussd` | Poll de confirmação USSD |
| `GET`  | `/api/health` | `{ ok, db, uptime }` (`?d=1` → diagnóstico em português, sem chaves) |
| `POST` | `/api/admin/login` | `{ email, password }` → `{ token }` |

Ver `FRONTEND-GUIDE.md` para a lista completa.

## Fluxo de pagamento

```
[Dados: telefone] → [PIN pad] → POST /api/checkout/:id
                                    │
                        ┌───────────┼───────────┐
                        ▼           ▼           ▼
                   { id: "..." }  USSD      Login OTP
                        │        (poll)    (SMS verify)
                        ▼           │           │
                   [OTP screen]     └───────────┘
                        │                   │
                        ▼                   ▼
              POST .../confirmar     POST .../verificar-otp
                        │                   │
                        ▼                   ▼
                   [Sucesso]          Volta ao checkout
```

## Produtos

Os produtos vivem na tabela `produtos` (Supabase) e são criados no painel (`/admin-dashboard`) ou por `POST /api/admin/produtos` com token de admin. O frontend carrega os dados de `GET /api/produtos/:id`.

Aceder: `http://localhost:3000/checkout/<id-do-produto>`
