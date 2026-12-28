import { randomBytes } from 'node:crypto';
const fixturePassword = randomBytes(24).toString('hex');
process.env.FIXTURE_PASSWORD = fixturePassword;
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'file:./auth.test.db';

import { test } from 'node:test';
import assert from 'node:assert';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import { prisma, resetPrismaClient } from '../prisma.js';

async function resetDbAndSeed() {
  fs.closeSync(fs.openSync(process.env.DATABASE_URL!.slice(7), 'a'));
      execSync('npx prisma db push --force-reset --accept-data-loss', {
    env: { ...process.env, DATABASE_URL: 'file:./auth.test.db' },
    stdio: 'pipe',
  });
  execSync('node --import tsx prisma/seed.ts', {
    env: { ...process.env, DATABASE_URL: 'file:./auth.test.db' },
    stdio: 'pipe',
  });
  await resetPrismaClient();
}

test('auth routes', async (t) => {
  let app: any;

  t.before(async () => {
    try {
      await resetDbAndSeed();
      const { buildApp } = await import('../app.js');
      app = await buildApp();
    } catch (err: any) {
      console.error('Test database setup failed:', err.stdout?.toString() || err.message);
      throw err;
    }
  });

  t.after(async () => {
    if (app) await app.close();
    await resetPrismaClient();
    try {
      if (fs.existsSync('auth.test.db')) fs.unlinkSync('auth.test.db');
      if (fs.existsSync('auth.test.db-journal')) fs.unlinkSync('auth.test.db-journal');
    } catch {
      /* ignore */
    }
  });

  await t.test('POST /api/auth/login - valid admin credentials', async () => {
    const started = Date.now();
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: '192.0.2.21',
      headers: { 'x-forwarded-for': '198.51.100.34' },
      payload: {
        username: 'admin',
        password: fixturePassword,
      },
    });

    assert.strictEqual(response.statusCode, 200);
    const body = JSON.parse(response.body);
    assert.strictEqual(body.username, 'admin');
    assert.strictEqual(body.role, 'ADMIN');

    const cookies = response.headers['set-cookie'];
    assert.ok(cookies);
    const cookieHeader = Array.isArray(cookies) ? cookies[0] : cookies;
    assert.ok(cookieHeader.includes('token='));
    const [event] = await prisma.systemLog.findMany();
    assert.equal(event.username, 'admin');
    assert.equal(event.ip, '192.0.2.21');
    assert.ok(event.occurredAt.getTime() >= started - 1000 && event.occurredAt.getTime() <= Date.now());
  });

  await t.test('POST /api/auth/login - invalid credentials', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: {
        username: 'admin',
        password: 'wrongpassword',
      },
    });

    assert.strictEqual(response.statusCode, 401);
    const body = JSON.parse(response.body);
    assert.ok(body.error);
    assert.equal(await prisma.systemLog.count(), 1);
  });

  await t.test('GET /api/auth/me - without token', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
    });

    assert.strictEqual(response.statusCode, 401);
  });

  await t.test('GET /api/auth/me - with token', async () => {
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: {
        username: 'admin',
        password: fixturePassword,
      },
    });

    const cookies = loginRes.headers['set-cookie'];
    const cookieHeader = Array.isArray(cookies) ? cookies[0] : cookies;
    if (!cookieHeader) {
      throw new Error('Cookie header not found');
    }
    const tokenCookie = cookieHeader.split(';')[0];

    const meRes = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: {
        cookie: tokenCookie,
      },
    });

    assert.strictEqual(meRes.statusCode, 200);
    assert.equal(await prisma.systemLog.count(), 2);
    const body = JSON.parse(meRes.body);
    assert.strictEqual(body.username, 'admin');
    assert.strictEqual(body.role, 'ADMIN');
  });

  await t.test('POST /api/auth/logout', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
    });

    assert.strictEqual(response.statusCode, 200);
    const cookies = response.headers['set-cookie'];
    assert.ok(cookies);
    const cookieHeader = Array.isArray(cookies) ? cookies[0] : cookies;
    assert.ok(cookieHeader.includes('Max-Age=0') || cookieHeader.includes('Expires='));
  });

  await t.test('system logs enforce roles and filter newest first with a stable cursor', async () => {
    const url = '/api/admin/system-logs';
    const accounts = await prisma.user.findMany({ select: { id: true, username: true, role: true } });
    const token = (role: string) => 'token=' + app.jwt.sign(accounts.find(account => account.role === role)!);
    assert.equal((await app.inject({ url })).statusCode, 401);
    assert.equal((await app.inject({ url, headers: { cookie: token('VIEWER') } })).statusCode, 403);
    const headers = { cookie: token('ADMIN') };
    const occurredAt = new Date();
    await prisma.systemLog.createMany({ data: Array.from({ length: 52 }, (_, i) => ({
      category: 'assets', action: 'delete.room', occurredAt, detail: String(i)
    })) });
    const first = (await app.inject({ url: url + '?category=assets', headers })).json();
    assert.equal(first.events.length, 50);
    assert.equal(first.events[0].detail, '51');
    const second = (await app.inject({ url: url + '?category=assets&before=' + first.nextBefore, headers })).json();
    assert.deepEqual(second.events.map((row: {detail:string}) => row.detail), ['1', '0']);
    assert.equal(second.nextBefore, null);
  });

  await t.test('Account administration, session revocation and access logs', async () => {
    const path = '/api/admin/accounts';
    const login = (username: string, password = fixturePassword) =>
      app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });
    const cookie = (res: any) => res.headers['set-cookie'].split(';')[0];
    const admin = cookie(await login('admin'));
    const call = (token: string, method = 'GET', url = path, payload?: object) =>
      app.inject({ method, url, headers: { cookie: token }, payload });
    const list = async () => (await call(admin)).json();
    const me = (await list()).find((u: any) => u.username === 'admin');
    assert(me.lastLogin && !me.disabled);
    assert.equal((await app.inject({ url: path })).statusCode, 401);
    for (const patch of [{ disabled: true }, { role: 'VIEWER' }, { password: fixturePassword }]) {
      assert.equal((await call(admin, 'PATCH', path + '/' + me.id, { sessionVersion: 0, ...patch })).statusCode, 403);
    }
    const create = { username: 'ops-test', password: fixturePassword };
    for (const bad of [{ role: 'ROOT' }, { username: ' ' }, { password: '' }]) {
      assert.equal((await call(admin, 'POST', path, { ...create, ...bad })).statusCode, 400);
    }
    assert.equal((await call(admin, 'POST', path, create)).statusCode, 201);
    assert.equal((await call(admin, 'POST', path, create)).statusCode, 409);
    const target = (await list()).find((u: any) => u.username === create.username);
    assert.equal(target.role, 'VIEWER');
    assert.equal(target.lastLogin, null);
    assert(!JSON.stringify(await list()).includes('password'));
    const url = path + '/' + target.id;
    const patch = (sessionVersion: number, data: object) => call(admin, 'PATCH', url, { sessionVersion, ...data });
    const viewer = cookie(await login(create.username));
    assert.equal((await call(viewer)).statusCode, 403);
    assert.equal((await call(viewer, 'POST', path, create)).statusCode, 403);
    assert.equal((await call(viewer, 'PATCH', url, { role: 'ADMIN', sessionVersion: 0 })).statusCode, 403);
    assert.equal((await patch(0, { role: 'ADMIN', disabled: false })).statusCode, 400);
    assert.equal((await patch(0, { disabled: true })).statusCode, 200);
    assert.equal((await login(create.username)).statusCode, 401);
    assert.equal((await patch(0, { disabled: false })).statusCode, 409);
    assert.equal((await patch(1, { disabled: false })).statusCode, 200);
    assert.equal((await call(viewer, 'GET', '/api/auth/me')).statusCode, 401);
    const fresh = cookie(await login(create.username));
    assert.equal((await patch(2, { role: 'ADMIN' })).statusCode, 200);
    assert.equal((await call(fresh)).statusCode, 401);
    const otherAdmin = cookie(await login(create.username));
    assert.equal((await call(otherAdmin)).statusCode, 200);
    const replacement = randomBytes(2).toString('hex');
    assert.equal((await patch(3, { password: replacement })).statusCode, 200);
    assert.equal((await call(otherAdmin)).statusCode, 401);
    assert.equal((await login(create.username)).statusCode, 401);
    assert.equal((await patch(4, { role: 'VIEWER' })).statusCode, 200);
    const self = cookie(await login(create.username, replacement));
    const change = (currentPassword: string) => call(self, 'PUT', '/api/auth/password', { currentPassword, password: fixturePassword.repeat(7) });
    assert.equal((await change('incorrect')).statusCode, 403);
    assert.equal((await change(replacement)).statusCode, 200);
    assert.equal((await call(self, 'GET', '/api/auth/me')).statusCode, 401);
    assert.equal((await login(create.username,fixturePassword.repeat(7))).statusCode, 200);
    const logs = await prisma.systemLog.findMany({ where: { action: { startsWith: 'account.' } }, orderBy: { id: 'asc' } });
    assert.deepEqual(logs.map(e => e.action), ['create','disable','enable','role','reset','role','password'].map(a => 'account.' + a));
    assert(logs.every(e => e.detail?.includes(create.username) && e.ip && e.userId));
    assert(!JSON.stringify(logs).includes(replacement) && !JSON.stringify(logs).includes(fixturePassword));
  });

  await t.test('revoked cookies cannot read protected resources, regardless of the invalidated field', async () => {
    const user = await prisma.user.findUniqueOrThrow({
      where: { username: 'admin' }, select: { id: true, username: true, role: true, sessionVersion: true }
    });
    const headers = { cookie: 'token=' + app.jwt.sign(user) };
    const routes = ['/api/auth/me','/api/admin/system-logs','/api/admin/accounts','/api/rooms',
      '/api/racks','/api/asset-models','/api/devices','/api/device-connections','/api/export/json',
      '/api/guide/overrides','/api/status/overview','/api/sync/zabbix/status',
      '/api/operations/events','/api/operations/inspections'];
    const {id, ...original} = user;
    for (const change of [{role:'VIEWER'}, {username:'renamed'}, {sessionVersion:user.sessionVersion+1}, {disabled:true}]) {
      await prisma.user.update({where:{id}, data:{...original, disabled:false, ...change}});
      for (const url of routes) assert.equal((await app.inject({url, headers})).statusCode, 401, url);
    }
  });
});
