const test = require('node:test');
const assert = require('node:assert/strict');

test('app loads', () => {
  const app = require('../server.js');
  assert.equal(typeof app, 'function');
});
