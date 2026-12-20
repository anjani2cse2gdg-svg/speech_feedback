'use strict';
/* Vercel entry point: every /api/* request is handled by the shared handler. */
const { handle } = require('../lib/handler');

module.exports = function (req, res) {
  return handle(req, res);
};
