import { expect, test } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';
import type { History, Proposal, Trip } from '../shared/model.ts';
import { activity, example, newId, utc } from './examples.ts';

const seedPath = '/trip/10000000-0000-4000-8000-000000000001';

async function login(page: Page, path: string, role: string) {
  await page.goto(path);
  await page.getByRole('button', { name: role, exact: true }).click();
}

async function bearer(request: APIRequestContext, role: string) {
  const result = await request.post('/api/auth/demo', { data: { email: `${role}@example.test` } });
  expect(result.ok(), await result.text()).toBeTruthy();
  return { Authorization: `Bearer ${(await result.json()).token}` };
}

test('mobile guide, editor edit, separate viewer reload, offline reload and revoke', async ({ page, browser, context }) => {
  const viewer = await browser.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, serviceWorkers: 'allow' });
  const companion = await viewer.newPage();
  const organizer = await browser.newPage();
  await login(page, seedPath, '編集者');
  await expect(page.getByRole('heading', { name: '青汐と灯台岬の旅' })).toBeVisible();
  await expect(page.getByText('出発期限', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: '次の定時便' })).toBeVisible();
  await expect(page.getByText('2番線').first()).toBeVisible();
  const itinerary = page.locator('details.timeline');
  const fold = itinerary.locator('summary');
  await expect(itinerary.locator('ol')).toBeHidden();
  await fold.click();
  await expect(itinerary.getByRole('heading', { name: '水辺の庭園を散策' })).toBeVisible();
  await fold.click();
  await expect(itinerary.locator('ol')).toBeHidden();
  const nearby = page.getByRole('region', { name: '今いる場所のおすすめ' });
  await expect(nearby.getByRole('heading', { name: '食べ物' })).toBeVisible();
  await expect(nearby.getByRole('heading', { name: '見どころ' })).toBeVisible();
  await expect(nearby.getByText('青汐塩サブレ')).toBeVisible();
  await expect(nearby.getByText('青汐ガラス工房')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);

  await login(companion, seedPath, '閲覧者');
  await expect(companion.getByRole('heading', { name: '青汐と灯台岬の旅' })).toBeVisible();
  await expect(companion.getByRole('button', { name: '旅程編集' })).toHaveCount(0);

  await page.getByRole('button', { name: '旅程編集' }).click();
  await page.getByRole('button', { name: '水辺の庭園を散策を編集' }).click();
  await page.getByLabel('予定名').fill('青汐庭園を散策');
  await page.getByRole('button', { name: '予定を保存' }).click();
  await expect(page.getByText('旅程を保存しました。')).toBeVisible();
  await page.getByRole('button', { name: '青汐塩サブレを編集' }).click();
  await page.getByLabel('おすすめの食べ物・見どころ').fill('架空の焼きたて塩サブレ。');
  await page.getByRole('button', { name: '寄り道候補を保存' }).click();
  await expect(page.getByText('旅程を保存しました。')).toBeVisible();
  await companion.reload();
  await expect(companion.getByText('架空の焼きたて塩サブレ。')).toBeVisible();
  await expect(companion.getByRole('heading', { name: '青汐庭園を散策' }).first()).toBeVisible();
  await companion.getByRole('button', { name: '変更履歴' }).click();
  await expect(companion.getByRole('heading', { name: '旅程編集' })).toHaveCount(2);

  await companion.waitForFunction(() => !!navigator.serviceWorker.controller);
  await viewer.setOffline(true);
  await companion.reload();
  await expect(companion.getByText('オフライン', { exact: true })).toBeVisible();
  await expect(companion.getByText(/最後の取得/)).toBeVisible();
  await expect(companion.getByRole('heading', { name: '青汐庭園を散策' }).first()).toBeVisible();
  await expect(companion.getByRole('button', { name: '変更履歴' })).toHaveCount(0);

  await login(organizer, seedPath, '幹事');
  await organizer.getByRole('button', { name: '招待管理' }).click();
  organizer.once('dialog', (dialog) => dialog.accept());
  await organizer.getByRole('button', { name: 'viewer@example.testの権限を取り消す' }).click();
  await expect(organizer.getByText('アクセス権を取り消しました。')).toBeVisible();
  await viewer.setOffline(false);
  await expect(companion.getByRole('heading', { name: 'この旅行を表示できません' })).toBeVisible();
  expect(await companion.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('tabi:trip:')))).toHaveLength(0);
  await viewer.setOffline(true);
  await companion.reload();
  await expect(companion.getByRole('heading', { name: 'この旅程は端末に未保存です' })).toBeVisible();
  await page.getByRole('button', { name: '修正案', exact: true }).click();
  await page.getByRole('button', { name: '修正案を作る' }).click();
  await expect(page.getByRole('heading', { name: '予定をなるべく残す案' })).toBeVisible();
  await page.getByText('ChatGPTに相談する', { exact: true }).click();
  await page.getByLabel('追加で伝える希望').fill('できるだけ歩きたくない');
  const prompt = await page.getByLabel('コピーする相談文').inputValue();
  expect(prompt).toContain('【相談したい修正案】');
  expect(prompt).toContain('できるだけ歩きたくない');
  expect(prompt).toContain('岬行きの電車');
  expect(prompt).not.toContain('@example.test');
  expect(prompt).not.toContain(seedPath);
  await expect(page.getByRole('link', { name: 'ChatGPTを開く' })).toHaveAttribute('href', 'https://chatgpt.com/');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.bringToFront();
  await page.getByRole('button', { name: '相談文をコピー' }).click();
  await expect(page.getByText(/相談文をコピーしました/)).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(prompt);
  await page.getByRole('button', { name: '実績を記録して計算' }).click();
  await expect(page.getByText('実績を記録しました。')).toBeVisible();
  await expect(page.getByRole('heading', { name: /寄り道 ·/ }).first()).toBeVisible();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'この案を採用' }).first().click();
  await expect(page.getByText('修正案を共有旅程に反映しました。')).toBeVisible();
  await page.getByRole('button', { name: 'ログアウト' }).click();
  await expect(page.getByRole('heading', { name: '架空アカウントで試す' })).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('tabi:trip:')))).toHaveLength(0);
  await viewer.close();
  await organizer.close();
});

