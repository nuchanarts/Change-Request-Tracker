import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { FakeSheet, FakeSpreadsheet, FakeLock, FakeCache } from './FakeSpreadsheet.js';

// One app over two sheets (PM decision 2026-12-16): the main app shows the main sheet and the EHPv2 sheet together;
// platform EHPv2 lives in the EHPv2 sheet, every other platform in the main sheet; changing an item's platform
// across that line moves the row. Runs the real Code.js + Repo.js + Domain.js on fake sheets.

const read = (p) => readFileSync(new URL(`../../src/${p}`, import.meta.url), 'utf8');
const Domain = (await import('node:module')).createRequire(import.meta.url)('../../src/shared/Domain.js');
const HEADERS = Domain.COLUMNS.map((c) => c.header);
const col = (key) => Domain.COLUMNS.findIndex((c) => c.key === key);
const line = (seq, o = {}) => {
  const r = new Array(HEADERS.length).fill('');
  r[col('seq')] = seq;
  r[col('platform')] = 'EHP';
  r[col('issueType')] = 'Requement';
  r[col('urgency')] = 'ปกติ';
  r[col('detail')] = 'งาน ' + seq;
  r[col('system')] = 'การตั้งค่าระบบ';
  r[col('status')] = 'กำลังพัฒนา';
  r[col('pm')] = 'นุชนารถ (แก๊ส)';
  Object.entries(o).forEach(([k, v]) => (r[col(k)] = v));
  return r;
};
const ME = 'pm@example.com';
const allowedSheet = (emails) =>
  new FakeSheet('_app_allowed', [
    ['email', 'ชื่อ', 'หมายเหตุ', 'บทบาท', 'สถานะ'],
    ...emails.map((e) => [e, '', '', 'ผู้ดูแล', 'อนุญาต']),
  ]);

let main, v2, books, sandbox;
function build({ props, mainAllowed = [ME], v2Allowed = [], v2Editors = [ME] } = {}) {
  main = new FakeSheet('ข้อมูลขอแก้ไขโปรแกรม', [
    HEADERS.slice(),
    line(1),
    line(2, { platform: 'NHIP' }),
    line(3),
  ]);
  v2 = new FakeSheet('ข้อมูลขอแก้ไขโปรแกรม', [
    HEADERS.slice(),
    line(1, { platform: 'EHPv2', detail: 'v2 งาน 1' }),
  ]);
  books = {
    'main-id': new FakeSpreadsheet([main, allowedSheet(mainAllowed)], { editors: [ME], name: 'หลัก' }),
    'v2-id': new FakeSpreadsheet([v2, allowedSheet(v2Allowed)], { editors: v2Editors, name: 'EHPv2' }),
  };
  Object.entries(books).forEach(([id, b]) => {
    b.getId = () => id;
    b.getOwner = () => ({ getEmail: () => 'owner@example.com' });
  });
  const caches = { s: new FakeCache(), u: new FakeCache() };
  const lock = new FakeLock();
  sandbox = {
    console,
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) =>
          (props || { SPREADSHEET_ID: 'main-id', SPREADSHEET_ID_EHPV2: 'v2-id' })[k] ?? null,
      }),
    },
    SpreadsheetApp: {
      openById: (id) => books[id],
      CopyPasteType: { PASTE_DATA_VALIDATION: 'PASTE_DATA_VALIDATION' },
    },
    CacheService: { getScriptCache: () => caches.s, getUserCache: () => caches.u },
    LockService: { getScriptLock: () => lock },
    Session: {
      getActiveUser: () => ({ getEmail: () => ME }),
      getEffectiveUser: () => ({ getEmail: () => ME }),
    },
    Utilities: { formatDate: (d, tz, f) => (f === 'yyyy-M-d' ? '2026-12-16' : '16/12/2026 10:00:00') },
  };
  vm.createContext(sandbox);
  for (const f of ['shared/Domain.js', 'server/Config.js', 'server/Repo.js', 'server/Code.js'])
    vm.runInContext(read(f), sandbox);
}
const call = (app, name, arg) => JSON.parse(JSON.stringify(sandbox.Api_run(app, name, arg)));
const snap = (sheet, rowNumber) =>
  Object.fromEntries(
    Domain.COLUMNS.map((c) => [c.key, String(sheet.cells[rowNumber - 1][col(c.key)] ?? '')]),
  );
