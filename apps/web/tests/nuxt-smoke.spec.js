import {test, expect} from '@playwright/test';

const routes = [
  '/', '/sign-in', '/sign-up', '/dashboard', '/spaces', '/space/books',
  '/space/books/publication/author-a-selected', '/books', '/profile',
  '/settings', '/music', '/video', '/course', '/ui-kit',
];

const allowedPageCodes = ['home', 'spaces', 'books', 'profile', 'settings', 'music', 'video', 'course'];

test.beforeEach(async ({page}, testInfo) => {
  const guest = testInfo.title.startsWith('direct URL /sign-') || testInfo.title.startsWith('seed sign-in');
  await page.route('**/api/v1/auth/me', route => route.fulfill(guest
    ? {status: 401, json: {}}
    : {json: {user: {id: 'smoke-user'}}}));
  await page.route('**/api/v1/auth/refresh', route => route.fulfill({status: 401, json: {}}));
  await page.route('**/api/v1/platform/navigation', route => route.fulfill({json: {
    allowedPageCodes,
    groups: [{placement: 'MAIN', items: [
      {code: 'music', title: 'Music', route: '/music', icon: 'music'},
      {code: 'video', title: 'Video', route: '/video', icon: 'video'},
    ]}],
  }}));
  await page.route('**/api/v1/music/tracks?*', route => route.fulfill({json: {items: []}}));
  await page.route('**/api/v1/books?*', route => route.fulfill({json: {items: []}}));
});

for (const path of routes) {
  test(`direct URL ${path}`, async ({page}) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.text().includes('[Vue warn]')) errors.push(message.text());
    });
    const response = await page.goto(path);
    expect(response.status()).toBe(200);
    await expect(page.locator('h1').first()).toBeVisible();
    await expect(page).toHaveURL(path);
    await expect(page.locator('.mcrn-sidebar')).toHaveCount(path === '/' || path.startsWith('/sign-') ? 0 : 1);
    expect(errors).toEqual([]);
  });
}

test('client navigation keeps the workspace and changes service menus', async ({page}) => {
  await page.goto('/dashboard');
  const sidebar = page.locator('.mcrn-sidebar');
  await expect(sidebar).toBeVisible();
  await sidebar.evaluate(element => element.dataset.smokeIdentity = 'original');
  await sidebar.getByRole('link', {name: 'Music', exact: true}).click();
  await expect(page).toHaveURL('/music');
  await expect(sidebar.getByRole('button', {name: 'Локальная музыка'})).toBeVisible();
  await expect(sidebar).toHaveAttribute('data-smoke-identity', 'original');
  await sidebar.getByRole('link', {name: 'Mecorion dashboard'}).click();
  await expect(page).toHaveURL('/dashboard');
  await expect(sidebar.getByRole('link', {name: 'Video', exact: true})).toBeVisible();
  await expect(sidebar).toHaveAttribute('data-smoke-identity', 'original');
});

test('theme survives a reload', async ({page}) => {
  await page.goto('/settings');
  const initialDark = await page.locator('html').evaluate(element => element.classList.contains('dark'));
  await page.getByRole('button', {name: 'Переключить тему'}).click();
  const theme = initialDark ? 'light' : 'dark';
  await expect(page.locator('html')).toHaveClass(new RegExp(theme));
  await page.reload();
  await expect(page.locator('html')).toHaveClass(new RegExp(theme));
});

test('SVG sprite is registered', async ({page}) => {
  await page.goto('/ui-kit');
  await expect(page.locator('#icon-mc-vpn-outline-shield')).toHaveCount(1);
  await expect(page.locator('#icon-mc-vpn-outline-shield path').first()).toBeAttached();
});

test('a stuck session request does not leave a protected route blank', async ({page}) => {
  await page.route('**/api/v1/auth/me', () => {});
  await page.goto('/video');
  await expect(page.getByRole('heading', {name: 'Вход по SeedPhrase'})).toBeVisible({timeout: 12_000});
  await expect(page).toHaveURL(url => url.pathname === '/sign-in-seed' && url.searchParams.get('redirect') === '/video');
});

test('Music retries a failed catalog request and searches uploaded tracks', async ({page}) => {
  let catalogAvailable = false;
  await page.addInitScript(() => localStorage.setItem('mecorion.music.onboarding', '1'));
  await page.route('**/api/v1/music/tracks?*', route => route.fulfill(catalogAvailable
    ? {json: {items: [{id: 'uploaded-track', title: 'Пробный релиз', artists: ['Исполнитель'], featuredArtists: ['Гость'], hasCover: true}]}}
    : {status: 503, json: {}}));
  await page.goto('/music?section=search&q=Пробный');
  await expect(page.getByRole('alert')).toContainText('Не удалось загрузить музыку с сервера');
  catalogAvailable = true;
  await page.getByRole('button', {name: 'Повторить'}).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  const result = page.locator('.music-search__best-card');
  await expect(result.getByRole('heading', {name: 'Пробный релиз'})).toBeVisible();
  await expect(result).toContainText('Исполнитель feat. Гость');
  await expect(result.locator('img')).toHaveAttribute('src', '/api/v1/music/tracks/uploaded-track/cover');
});

test('seed sign-in uses same-origin API and preserves redirect', async ({page}) => {
  let body;
  await page.route('**/api/v1/auth/seed/challenge/start', route => route.fulfill({json: {
    challengeId: 'test-challenge', challengeToken: 'test-token', positions: [1, 3, 5, 7],
  }}));
  await page.route('**/api/v1/auth/seed/challenge/confirm', route => {
    body = route.request().postDataJSON();
    expect(new URL(route.request().url()).origin).toBe(new URL(page.url()).origin);
    return route.fulfill({json: {user: {id: 'smoke-user'}}});
  });
  await page.goto('/sign-in-seed?redirect=/music');
  await page.getByLabel('Логин').fill('smoke-user');
  await page.getByRole('button', {name: 'Продолжить', exact: true}).click();
  for (const [position, word] of [[1, 'one'], [3, 'three'], [5, 'five'], [7, 'seven']]) {
    await page.getByLabel(`Слово №${position}`).fill(word);
  }
  await page.getByRole('button', {name: 'Войти', exact: true}).click();
  await expect(page).toHaveURL('/music');
  await expect(page.locator('.mcrn-sidebar')).toHaveCount(1);
  expect(body).toEqual({login: 'smoke-user', challengeId: 'test-challenge', challengeToken: 'test-token', words: ['one', 'three', 'five', 'seven']});
});