test('permissions, concurrent writes, stale proposal recalculation, protected history and selective undo', async ({ request }) => {
  const [organizer, editor, viewer, guest] = await Promise.all(['organizer', 'editor', 'viewer', 'guest'].map((role) => bearer(request, role)));
  const created = await request.post('/api/trips', { headers: organizer, data: { title: '架空の検証旅行', zone: 'Asia/Tokyo' } });
  expect(created.status(), await created.text()).toBe(201);
  const first: Trip = await created.json();
  const url = `/api/trips/${first.id}`;
  const data = example();
  const edit = (version: number, header: typeof editor, activities = data.activities) => request.put(url, {
    headers: header, data: { version, activities, recommendations: [] },
  });
  const issue = (version: number, headers = editor) => request.post(`${url}/proposals`, {
    headers, data: { version, input: { anchorId: newId(1), mode: 'delta', delta: 15 } },
  });
  for (const [headers, role] of [[editor, 'editor'], [viewer, 'viewer']] as const) {
    const email = role + '@example.test';
    const response = await request.post(`${url}/members`, { headers: organizer, data: { email, role } });
    expect(response.status(), await response.text()).toBe(200);
    expect((await response.json()).delivery).toBe('disabled');
  }
  expect((await request.get(url)).status()).toBe(401);
  expect((await request.get(url, { headers: guest })).status()).toBe(404);
  expect((await request.get(`${url}/history`, { headers: guest })).status()).toBe(404);
  expect((await edit(1, guest)).status()).toBe(404);
  expect((await edit(1, viewer)).status()).toBe(403);
  expect((await issue(1, viewer)).status()).toBe(403);
  expect((await request.get(`${url}/members`, { headers: editor })).status()).toBe(403);

  const active = await edit(1, editor);
  expect(active.ok(), await active.text()).toBeTruthy();
  expect(active.headers()['cache-control']).toContain('no-store');
  const proposalResponse = await issue(2);
  expect(proposalResponse.ok(), await proposalResponse.text()).toBeTruthy();
  const original: Proposal = await proposalResponse.json();
  expect(original.candidates.length).toBeGreaterThan(0);

  const withPlace = (place: string) => data.activities.map((item, index) => index ? item : { ...item, place });
  const two = await Promise.all([edit(2, editor, withPlace('北口')), edit(2, organizer, withPlace('南口'))]);
  expect(two.map((answer) => answer.status()).sort()).toEqual([200, 409]);
  const adopt = (id: string | null, headers = editor) => request.post(`${url}/proposals/${id}`, { headers, data: { index: 0 } });
  expect((await adopt(original.id, viewer)).status()).toBe(403);
  expect((await adopt(original.id, guest)).status()).toBe(404);
  const stale = await adopt(original.id);
  expect(stale.status(), await stale.text()).toBe(409);
  const fresh: { trip: Trip; proposal: Proposal } = await stale.json();
  expect(fresh.trip.version).toBe(3);
  expect(fresh.proposal.baseVersion).toBe(3);
  const appliedResponse = await adopt(fresh.proposal.id);
  expect(appliedResponse.ok(), await appliedResponse.text()).toBeTruthy();
  const applied: Trip = await appliedResponse.json();
  const viewerTrip = await request.get(url, { headers: viewer });
  expect((await viewerTrip.json()).document).toEqual(applied.document);

  const updated = await edit(4, editor, applied.document.activities.map((item, index) => index ? item : { ...item, title: '更新後の庭園' }));
  expect(updated.status(), await updated.text()).toBe(200);
  const history = await request.get(`${url}/history`, { headers: viewer });
  const results: { items: History[] } = await history.json();
  expect(results.items.map(({ kind }) => kind)).toEqual(['edit', 'proposal', 'edit', 'edit']);
  expect(results.items[0].actor).toBe('editor@example.test');
  expect((await request.post(`${url}/undo`, { headers: editor, data: { version: 5, target: 4 } })).status()).toBe(403);
  const undo = await request.post(`${url}/undo`, { headers: organizer, data: { version: 5, target: 4 } });
  expect(undo.ok(), await undo.text()).toBeTruthy();
  const reverted: Trip = await undo.json();
  expect(reverted.document.activities[0].title).toBe('更新後の庭園');
  expect(reverted.document.activities[0].end).toBe(data.activities[0].end);
  const ai = await request.post(`${url}/proposals`, { headers: editor, data: { version: 6,
    input: { anchorId: newId(1), mode: 'ai', prompt: '雨なので屋内に寄りたい' },
  } });
  expect((await ai.json()).issues[0]).toContain('AI相談は未設定');
  expect((await issue(6)).ok()).toBeTruthy();

  await request.post(`${url}/members`, { headers: organizer, data: { email: 'editor@example.test', role: 'viewer', notify: false } });
  expect((await edit(6, editor)).status()).toBe(403);
  expect((await request.get(url, { headers: editor })).status()).toBe(200);
  await request.delete(`${url}/members`, { headers: organizer, data: { email: 'editor@example.test' } });
  expect((await request.get(url, { headers: editor })).status()).toBe(404);
});