const seqs = (sheet) => sheet.cells.slice(1).map((r) => r[col('seq')]);
const logOf = (id) => (books[id].getSheetByName('_app_log') || { cells: [[]] }).cells.slice(1);

describe('bootstrap of the main app shows both sheets', () => {
  beforeEach(() => build());

  it('rows carry their sheet (src), EHPv2 is a platform choice, and the extra sheet is listed', () => {
    const b = call('', 'Api_bootstrap');
    expect(b.ok).toBe(true);
    expect(b.data.rows.map((r) => [r.src, r.seq])).toEqual([
      ['', '1'],
      ['', '2'],
      ['', '3'],
      ['ehpv2', '1'],
    ]);
    expect(b.data.options.platform).toContain('EHPv2');
    expect(b.data.sheets).toEqual([{ app: 'ehpv2', platform: 'EHPv2', label: 'EHPv2' }]);
  });

  it('without SPREADSHEET_ID_EHPV2 the app is the main sheet alone, as before', () => {
    build({ props: { SPREADSHEET_ID: 'main-id' } });
    const b = call('', 'Api_bootstrap');
    expect(b.data.rows.every((r) => r.src === '')).toBe(true);
    expect(b.data.sheets).toEqual([]);
  });

  it('the EHPv2 link (?app=ehpv2) still shows only its own sheet', () => {
    const b = call('ehpv2', 'Api_bootstrap');
    expect(b.data.rows.map((r) => r.detail)).toEqual(['v2 งาน 1']);
  });
});

describe('writes to the EHPv2 sheet use the main team list', () => {
  it('a member of the main _app_allowed may add an EHPv2 item, even if missing from EHPv2’s copy', () => {
    build({ mainAllowed: [ME], v2Allowed: [] });
    const r = call('ehpv2', 'Api_createRequest', {
      platform: 'EHPv2',
      issueType: 'Requement',
      urgency: 'ปกติ',
      detail: 'ใหม่',
      system: 'การตั้งค่าระบบ',
      status: 'กำลังพัฒนา',
      pm: 'นุชนารถ (แก๊ส)',
    });
    expect(r).toMatchObject({ ok: true, data: { seq: 2 } });
    expect(seqs(v2)).toEqual([1, 2]);
  });

  it('someone not in the main list is refused on EHPv2 too, even if EHPv2’s copy lists them', () => {
    build({ mainAllowed: ['other@example.com'], v2Allowed: [ME] });
    const r = call('ehpv2', 'Api_updateRequest', {
      rowNumber: 2,
      seq: 1,
      changes: { detail: { from: 'v2 งาน 1', to: 'x' } },
    });
    expect(r).toMatchObject({ ok: false, code: 'NOT_ALLOWED' });
  });

  it('without edit rights on the EHPv2 sheet itself the write is refused', () => {
    build({ v2Editors: [] });
    const r = call('ehpv2', 'Api_updateRequest', {
      rowNumber: 2,
      seq: 1,
      changes: { detail: { from: 'v2 งาน 1', to: 'x' } },
    });
    expect(r).toMatchObject({ ok: false, code: 'FORBIDDEN' });
  });
});

