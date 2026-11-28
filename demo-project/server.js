// Tiny demo API. express is deliberately NOT installed, so the first `npm test` fails
// ("Cannot find module 'express'") and shows the failed-step card on the glasses.
const express = require('express');

const app = express();
app.get('/', (_req, res) => res.json({ ok: true }));
module.exports = app;
if (require.main === module) app.listen(3000, () => console.log('demo-api on :3000'));
