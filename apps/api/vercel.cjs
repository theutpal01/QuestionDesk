'use strict';

// Vercel's Express adapter was packaging the TypeScript source as ESM while
// loading the generated function as CommonJS. Load the CommonJS build instead.
const { app } = require('./dist/server.js');

module.exports = app;
