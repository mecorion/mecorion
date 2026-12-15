import {test, expect} from '@playwright/test';

const widths = [180, 320, 390, 768, 1440, 2560];
const author = {id: 'audit-author', name: 'Тестовый автор', kind: 'PERSON', bookCount: 1};
const book = {id: 'audit-book', title: 'Проверка книжного каталога', fileMime: 'application/pdf', authors: [author]};

test.beforeEach(async ({page}) => {
  await page.route('**/api/v1/auth/me', route => route.fulfill({json: {user: {id: 'books-ui-test'}}}));
  await page.route('**/api/v1/platform/navigation', route => route.fulfill({json: {groups: [], allowedPageCodes: ['books']}}));
  await page.route('**/api/v1/books?*', route => route.fulfill({json: {items: [book]}}));
  await page.route('**/api/v1/books/authors', route => route.fulfill({json: {items: [author]}}));
  await page.route('**/api/v1/books/audit-book', route => route.fulfill({json: book}));
});

test('API Books catalog, authors and detail fit narrow and wide screens', async ({page}) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  for (const width of widths) {
    await page.setViewportSize({width, height: 900});
    for (const [path, heading] of [
      ['/books', 'Истории, к которым хочется возвращаться'],
      ['/books/library', 'Библиотека'],
      ['/books/authors', 'Авторы'],
      ['/books/book/audit-book', book.title],
    ]) {
      await page.goto(path);
      await expect(page.getByRole('heading', {name: heading, exact: true})).toBeVisible();
      const overflowing = await page.evaluate(() => {
        const content = document.querySelector('.mebook-catalog-content');
        return document.documentElement.scrollWidth > innerWidth || content.scrollWidth > content.clientWidth + 1;
      });
      expect.soft(overflowing, `${path} at ${width}px`).toBe(false);
    }
  }
  expect(errors).toEqual([]);
});

test('header searches the API catalog and preserves search in the URL', async ({page}) => {
  await page.goto('/books');
  await page.getByRole('searchbox', {name: 'Поиск книг'}).fill('Проверка');
  await expect(page).toHaveURL(url => url.pathname === '/books/library' && url.searchParams.get('q') === 'Проверка');
  await expect(page.getByRole('heading', {name: book.title, exact: true})).toBeVisible();
  await page.getByRole('searchbox', {name: 'Поиск книг'}).fill('Отсутствующая книга');
  await expect(page.getByRole('heading', {name: book.title, exact: true})).toHaveCount(0);
});

test('demo filters and previously shared reader URLs still work', async ({page}) => {
  await page.goto('/books/demo');
  await expect(page.locator('.books-home')).toBeVisible();
  await page.goto('/books/demo/library');
  await page.getByRole('combobox', {name: 'Раздел', exact: true}).click();
  await page.getByRole('option', {name: 'Закладки', exact: true}).click();
  await expect(page).toHaveURL(url => url.searchParams.get('filter') === 'Закладки');
  await page.goto('/books/author-a-selected');
  await expect(page.locator('.books-reader')).toBeVisible();
});
