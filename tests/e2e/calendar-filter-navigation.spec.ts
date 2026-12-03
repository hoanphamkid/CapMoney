import { expect, test } from './fixtures';

test('keeps the search filter while moving between matching calendar days', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const now = new Date();
  const month = now.getMonth();
  const year = now.getFullYear();
  const dateKey = (day: number) => `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const firstMatch = dateKey(5);
  const emptyMatch = dateKey(6);
  const secondMatch = dateKey(8);
  const transactions = [
    { id: 'first', type: 'expense', amount: 243000, amountMinor: 243000, note: 'bim đầu tháng', categoryId: 'food', walletId: 'wallet', dateKey: firstMatch, status: 'posted', imageUrl: null },
    { id: 'empty', type: 'expense', amount: 12000, amountMinor: 12000, note: 'cà phê', categoryId: 'food', walletId: 'wallet', dateKey: emptyMatch, status: 'posted', imageUrl: null },
    { id: 'second', type: 'expense', amount: 54000, amountMinor: 54000, note: 'bim cuối tuần', categoryId: 'food', walletId: 'wallet', dateKey: secondMatch, status: 'posted', imageUrl: null },
  ];

  await page.route('**/api/**', async route => {
    const { pathname: path, searchParams } = new URL(route.request().url());
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { id: 'owner', name: 'An', email: 'owner@example.test' }, profile: {} } });
    if (path === '/api/transactions') {
      if (searchParams.get('cursor') === 'start') return route.fulfill({ json: { transactions: transactions.slice(0, 2), nextCursor: 'last' } });
      expect(searchParams.get('cursor')).toBe('last');
      return route.fulfill({ json: { transactions: transactions.slice(2), nextCursor: null } });
    }
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto('/app');
  await page.locator('.cm-icon-circle[aria-label="Tìm kiếm"]').click();
  await page.locator('.cm-search-bar input').fill('bim');

  const firstDayOffset = (new Date(year, month, 1).getDay() + 6) % 7;
  await page.locator('.cm-day-slot').nth(firstDayOffset + 4).click();
  await expect(page.locator('.cm-day-view-title h2')).toContainText('5 thg');
  await expect(page.locator('.cm-day-view-body')).toContainText('bim đầu tháng');

  await page.getByRole('button', { name: /Ngày sau/ }).click();
  await expect(page.locator('.cm-day-view-title h2')).toContainText('8 thg');
  await expect(page.locator('.cm-day-view-body')).toContainText('bim cuối tuần');
  await expect(page.getByRole('button', { name: /Ngày trước/ })).toBeEnabled();
});

test('loads and saves financial tools in the active account without reusing shared browser values', async ({ page }) => {
  const records = new Map<string, { value: unknown; revision: number }>();
  let activeUser = 'owner';
  await page.addInitScript(() => {
    localStorage.setItem('capmoney_savings_jar_v1', JSON.stringify({ goalName: 'Hũ cũ trên máy', savedAmount: 9000000 }));
  });
  await page.route('**/api/**', async route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/api/auth/me') return route.fulfill({
      json: { user: { id: activeUser, name: 'An', email: activeUser + '@example.test' }, profile: {} },
    });
    if (pathname.startsWith('/api/tools/')) {
      const key = activeUser + ':' + pathname.split('/').pop();
      const state = records.get(key) ?? { value: null, revision: 0 };
      if (route.request().method() === 'PUT') {
        const input = route.request().postDataJSON();
        expect(input.expectedUserId).toBe(activeUser);
        expect(input.revision).toBe(state.revision);
        const saved = { value: input.value, revision: state.revision + 1 };
        records.set(key, saved);
        return route.fulfill({ json: { userId: activeUser, ...saved } });
      }
      return route.fulfill({ json: { userId: activeUser, ...state } });
    }
    if (pathname === '/api/transactions') return route.fulfill({ json: { transactions: [], nextCursor: null } });
    if (pathname === '/api/wallets') return route.fulfill({ json: { wallets: [] } });
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto('/app');
  await page.getByTitle('Đặt hạn mức chi tiêu').click();
  await page.getByRole('button', { name: '8 triệu', exact: true }).click();
  await page.getByRole('button', { name: 'Lưu hạn mức' }).click();
  await expect.poll(() => records.get('owner:budget')?.value).toMatchObject({ monthlyLimit: 8000000 });
  await page.locator('.cm-toolkit-launch').click();
  const tools = page.getByRole('dialog', { name: 'Siêu tiện ích tài chính' });
  await tools.locator('.cm-challenge-cell').first().click();
  await expect(tools).toContainText('1/30 ngày hoàn thành');
  await tools.getByRole('tab', { name: 'Mục tiêu' }).click();
  await expect(tools).not.toContainText('Hũ cũ trên máy');
  await tools.getByRole('button', { name: '+50k' }).click();
  await expect.poll(() => records.get('owner:savings')?.value).toMatchObject({ savedAmount: 50000 });

  activeUser = 'other';
  await page.reload();
  await page.locator('.cm-toolkit-launch').click();
  await expect(tools).toContainText('0/30 ngày hoàn thành');
  await tools.getByRole('tab', { name: 'Mục tiêu' }).click();
  await expect(tools.locator('.cm-goal-amount b')).toHaveText('0đ');
  await expect(tools.getByRole('button', { name: 'Chuyển hũ trên máy vào tài khoản' })).toBeVisible();
});
