import { test, expect } from '@playwright/test';
import { open } from './helpers.js';

// One platform choice for the whole app (PM request 2026-12-16, e.g. EHPv2): picked on any page, it applies to
// หน้าหลัก, ทะเบียน Taiga, บอร์ดงาน, งานนักพัฒนา, มอบหมายงาน and รายงานงานที่ปิด, and is remembered.

const unassignedCount = (page, platform) =>
  page.evaluate((p) => {
    const D = window.Domain;
    const fx = window.__FIXTURE__;
    const rows = fx.rows.filter((r) => String(r.detail).trim()).map((r) => D.enrich(r, fx.today));
    return D.unassignedQueue(p ? D.applyFilters(rows, { platform: [p] }) : rows, fx.today).length;
  }, platform);

test('a platform picked on หน้าหลัก narrows the other pages too', async ({ page }) => {
  await open(page, '/#/monitor');
  await page.locator('#filters select[name="platform"]').selectOption('NHIP');

  await page.goto('/#/assign');
  const n = await unassignedCount(page, 'NHIP');
  expect(n).toBeLessThan(await unassignedCount(page, ''));
  await expect(page.locator('.page-head')).toContainText(new RegExp(`(^|\\D)${n} งาน`));
  await expect(page.locator('.platform-scope')).toContainText('NHIP');

  await page.goto('/#/done-report');
  await expect(page.locator('#dr-form select[name="dr-platform"]')).toHaveValue('NHIP');

  await page.goto('/#/my-work');
  if (await page.locator('.mw-who').count()) await page.getByRole('button', { name: 'ทุกคน' }).click();
  await expect(page.locator('.mw-chip[data-key="platform"][data-value="NHIP"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  // remembered after a reload
  await page.reload();
  await expect(page.locator('.loading')).toHaveCount(0);
  await page.goto('/#/monitor');
  await expect(page.locator('#filters select[name="platform"]')).toHaveValue('NHIP');
});

test('changing the platform on another page changes it everywhere', async ({ page }) => {
  await open(page, '/#/monitor');
  await page.locator('#filters select[name="platform"]').selectOption('INV');

  await page.goto('/#/done-report');
  await page.locator('#dr-form select[name="dr-platform"]').selectOption('NHIP');
  await page.goto('/#/monitor');
  await expect(page.locator('#filters select[name="platform"]')).toHaveValue('NHIP');

  await page.goto('/#/my-work');
  if (await page.locator('.mw-who').count()) await page.getByRole('button', { name: 'ทุกคน' }).click();
  await page.locator('.mw-chip[data-key="platform"][data-value=""]').click();
  await page.goto('/#/assign');
  await expect(page.locator('.platform-scope')).toHaveCount(0);
  await expect(page.locator('.page-head')).toContainText(`${await unassignedCount(page, '')} งาน`);
});

test('the note on มอบหมายงาน clears the platform with one click', async ({ page }) => {
  await open(page, '/#/monitor');
  await page.locator('#filters select[name="platform"]').selectOption('INV');
  await page.goto('/#/assign');
  await page.locator('.platform-scope').getByRole('button', { name: 'ดูทุกแพลตฟอร์ม' }).click();
  await expect(page.locator('.platform-scope')).toHaveCount(0);
  await page.goto('/#/monitor');
  await expect(page.locator('#filters select[name="platform"]')).toHaveValue('');
});