test('guide switches among dated days and defaults to today on days two and three', async ({ page, request }) => {
  const organizer = await bearer(request, 'organizer');
  const created = await request.post('/api/trips', { headers: organizer, data: { title: '深夜便の検証', zone: 'Asia/Tokyo' } });
  expect(created.status()).toBe(201);
  const trip: Trip = await created.json();
  const saved = await request.put(`/api/trips/${trip.id}`, { headers: organizer, data: {
    version: trip.version,
    recommendations: [],
    activities: [
      activity(9, '初日の展望台', utc(-12, 20), utc(-11)),
      activity(10, '夜の庭園', utc(14, 20), utc(14, 55)),
      activity(11, '深夜の電車', utc(15, 5), utc(15, 35), {
        fixed: true, category: 'transit', travel: 5, buffer: 10,
        boarding: { mode: 'train', stop: '架空の夜駅', line: '夜行線', direction: '岬方面', platform: '1番線' },
      }),
    ],
  } });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  await page.clock.install({ time: new Date(utc(14, 46)) });
  await login(page, `/trip/${trip.id}`, '幹事');

  const date = page.getByLabel('表示日');
  await expect(date).toHaveValue('2026-12-07');
  await expect(date.locator('option:checked')).toHaveText(/12月7日.*今日/);
  await expect(date.locator('option[value="2026-12-06"]')).toHaveText(/12月6日.*過去/);
  await expect(date.locator('option[value="2026-12-08"]')).toHaveText(/12月8日.*明日/);
  const nextUp = page.getByRole('region', { name: '次にすること' });
  await expect(nextUp.getByText('23:50 までに出発', { exact: true })).toBeVisible();
  await expect(nextUp.getByText('翌日 00:05', { exact: true })).toBeVisible();
  const timeline = page.locator('details.timeline');
  await timeline.locator('summary').click();
  await expect(timeline.getByRole('heading', { name: '夜の庭園' })).toBeVisible();
  await expect(timeline.getByRole('heading', { name: '深夜の電車' })).toHaveCount(0);

  await date.selectOption('2026-12-08');
  await expect(timeline.getByRole('heading', { name: '深夜の電車' })).toBeVisible();
  await expect(nextUp).toHaveCount(0);
  await date.selectOption('2026-12-06');
  await expect(date.locator('option:checked')).toHaveText(/過去/);
  await expect(timeline.getByRole('heading', { name: '初日の展望台' })).toBeVisible();
  await expect(nextUp).toHaveCount(0);

  await page.clock.fastForward(16 * 60_000);
  await expect(date).toHaveValue('2026-12-08');
  await expect(date.locator('option:checked')).toHaveText(/12月8日.*今日/);
  await expect(date.locator('option[value="2026-12-07"]')).toHaveText(/12月7日.*過去/);
  await expect(nextUp.getByText('00:05', { exact: true })).toBeVisible();
  await expect(nextUp.getByText('前日 23:50 までに出発', { exact: true })).toBeVisible();
  await timeline.locator('summary').click();
  await expect(timeline.getByRole('heading', { name: '深夜の電車' })).toBeVisible();
  await expect(timeline.getByRole('heading', { name: '夜の庭園' })).toHaveCount(0);
  await date.selectOption('2026-12-07');
  await page.reload();
  await expect(date).toHaveValue('2026-12-08');
});


