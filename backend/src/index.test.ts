process.env.NODE_ENV = 'test';
import { test } from 'node:test';
import assert from 'node:assert';
import { buildApp } from './app.js';

test('health check returns ok', async (t) => {
  const app = await buildApp();
  
  const response = await app.inject({
    method: 'GET',
    url: '/health'
  });
  
  assert.strictEqual(response.statusCode, 200);
  assert.deepStrictEqual(JSON.parse(response.body), { status: 'ok' });
  
  await app.close();
});
