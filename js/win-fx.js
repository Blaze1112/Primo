/* ═══════════════════════════════════════════════════════════════════
   WIN MODE — efeitos especiais (moldura festiva + confetes animados)
   -------------------------------------------------------------------
   Carregado SÓ pelo win.html. Desenha balões, estrelas, fitas, notas,
   corações e confetes num canvas fixo por cima do fundo, e expõe
   window.__winFx.burst(n) para a explosão do sucesso (o checkout chama-o
   quando o pagamento é confirmado).

   Regras:
   • nada de pedidos ao servidor — é tudo canvas 2D;
   • respeita prefers-reduced-motion (fica tudo parado);
   • as camadas têm pointer-events:none (nunca bloqueiam cliques).
   ═══════════════════════════════════════════════════════════════════ */

/* ═══════════════════════════════════════════════════════════════════
   WIN MODE — motor dos efeitos especiais
   -------------------------------------------------------------------
   Balões a subir, estrelas/fitas/notas/confetes a cair, e uma
   explosão festiva quando o pagamento é confirmado.
   Canvas 2D puro: zero dependências, zero pedidos ao servidor.
   ═══════════════════════════════════════════════════════════════════ */
(function () {
  const cv = document.getElementById('fx-confetti');
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!cv || reduce) return;

  const ctx = cv.getContext && cv.getContext('2d');
  if (!ctx) return;   // browser sem canvas: a página funciona na mesma
  const DPR = Math.min(window.devicePixelRatio || 1, 2);
  let W = 0, H = 0;

  function size() {
    W = window.innerWidth; H = window.innerHeight;
    cv.width = Math.round(W * DPR);
    cv.height = Math.round(H * DPR);
    cv.style.width = W + 'px';
    cv.style.height = H + 'px';
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }
  size();
  window.addEventListener('resize', size);

  const COLORS = ['#facc15', '#fbbf24', '#f59e0b', '#f472b6', '#fb7185', '#f43f5e', '#10b981', '#34d399'];
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = a => a[(Math.random() * a.length) | 0];
  const KINDS = ['balloon', 'balloon', 'star', 'star', 'ribbon', 'note', 'heart', 'confetti'];

  // WIN MODE (refinamento visual): com WIN_FX_STILL não há chuva contínua —
  // o canvas fica vazio e só a explosão do sucesso desenha alguma coisa.
  const STILL = window.WIN_FX_STILL === true;
  const alive = [];
  const MAX = STILL ? 0 : (window.innerWidth < 640 ? 22 : 40);

  function make(opts) {
    opts = opts || {};
    const kind = opts.kind || pick(KINDS);
    const balloon = kind === 'balloon';
    return {
      kind: kind,
      x: opts.x != null ? opts.x : rand(-20, W + 20),
      y: opts.y != null ? opts.y : (balloon ? H + rand(20, 220) : rand(-H * 0.8, -30)),
      r: opts.r != null ? opts.r : (balloon ? rand(10, 22) : rand(5, 11)),
      color: opts.color || pick(COLORS),
      rot: rand(0, Math.PI * 2),
      vrot: rand(-0.025, 0.025),
      sway: rand(8, 30),
      phase: rand(0, Math.PI * 2),
      speed: opts.speed || (balloon ? rand(0.15, 0.45) : rand(0.4, 1.15)),
      alpha: opts.alpha != null ? opts.alpha : 1,
      once: !!opts.once,
    };
  }

  for (let i = 0; i < MAX; i++) alive.push(make());

  /* ── desenho de cada tipo ─────────────────────────────────────── */

  function drawBalloon(p) {
    const r = p.r;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot * 0.22);
    ctx.globalAlpha = p.alpha;

    // fio
    ctx.strokeStyle = 'rgba(255,255,255,.32)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, r * 1.15);
    ctx.bezierCurveTo(r * 0.55, r * 1.9, -r * 0.55, r * 2.4, 0, r * 3.0);
    ctx.stroke();

    // corpo
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 0.86, r, 0, 0, Math.PI * 2);
    ctx.fill();

    // nó
    ctx.beginPath();
    ctx.moveTo(-r * 0.16, r * 0.94);
    ctx.lineTo(r * 0.16, r * 0.94);
    ctx.lineTo(0, r * 1.2);
    ctx.closePath();
    ctx.fill();

    // brilho
    ctx.globalAlpha = p.alpha * 0.55;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.ellipse(-r * 0.3, -r * 0.34, r * 0.24, r * 0.16, -0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function starPath(r, inner) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const ang = -Math.PI / 2 + i * Math.PI / 5;
      const rad = i % 2 ? r * inner : r;
      ctx.lineTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
    }
    ctx.closePath();
  }

  function drawStar(p) {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.globalAlpha = p.alpha;
    ctx.fillStyle = p.color;
    starPath(p.r, 0.45);
    ctx.fill();
    ctx.restore();
  }

  function drawRibbon(p) {
    ctx.save();
    ctx.globalAlpha = p.alpha;
    ctx.strokeStyle = p.color;
    ctx.lineWidth = Math.max(1.8, p.r * 0.28);
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i <= 7; i++) {
      const t = i / 7;
      const x = p.x + Math.sin(p.phase + t * 5.5) * p.r * 1.7;
      const y = p.y + t * p.r * 3.4;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawNote(p) {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot * 0.6);
    ctx.globalAlpha = p.alpha;
    ctx.fillStyle = p.color;
    ctx.font = (p.r * 2.4).toFixed(1) + 'px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('♪', 0, 0);
    ctx.restore();
  }

  function drawHeart(p) {
    const r = p.r;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot * 0.4);
    ctx.globalAlpha = p.alpha;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.moveTo(0, r * 0.9);
    ctx.bezierCurveTo(-r * 1.6, -r * 0.3, -r * 0.7, -r * 1.4, 0, -r * 0.5);
    ctx.bezierCurveTo(r * 0.7, -r * 1.4, r * 1.6, -r * 0.3, 0, r * 0.9);
    ctx.fill();
    ctx.restore();
  }

  function drawConfetti(p) {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.globalAlpha = p.alpha;
    ctx.fillStyle = p.color;
    ctx.fillRect(-p.r * 0.5, -p.r * 0.28, p.r, p.r * 0.56);
    ctx.restore();
  }

  const DRAW = {
    balloon: drawBalloon, star: drawStar, ribbon: drawRibbon,
    note: drawNote, heart: drawHeart, confetti: drawConfetti,
  };

  function draw(p) { (DRAW[p.kind] || drawConfetti)(p); }

  /* ── ciclo ────────────────────────────────────────────────────── */

  function respawn(p) {
    Object.assign(p, make({ kind: p.kind, color: pick(COLORS) }));
  }

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(3, (now - last) / 16.67) || 1;   // normaliza ~60fps
    last = now;
    ctx.clearRect(0, 0, W, H);
    for (let i = alive.length - 1; i >= 0; i--) {
      const p = alive[i];
      p.phase += 0.02 * dt;
      p.rot += p.vrot * dt;
      if (p.kind === 'balloon') {
        p.y -= p.speed * dt;
        p.x += Math.sin(p.phase) * 0.45 * dt;
      } else {
        p.y += p.speed * dt;
        p.x += Math.sin(p.phase) * 0.8 * dt;
      }
      draw(p);
      const gone = p.y < -260 || p.y > H + 320 || p.x < -160 || p.x > W + 160;
      if (gone) {
        if (p.once) alive.splice(i, 1);
        else respawn(p);
      }
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  /* ── explosão festiva (chamar no sucesso) ─────────────────────── */
  function burst(n) {
    n = n || 70;
    for (let i = 0; i < n; i++) {
      let p;
      if (Math.random() < 0.3) {
        p = make({ kind: 'balloon', r: rand(12, 26), speed: rand(0.5, 1.5), y: H + rand(10, 220), once: true });
      } else {
        p = make({ x: rand(W * 0.05, W * 0.95), y: rand(-260, -10), r: rand(6, 16), speed: rand(1.2, 3.4), once: true });
      }
      p.vrot = rand(-0.06, 0.06);
      alive.push(p);
    }
  }

  window.__winFx = { burst: burst };
  if (!STILL) setTimeout(function () { burst(26); }, 450);
})();
