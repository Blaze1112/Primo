// Handler da Vercel: re-exporta a app Express do server.js.
// O server.js detecta process.env.VERCEL=1 e NÃO faz listen —
// a Vercel chama a app directamente como handler (req, res).
module.exports = require('../server.js');
