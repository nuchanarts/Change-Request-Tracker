import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// One Apps Script project serves several sheets (EHP + EHPv2, 2026-12-16): ?app=<key> picks the sheet.
// The worst bug here is writing to the wrong sheet, so routing is tested on the real Code.js.

const src = (p) => readFileSync(new URL(`../../src/server/${p}`, import.meta.url), 'utf8');

function load(props) {
  const opened = [];
  const caches = { script: new Map(), user: new Map() };
  const fakeCache = (m) => ({
    get: (k) => (m.has(k) ? m.get(k) : null),
    put: (k, v) => m.set(k, v),
    remove: (k) => m.delete(k),
  });
  const sandbox = {
    console,
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null }) },
    SpreadsheetApp: {
      openById: (id) => {
        opened.push(id);
        if (id === 'no-access') throw new Error('denied');
        return { getId: () => id, getName: () => 'sheet ' + id };
      },
    },
    CacheService: {
      getScriptCache: () => fakeCache(caches.script),
      getUserCache: () => fakeCache(caches.user),
    },
    LockService: { getScriptLock: () => ({}) },
    Session: {
      getActiveUser: () => ({ getEmail: () => 'a@example.com' }),
      getEffectiveUser: () => ({ getEmail: () => 'a@example.com' }),
    },
    Utilities: { formatDate: () => '2026-12-16' },
    makeRepo: (deps) => ({ deps }),
  };
  vm.createContext(sandbox);
  vm.runInContext(src('Config.js'), sandbox);
  vm.runInContext(src('Code.js'), sandbox);
  // A probe API: reports which sheet the request opened and whether LINE is on, without touching data.
  vm.runInContext(
    `function Api_probe(arg) {
       return guard_(function (ctx) {
         ctx.repo.deps.cache.put('k', 'v');
         ctx.repo.deps.userCache.put('u', 'v');
         return { ok: true, id: ctx.ss.getId(), line: lineNotifyOn_(), arg: arg };
       });
     }`,
    sandbox,
  );
  return { sandbox, opened, caches };
}

describe('Api_run routes each app to its own sheet', () => {
  let env;
  beforeEach(() => {
    env = load({ SPREADSHEET_ID: 'main-id', SPREADSHEET_ID_EHPV2: 'v2-id' });
  });

  it('no app → the main sheet, LINE on', () => {
    const r = env.sandbox.Api_run('', 'Api_probe', 7);
    expect(r).toMatchObject({ ok: true, id: 'main-id', line: true, arg: 7 });
    expect(env.opened).toEqual(['main-id']);
  });

  it('ehpv2 → the EHPv2 sheet, LINE off (no แมวส้ม there)', () => {
    const r = env.sandbox.Api_run('ehpv2', 'Api_probe', { x: 1 });
    expect(r).toMatchObject({ ok: true, id: 'v2-id', line: false, arg: { x: 1 } });
    expect(env.opened).toEqual(['v2-id']);
  });

  it('app key is case-insensitive and trimmed', () => {
    expect(env.sandbox.Api_run(' EHPv2 ', 'Api_probe').id).toBe('v2-id');
  });

  it('an unknown app opens no sheet at all (never falls back to the main one)', () => {
    const r = env.sandbox.Api_run('ehpv3', 'Api_probe');
    expect(r).toMatchObject({ ok: false, code: 'CONFIG' });
    expect(env.opened).toEqual([]);
  });

  it('only Api_* functions can be called through Api_run', () => {
    for (const name of ['context_', 'Api_run', 'weeklyDigest', 'Api_nope', 'constructor', '']) {
      expect(env.sandbox.Api_run('', name)).toMatchObject({ ok: false });
    }
    expect(env.opened).toEqual([]);
  });

  it('EHPv2 without its SPREADSHEET_ID_EHPV2 property fails instead of using the main sheet', () => {
    const e = load({ SPREADSHEET_ID: 'main-id' });
    expect(e.sandbox.Api_run('ehpv2', 'Api_probe')).toMatchObject({ ok: false, code: 'CONFIG' });
    expect(e.opened).toEqual([]);
  });

  it('cache keys of EHPv2 never collide with the main app', () => {
    env.sandbox.Api_run('', 'Api_probe');
    env.sandbox.Api_run('ehpv2', 'Api_probe');
    expect([...env.caches.script.keys()].sort()).toEqual(['ehpv2:k', 'k']);
    expect([...env.caches.user.keys()].sort()).toEqual(['ehpv2:u', 'u']);
  });

  it('direct Api_* calls (older pages) keep using the main sheet', () => {
    expect(env.sandbox.Api_probe().id).toBe('main-id');
  });
});
