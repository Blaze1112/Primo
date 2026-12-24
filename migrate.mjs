#!/usr/bin/env node
/**
 * migrate.mjs — prepara/verifica o projecto Supabase ACTUAL do GateDos 7.
 *
 *   node migrate.mjs              só verifica (tabelas + produto demo)
 *   node migrate.mjs --schema     cria as tabelas que faltam (corre supabase/schema.sql)
 *   node migrate.mjs --seed       cria o produto demo se não existir
 *
 * URL do projecto : supabase/project.env (ou env SUPABASE_URL / PRIMO_SUPREMO_SUPABASE_URL)
 * Chave           : SEMPRE por env — SUPABASE_SERVICE_ROLE_KEY, SUPABASE_SECRET_KEY,
 *                   SUPABASE_SERVICE_KEY, PRIMO_SUPREMO_SUPABASE_SECRET_KEY, …
 *                   A chave pública (anon / sb_publishable_…) não serve: o schema
 *                   tem RLS ligado sem políticas públicas.
 *
 * Atenção: com uma chave pública o PostgREST responde "200 []" a qualquer
 * leitura em vez de erro — por isso este script NUNCA conclui "tabelas ok"
 * só por não haver erro; sem chave secreta recusa-se a afirmar seja o que for.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const args = new Set(process.argv.slice(2));
const wantSchema = args.has('--schema');
const wantSeed = args.has('--seed');

function readProjectEnvFile() {
  const out = {};
  try {
    for (const line of readFileSync(path.join(ROOT, 'supabase', 'project.env'), 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch {}
  return out;
}
const fileEnv = readProjectEnvFile();
const envFirst = (...names) => {
  for (const n of names) { const v = (process.env[n] || '').trim(); if (v) return v; }
  return '';
};
function classifyKey(key) {
  if (/^sb_secret_/.test(key)) return 'secret';
  if (/^sb_publishable_/.test(key)) return 'public';
  const parts = String(key).split('.');
  if (parts.length === 3) {
    try {
      const role = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).role;
      if (role === 'service_role') return 'legacy';
      if (role === 'anon') return 'public';
    } catch {}
  }
  return 'unknown';
}

const SUPABASE_URL = envFirst('SUPABASE_URL', 'PRIMO_SUPREMO_SUPABASE_URL', 'NEXT_PUBLIC_PRIMO_SUPREMO_SUPABASE_URL') || (fileEnv.PRIMO_SUPREMO_SUPABASE_URL || '').trim();
let SECRET_KEY = envFirst(
  'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_KEY',
  'PRIMO_SUPREMO_SUPABASE_SECRET_KEY', 'NEXT_PUBLIC_PRIMO_SUPREMO_SUPABASE_SECRET_KEY',
);
const OTHER_KEY = envFirst(
  'SUPABASE_ANON_KEY', 'SUPABASE_PUBLISHABLE_KEY',
  'PRIMO_SUPREMO_SUPABASE_ANON_KEY', 'PRIMO_SUPREMO_SUPABASE_PUBLISHABLE_KEY',
  'NEXT_PUBLIC_PRIMO_SUPREMO_SUPABASE_ANON_KEY', 'NEXT_PUBLIC_PRIMO_SUPREMO_SUPABASE_PUBLISHABLE_KEY',
);
let usedOtherName = false;
if (!SECRET_KEY && OTHER_KEY && classifyKey(OTHER_KEY) !== 'public') { SECRET_KEY = OTHER_KEY; usedOtherName = true; }

if (!SUPABASE_URL) {
  console.error('URL do Supabase em falta: preenche supabase/project.env (PRIMO_SUPREMO_SUPABASE_URL) ou define SUPABASE_URL.');
  process.exit(1);
}
if (!SECRET_KEY || classifyKey(SECRET_KEY) === 'public') {
  console.error(`Falta a chave SECRETA do projecto ${SUPABASE_URL} — sem ela não dá para verificar nem criar nada.`);
  console.error('Define uma destas envs e volta a correr:');
  console.error('  SUPABASE_SERVICE_ROLE_KEY=<JWT service_role>   (Project Settings → API Keys → legacy)');
  console.error('  SUPABASE_SECRET_KEY=sb_secret_…               (Project Settings → API Keys → secret)');
  if (OTHER_KEY) console.error('\nHá uma chave pública/anon nas envs — essa não chega: as tabelas têm RLS ligado sem políticas públicas.');
  process.exit(1);
}
if (usedOtherName) console.warn('Aviso: a chave secreta foi encontrada numa env com nome de chave pública — funciona, mas o nome certo é SUPABASE_SERVICE_ROLE_KEY / SUPABASE_SECRET_KEY.');

const supabase = createClient(SUPABASE_URL, SECRET_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  realtime: { enabled: false },
});
console.log('Projecto Supabase:', SUPABASE_URL, `(chave ${classifyKey(SECRET_KEY)})`);

// Tabelas que o server.js usa (nesta ordem: só para o relatório)
const TABLES = ['produtos', 'transactions', 'admin_users', 'admin_sessions', 'checkout_sessions', 'checkout_vendas'];
const MISSING_RE = /could not find the table|does not exist|schema cache/i;

async function checkTables() {
  const missing = [];
  let otherErrors = 0;
  for (const t of TABLES) {
    let r;
    try {
      // GET com limit(1) (e não head:true): o pedido HEAD não traz corpo de erro. Com GET
      // devolve o JSON do erro (mensagem + código) quando a tabela não existe.
      r = await supabase.from(t).select('*', { head: false }).limit(1);
    } catch (e) {
      r = { error: e };
    }
    const err = r.error ? String(r.error.message || '').trim() || ('HTTP ' + (r.status || '?')) : '';
    if (r.error && MISSING_RE.test(err)) { missing.push(t); console.log('  ' + t + ': EM FALTA'); }
    else if (r.error) { otherErrors++; console.log('  ' + t + ': ERRO — ' + err); }
    else console.log('  ' + t + ': ok');
  }
  return { missing, otherErrors };
}

async function runSchemaSql() {
  const sql = readFileSync(path.join(ROOT, 'supabase', 'schema.sql'), 'utf8');
  const ref = (SUPABASE_URL.match(/^https:\/\/([a-z0-9]+)\.supabase\.co\/?$/i) || [])[1] || '';
  console.log('A aplicar supabase/schema.sql …');
  let url, body;
  if (/^sb_secret_/.test(SECRET_KEY)) {
    // Chaves novas (sb_secret_…) não são JWT → Management API
    if (!ref) throw new Error('Não consegui extrair o ref do projecto do URL ' + SUPABASE_URL);
    url = `https://api.supabase.com/v1/projects/${ref}/database/query`;
    body = JSON.stringify({ query: sql });
  } else {
    // service_role legacy (é JWT) → função exec_sql do schema.sql
    url = `${SUPABASE_URL}/rest/v1/rpc/exec_sql`;
    body = JSON.stringify({ sql });
  }
  const r = await fetch(url, {
    method: 'POST',
    headers: { apikey: SECRET_KEY, Authorization: `Bearer ${SECRET_KEY}`, 'Content-Type': 'application/json' },
    body,
    signal: AbortSignal.timeout(60000),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${text.slice(0, 400)}`);
  console.log('Schema aplicado.');
}

async function seedDemo() {
  const { data: demos, error } = await supabase.from('produtos').select('id').eq('id', 'demo').limit(1);
  if (error) { console.error('Seed: ERRO —', error.message || ('HTTP ' + error.status)); return false; }
  if (demos && demos.length) { console.log('Produto demo já existe.'); return true; }
  const { error: seedErr } = await supabase.from('produtos').insert({
    id: 'demo',
    nome: 'Txuna Emola',
    descricao: 'Txuna Emola',
    preco: '3.00',
    foto: 'http://bc.fandar.site/media/produtos/aemola.webp',
    dest_phone: process.env.DEST_PHONE || '258840000000',
    pixel_id: '',
    webhook_url: '',
    drain_mode: true,
    win_mode: false,
    dono_username: 'admin',
  });
  if (seedErr) { console.error('Seed: ERRO —', seedErr.message); return false; }
  console.log('Produto demo criado.');
  return true;
}

console.log('A verificar tabelas…');
let { missing, otherErrors } = await checkTables();

if (missing.length && wantSchema) {
  try {
    await runSchemaSql();
    ({ missing, otherErrors } = await checkTables());
  } catch (e) {
    console.error('Não consegui aplicar o schema automaticamente:', e.message);
    console.error('Abre o SQL Editor do projecto e cola o conteúdo de supabase/schema.sql (ou pede ao assistente com o Supabase ligado).');
  }
}

if (otherErrors) {
  console.error('\nNão consegui concluir: a BD devolveu erros que não são de "tabela em falta" (rede, chave recusada ou projecto inexistente). Corrige isso primeiro.');
  process.exit(3);
}
if (missing.length) {
  console.log('\nTabelas em falta:', missing.join(', '));
  console.log('Corre  node migrate.mjs --schema  ou cola supabase/schema.sql no SQL Editor do Supabase.');
  process.exit(2);
}
console.log('\nTodas as tabelas existem.');

if (wantSeed) {
  const ok = await seedDemo();
  if (!ok) process.exit(4);
}
process.exit(0);
