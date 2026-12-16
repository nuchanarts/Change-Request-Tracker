import { test, expect } from '@playwright/test';
import { open } from './helpers.js';

// One app over two sheets (PM decision 2026-12-16, mock ?merge=1): platform EHPv2 lives in the EHPv2 sheet, every
// other platform in the main sheet. The app shows both; writes go to the row's own sheet; a platform change across
// that line moves the row.

const fillNew = async (page, platform, detail) => {
  await page.selectOption('#f-platform', platform);
  await page.selectOption('#f-issueType', 'Requement');
  await page.selectOption('#f-urgency', 'ปกติ');
  await page.fill('#f-system', 'การตั้งค่าระบบ');
  await page.fill('#f-detail', detail);
  await page.locator('input[name="pm-pick"]').first().check();
  await page.getByRole('button', { name: 'บันทึกรายการใหม่' }).click();
};
const mainCount = (page) => page.evaluate(() => window.__mockSheet.rows.length);
const v2 = (page) =>
  page.evaluate(() => window.__mockV2.map((r) => ({ seq: r.seq, detail: r.detail, platform: r.platform })));

test('EHPv2 items are listed with the others and open on their own page', async ({ page }) => {
  await open(page, '/?merge=1#/monitor');
  await page.locator('#filters select[name="platform"]').selectOption('EHPv2');
  await page.goto('/?merge=1#/items/ehpv2:2');
  await expect(page.locator('#f-detail')).toHaveValue('EHPv2 งาน 2');
  // ลำดับ 2 of the main sheet is a different item
  await page.goto('/?merge=1#/items/2');
  await expect(page.locator('#f-detail')).not.toHaveValue('EHPv2 งาน 2');
});

test('a new EHPv2 item is written to the EHPv2 sheet; other platforms to the main sheet', async ({
  page,
}) => {
  await open(page, '/?merge=1#/new');
  const before = await mainCount(page);
  await fillNew(page, 'EHPv2', 'งานใหม่ EHPv2');
  await expect(page.locator('.toast').first()).toContainText('ลำดับที่ 4');
  await expect(page).toHaveURL(/#\/items\/ehpv2:4$/);
  expect((await v2(page)).map((r) => r.detail)).toContain('งานใหม่ EHPv2');
  expect(await mainCount(page)).toBe(before);

  await page.goto('/?merge=1#/new');
  await fillNew(page, 'NHIP', 'งานใหม่ NHIP');
  await expect(page.locator('.toast', { hasText: 'บันทึกรายการใหม่แล้ว' }).last()).toBeVisible();
  await expect(page).toHaveURL(/#\/items\/\d+$/);
  expect(await mainCount(page)).toBe(before + 1);
  expect((await v2(page)).length).toBe(4);
});

test('editing an EHPv2 item saves to the EHPv2 sheet only', async ({ page }) => {
  await open(page, '/?merge=1#/items/ehpv2:1');
  const main1 = await page.evaluate(() => window.__mockSheet.rows.find((r) => r.seq === '1').detail);
  await page.fill('#f-detail', 'แก้ใน EHPv2');
  await page.getByRole('button', { name: 'บันทึกการแก้ไข' }).click();
  await expect(page.locator('.toast').first()).toContainText('บันทึกการแก้ไขแล้ว');
  expect((await v2(page))[0].detail).toBe('แก้ใน EHPv2');
  expect(await page.evaluate(() => window.__mockSheet.rows.find((r) => r.seq === '1').detail)).toBe(main1);
});

test('changing the platform to EHPv2 moves the item to the EHPv2 sheet', async ({ page }) => {
  await open(page, '/?merge=1#/items/5');
  const before = await mainCount(page);
  await page.selectOption('#f-platform', 'EHPv2');
  await page.getByRole('button', { name: 'บันทึกการแก้ไข' }).click();
  await expect(page.locator('.toast').first()).toContainText('ไปชีต EHPv2');
  expect(await page.evaluate(() => window.__mockMoves)).toEqual([{ from: '', to: 'ehpv2', seq: 4 }]);
  expect(await mainCount(page)).toBe(before - 1);
  expect((await v2(page))[3]).toMatchObject({ seq: '4', platform: 'EHPv2' });
});

test('changing an EHPv2 item to another platform moves it back to the main sheet', async ({ page }) => {
  await open(page, '/?merge=1#/items/ehpv2:3');
  const before = await mainCount(page);
  await page.selectOption('#f-platform', 'INV');
  await page.getByRole('button', { name: 'บันทึกการแก้ไข' }).click();
  await expect(page.locator('.toast').first()).toContainText('ไปชีตหลัก');
  expect(await mainCount(page)).toBe(before + 1);
  expect((await v2(page)).length).toBe(2);
});

test('deleting an EHPv2 item removes it from the EHPv2 sheet only', async ({ page }) => {
  await open(page, '/?merge=1#/items/ehpv2:2');
  const before = await mainCount(page);
  await page.getByRole('button', { name: 'ลบรายการนี้' }).click();
  await page.locator('dialog').getByRole('button', { name: 'ลบรายการ' }).click();
  await expect(page.locator('.toast', { hasText: 'ลบรายการ #2' })).toBeVisible();
  expect((await v2(page)).map((r) => r.seq)).toEqual(['1', '3']);
  expect(await mainCount(page)).toBe(before);
});
