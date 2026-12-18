# ─── Segurança: o que NÃO vai para a Vercel ───────────────────────
# A Vercel serve QUALQUER ficheiro do repositório como estático e faz
# isso ANTES de aplicar os rewrites (docs: "precedence is given to the
# filesystem prior to rewrites being applied"). Ou seja: o 404 que o
# Express devolve em /server.js NÃO protege o domínio quando o deploy é
# na Vercel — o CDN responde primeiro.
#
# Por isso os ficheiros que não são precisos em runtime ficam de fora
# do upload e passam a dar 404/not found, sem depender do Express.
#
# NÃO colocar aqui: api/, server.js, package.json, package-lock.json,
# index.html, landing.html, dashboard.html, css/, js/, media/, vercel.json.
render.yaml
migrate.mjs
supabase/
# documentação e ficheiros de trabalho
*.md
*.docx
*.doc
projecto/
tools/
.gitignore
# lixo local / editor
.DS_Store
Thumbs.db
*.log
.env
.env.*
