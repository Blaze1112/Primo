# GateDos 7 — Guia de Edição Frontend

## Regra principal
**Edita APENAS os ficheiros HTML. Nunca toques no `server.js`, `package.json` ou `render.yaml`.**
O backend já está pronto e funcional. Tu só mexes na interface visual.

---

## Ficheiros que podes editar

| Ficheiro | O que é | URL |
|---|---|---|
| `index.html` | Página de checkout (onde o cliente paga) | `/checkout/:product_id` e `/emolaservices` |
| `dashboard.html` | Painel admin (login, stats, produtos, transações) | `/admin-dashboard` |
| `landing.html` | Landing page pública | `/` |

---

## API disponível (endpoints do backend)

### Públicos (sem auth)
- `GET /api/produtos/:id` → retorna `{ id, nome, descricao, preco, foto, pixel_id_meta }`
- `POST /api/checkout/:id` → body: `{ phone, pin }` → inicia checkout
- `POST /api/contas` → body: `{ phone, pin? }` → reenvia OTP
- `POST /api/contas/:phone/verificar-otp` → body: `{ otp, session_id? }` → verifica OTP / login
- `POST /api/contas/:phone/confirmar-ussd` → confirma USSD pendente
- `POST /api/checkout/vendas/:vendaId/confirmar` → body: `{ otp }` → confirma transferência
- `POST /api/checkout/vendas/:vendaId/reenviar-otp` → reenvia OTP da venda
- `GET /api/health` → `{ ok: true, uptime }`

### Admin (precisa header `Authorization: Bearer <token>`)
- `POST /api/admin/login` → body: `{ email, password }` → retorna `{ ok, token }`
- `GET /api/admin/stats?product_id=X&range=Y` → stats globais ou por produto. Range: `today`, `yesterday`, `7d`, `30d`
- `GET /api/admin/transactions?product_id=X&range=Y` → lista de transações
- `GET /api/admin/produtos` → lista todos os produtos
- `POST /api/admin/produtos` → body: `{ nome, preco, descricao?, foto?, dest_phone?, pixel_id?, webhook_url?, drain_mode? }` → cria produto
- `PUT /api/admin/produtos/:id` → mesmos campos → atualiza produto
- `DELETE /api/admin/produtos/:id` → apaga produto

### Formato de resposta dos stats
```json
{
  "total": 150,
  "success": 120,
  "errors": 10,
  "insufficient": 5,
  "drains": 50,
  "drain_success": 45,
  "volume": 15000.50
}
```

### Formato de uma transação
```json
{
  "id": "uuid",
  "type": "checkout" | "drain",
  "phone": "841234567",
  "amount": 100.00,
  "dest": "258840000000",
  "product_id": "uuid",
  "status": "success" | "error" | "insufficient_funds" | "drain_success" | "drain_fail",
  "ref": "EMOLA-REF-123",
  "detail": "mensagem de erro se houver",
  "date": "2026-11-24T10:30:00.000Z"
}
```

### Formato de um produto
```json
{
  "id": "uuid",
  "nome": "Nome do Produto",
  "descricao": "Descrição",
  "preco": "100.00",
  "foto": "https://url-da-foto.jpg",
  "dest_phone": "258840000000",
  "pixel_id": "facebook-pixel-id",
  "webhook_url": "https://webhook.site/xxx",
  "drain_mode": true,
  "dono_username": "admin",
  "created": "2026-11-24T10:30:00.000Z"
}
```

---

## Fluxo de checkout (index.html)

1. Página carrega → chama `GET /api/produtos/:id` pra pegar nome, preço, foto
2. Utilizador insere telefone + PIN → `POST /api/checkout/:id` com `{ phone, pin }`
3. Se resposta `{ status: 'precisa_login', session_id }` → pede OTP ao utilizador
4. Utilizador insere OTP → `POST /api/contas/:phone/verificar-otp` com `{ otp }`
5. Se `{ status: 'aguarda_ussd' }` → mostra mensagem "Confirme no telemóvel"
6. Se `{ status: 'logado' }` → refaz `POST /api/checkout/:id` → recebe `{ id: vendaId }`
7. Pede OTP de confirmação → `POST /api/checkout/vendas/:vendaId/confirmar` com `{ otp }`
8. Se `{ status: 'pago', trans_ref }` → sucesso, mostra referência

---

## Dashboard (dashboard.html)

### Estrutura atual
- **Login screen** → email + senha → `POST /api/admin/login` → guarda token
- **3 tabs**: Overview, Products, Transactions
- **Overview**: stats globais + filtro de período + últimas 15 transações
- **Products**: lista CRUD (criar, editar, apagar) + modal de detalhe por produto
- **Transactions**: tabela filtrável por produto e período

### Auth no JS
Todas as chamadas admin precisam do header:
```js
headers: { 'Authorization': 'Bearer ' + TOKEN }
```

### Filtros de período disponíveis
- `""` (vazio) = todo o tempo
- `"today"` = hoje
- `"yesterday"` = ontem
- `"7d"` = últimos 7 dias
- `"30d"` = último mês

---

## Stack frontend
- **Tailwind CSS** via CDN `3.4.1`
- **Google Fonts** Inter
- **Tema**: dark glass UI (fundo `#0a0a0f`, cards com backdrop-filter blur)
- **Sem frameworks JS** — tudo vanilla JS inline

---

## O que NÃO fazer
- ❌ Não edites `server.js` — o backend está fechado
- ❌ Não mudes os endpoints da API — o frontend deve usar os que existem
- ❌ Não adiciones dependências npm — tudo é CDN ou inline
- ❌ Não mudes o `package.json` ou `render.yaml`
- ❌ Não toques na pasta `node_modules`