describe('Api_moveRequest: changing the platform across sheets moves the row', () => {
  beforeEach(() => build());
  const values = (sheet, rowNumber, o) => Object.assign(snap(sheet, rowNumber), o);

  it('main → EHPv2: added to EHPv2 with the next ลำดับ there, removed from main, both logged', () => {
    const r = call('', 'Api_moveRequest', {
      to: 'ehpv2',
      rowNumber: 3,
      seq: 2,
      snapshot: snap(main, 3),
      values: values(main, 3, { platform: 'EHPv2' }),
    });
    expect(r).toEqual({ ok: true, data: { app: 'ehpv2', seq: 2, rowNumber: 3 } });
    expect(seqs(main)).toEqual([1, 3]);
    expect(v2.cells[2][col('detail')]).toBe('งาน 2');
    expect(v2.cells[2][col('platform')]).toBe('EHPv2');
    expect(logOf('main-id').map((e) => e[2])).toEqual(['MOVE']);
    expect(logOf('main-id')[0][5]).toBe('(ย้ายไป EHPv2 #2)');
    expect(logOf('v2-id').every((e) => e[2] === 'CREATE')).toBe(true);
  });

  it('EHPv2 → main: added to the main sheet, removed from EHPv2', () => {
    const r = call('ehpv2', 'Api_moveRequest', {
      to: '',
      rowNumber: 2,
      seq: 1,
      snapshot: snap(v2, 2),
      values: values(v2, 2, { platform: 'NHIP' }),
    });
    expect(r).toMatchObject({ ok: true, data: { app: '', seq: 4 } });
    expect(seqs(v2)).toEqual([]);
    expect(seqs(main)).toEqual([1, 2, 3, 4]);
    expect(logOf('v2-id')[0][5]).toBe('(ย้ายไป ชีตหลัก #4)');
  });

  it('refuses on a conflict (someone changed the row) and changes neither sheet', () => {
    const s = snap(main, 3);
    main.cells[2][col('status')] = 'กำลังทดสอบ';
    const r = call('', 'Api_moveRequest', {
      to: 'ehpv2',
      rowNumber: 3,
      seq: 2,
      snapshot: s,
      values: values(main, 3, { platform: 'EHPv2' }),
    });
    expect(r).toMatchObject({ ok: false, code: 'CONFLICT' });
    expect(seqs(main)).toEqual([1, 2, 3]);
    expect(seqs(v2)).toEqual([1]);
  });

  it('refuses a ลำดับ mismatch (rows moved) and changes neither sheet', () => {
    const r = call('', 'Api_moveRequest', {
      to: 'ehpv2',
      rowNumber: 3,
      seq: 3,
      snapshot: snap(main, 3),
      values: values(main, 3, { platform: 'EHPv2' }),
    });
    expect(r).toMatchObject({ ok: false, code: 'SEQ_MISMATCH' });
    expect(seqs(main)).toEqual([1, 2, 3]);
    expect(seqs(v2)).toEqual([1]);
  });

  it('refuses an unknown or same destination', () => {
    for (const to of ['ehpv3', '']) {
      const r = call('', 'Api_moveRequest', {
        to,
        rowNumber: 3,
        seq: 2,
        snapshot: snap(main, 3),
        values: {},
      });
      expect(r.ok).toBe(false);
    }
    expect(seqs(main)).toEqual([1, 2, 3]);
    expect(seqs(v2)).toEqual([1]);
  });

  it('refuses invalid values for the destination before writing anything', () => {
    const r = call('', 'Api_moveRequest', {
      to: 'ehpv2',
      rowNumber: 3,
      seq: 2,
      snapshot: snap(main, 3),
      values: values(main, 3, { platform: 'EHPv2', detail: '' }),
    });
    expect(r).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(seqs(v2)).toEqual([1]);
  });
});

describe('Taiga history from both sheets (each has its own แมวส้ม, 2026-12-16)', () => {
  const tg = (rows) =>
    new FakeSheet('_แมวส้ม_Taiga', [['เวลา', 'ชนิด', 'จาก', 'เป็น', 'โดย', 'ลิงก์'], ...rows]);
  const evt = (project, ref, to) => [
    new Date(2026, 11, 16, 9, 0),
    'สถานะ',
    'New',
    to,
    'บอท',
    `https://taiga.hosxp.net/project/${project}/us/${ref}`,
  ];

  it('the main app sees the Taiga items logged in either sheet', () => {
    build();
    books['main-id'].sheets['_แมวส้ม_Taiga'] = tg([evt('ehp', 1, 'In progress')]);
    books['v2-id'].sheets['_แมวส้ม_Taiga'] = tg([evt('ehpv2', 7, 'Doing')]);
    const t = call('', 'Api_taiga');
    expect(t.ok).toBe(true);
    expect(Object.keys(t.data.latest).sort()).toEqual([
      'taiga.hosxp.net/ehp/us/1',
      'taiga.hosxp.net/ehpv2/us/7',
    ]);
    expect(t.data.statuses).toEqual(expect.arrayContaining(['In progress', 'Doing']));
  });

  it('works when only the main sheet has the log', () => {
    build();
    books['main-id'].sheets['_แมวส้ม_Taiga'] = tg([evt('ehp', 1, 'In progress')]);
    const t = call('', 'Api_taiga');
    expect(Object.keys(t.data.latest)).toEqual(['taiga.hosxp.net/ehp/us/1']);
  });
});