test('JSON can be pasted or uploaded, previewed by date and added without replacing existing plans', async ({ page, request }) => {
  const organizer = await bearer(request, 'organizer');
  const created = await request.post('/api/trips', { headers: organizer, data: { title: '取り込みの検証', zone: 'Asia/Tokyo' } });
  expect(created.status()).toBe(201);
  const trip: Trip = await created.json();
  const path = `/api/trips/${trip.id}`;
  const existing = activity(31, '予約済みの食事', utc(4), utc(5), { fixed: true, category: 'meal' });
  const saved = await request.put(path, { headers: organizer, data: {
    version: trip.version, activities: [existing], recommendations: [],
  } });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  await login(page, `/trip/${trip.id}`, '幹事');
  await page.getByRole('button', { name: '旅程編集' }).click();
  await expect(page.getByRole('heading', { name: /12月7日/ })).toBeVisible();
  await page.getByRole('button', { name: 'JSONを取り込む' }).click();

  await page.getByLabel('旅程のJSON').fill('文章');
  await page.getByRole('button', { name: '内容を確認' }).click();
  await expect(page.getByRole('alert')).toHaveText('有効なJSONを入力してください。');
  expect((await request.get(path, { headers: organizer }).then((response) => response.json())).version).toBe(2);

  const data = { activities: [
    { title: '庭園を散策', category: 'sightseeing', start: '2026-12-07T23:50', end: '2026-12-08T00:30' },
    { title: '深夜の市場へ移動', category: 'transit', start: '2026-12-08T01:30:00+09:00', end: '2026-12-08T02:00:00+09:00' },
  ] };
  await page.getByLabel('JSONファイル').setInputFiles({
    name: 'itinerary.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
  });
  await page.getByRole('button', { name: '内容を確認' }).click();
  await expect(page.getByRole('heading', { name: '追加する予定 2 件' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /12月7日/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /12月8日/ })).toBeVisible();
  expect((await request.get(path, { headers: organizer }).then((response) => response.json())).version).toBe(2);

  await page.getByRole('button', { name: '予定を追加する' }).click();
  await expect(page.getByText('旅程を保存しました。')).toBeVisible();
  await expect(page.getByText('予約済みの食事', { exact: true })).toBeVisible();
  await expect(page.getByText('庭園を散策', { exact: true })).toBeVisible();
  await expect(page.getByText('深夜の市場へ移動', { exact: true })).toBeVisible();
  const after: Trip = await request.get(path, { headers: organizer }).then((response) => response.json());
  expect(after.version).toBe(3);
  expect(after.document.activities).toHaveLength(3);
  expect(after.document.activities[0]).toEqual(existing);
  expect(after.document.activities.find(({ title }) => title === '深夜の市場へ移動')?.start).toBe(utc(16, 30));
});
