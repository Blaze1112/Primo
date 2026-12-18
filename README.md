# GateDos 7

Checkout de pagamentos eMola — clone funcional com API plugável.

## Quickstart

```bash
cd debitopay
npm install
npm start
```

Abrir: **http://localhost:3000/checkout/demo**

## Estrutura

```
debitopay/
├── index.html      ← Frontend (HTML + Tailwind CDN + Vanilla JS)
├── server.js       ← Backend Express com todos os endpoints
├── package.json
└── README.md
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

## Respostas da API esperadas pelo frontend

### POST `/api/checkout/:id`
- **Sucesso:** `{ "id": "uuid-da-venda" }` → vai para tela OTP
- **USSD:** `{ "status": "aguarda_ussd", "emola": { "pending_ussd": true } }` → polling USSD
- **Login:** `{ "status": "precisa_login" }` → fluxo de login
- **Erro:** `{ "message": "texto do erro" }`

### POST `/api/checkout/vendas/:id/confirmar`
- **Sucesso:** `200` com qualquer body → tela de sucesso
- **Erro:** `4xx` com `{ "message": "..." }`

### POST `/api/contas/:phone/verificar-otp`
- **Logado:** `{ "status": "logado" }` → continua checkout
- **USSD:** `{ "status": "aguarda_ussd" }` → polling
- **Erro:** `{ "message": "..." }`

### POST `/api/contas/:phone/confirmar-ussd`
- **Logado:** `{ "status": "logado" }` → continua checkout
- **Pendente:** `{ "status": "pendente" }` → continua polling
- **Falhou:** `{ "status": "falhou" }` → volta ao início

## Personalização

### Cores
Edite o objeto `CONFIG.COLOR` no `index.html` para mudar o esquema de cores.
Todas as classes são Tailwind — troque `orange` por `blue`, `indigo`, `emerald`, etc.

### Produtos
Crie produtos via API ou diretamente no Map `produtos` em `server.js`.
O frontend carrega dados de `GET /api/produtos/:id` automaticamente.

### Facebook Pixel
Configure `pixel_id_meta` no produto para ativar tracking automático.

## Criar um produto

Adicione ao `server.js`:

```javascript
produtos.set('meu-produto-id', {
  id: 'meu-produto-id',
  nome: 'Nome do Produto',
  descricao: 'Descrição',
  preco: '500.00',
  foto: 'https://exemplo.com/foto.jpg',
  pixel_id_meta: '',
  dono_username: 'admin',
});
```

Aceder: `http://localhost:3000/checkout/meu-produto-id`
