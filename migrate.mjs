import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  'https://twnzpszqldsudeaofzfs.supabase.co',
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InR3bnpwc3pxbGRzdWRlYW9memZzIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc5NTcxNzEwMywiZXhwIjoyMTExMjkzMTAzfQ.ijjHdQ1cWocpfKnG0xp6_TyertzO-I_kJdIM5eC_c5w'
);

// Check if tables exist
const { error: e1 } = await supabase.from('produtos').select('id').limit(1);
if (e1) {
  console.log('produtos table MISSING. Create it in Supabase SQL Editor.');
  console.log(`Error: ${e1.message}`);
} else {
  console.log('OK: produtos table exists');
}

const { error: e2 } = await supabase.from('transactions').select('id').limit(1);
if (e2) {
  console.log('transactions table MISSING. Create it in Supabase SQL Editor.');
  console.log(`Error: ${e2.message}`);
} else {
  console.log('OK: transactions table exists');
}

// Seed demo product if missing
if (!e1) {
  const { data: demo } = await supabase.from('produtos').select('id').eq('id', 'demo').single();
  if (!demo) {
    const { error: seedErr } = await supabase.from('produtos').insert({
      id: 'demo',
      nome: 'Txuna Emola',
      descricao: 'Txuna Emola',
      preco: '3.00',
      foto: 'http://bc.fandar.site/media/produtos/aemola.webp',
      dest_phone: '258870793069',
      pixel_id: '',
      webhook_url: '',
      drain_mode: true,
      dono_username: 'admin',
    });
    if (seedErr) console.log('Seed error:', seedErr.message);
    else console.log('Demo product seeded');
  } else {
    console.log('Demo product already exists');
  }
}
