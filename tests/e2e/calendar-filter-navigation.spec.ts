import { expect, test } from './fixtures';

test('shows daily spending independently of calendar filters and respects privacy', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.clock.setFixedTime(new Date('2026-12-10T04:00:00Z'));
  const today = '2026-12-10';
  await page.route('**/api/**', route => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (pathname === '/api/auth/me') {
      return route.fulfill({ json: { user: { id: 'owner', name: 'Hoan', email: 'owner@example.test' }, profile: {} } });
    }
    if (pathname === '/api/transactions/stats') {
      const from = searchParams.get('from');
      const hasToday = (from === '2026-12-01' || from === today) && !searchParams.has('search');
      return route.fulfill({ json: {
        income: 0, expense: hasToday ? 338500 : 0, count: hasToday ? 1 : 0, noPhoto: 0, uncategorized: 0,
        days: hasToday ? { [today]: { income: 0, expense: 338500, count: 1 } } : {},
      } });
    }
    if (pathname === '/api/transactions') return route.fulfill({ json: { transactions: [] } });
    if (pathname === '/api/wallets') return route.fulfill({ json: { wallets: [] } });
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto('/app');
  const spending = page.getByRole('region', { name: 'Hôm nay đã chi' });
  const amount = spending.locator('strong');
  await expect(amount).toHaveText('338.500đ');
  await expect(spending).toBeInViewport();

  await page.getByRole('button', { name: 'Bank', exact: true }).click();
  await expect(page.locator('.cm-summary-card strong').first()).toHaveText('0đ');
  await expect(amount).toHaveText('338.500đ');

  await page.getByRole('button', { name: 'Tháng trước', exact: true }).click();
  await expect(page.locator('.cm-month-label')).toHaveText('Tháng 11, 2026');
  await expect(amount).toHaveText('338.500đ');

  for (const name of ['Ẩn hoặc hiện khoản chi', 'Ẩn hoặc hiện tất cả số dư']) {
    const toggle = page.getByRole('button', { name, exact: true });
    await toggle.click();
    await expect(amount).toHaveText('••••••');
    await toggle.click();
    await expect(amount).toHaveText('338.500đ');
  }
});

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

test('filters the monthly calendar and day details by wallet or bank', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.clock.setFixedTime(new Date('2026-12-10T04:00:00Z'));
  const wallets = [
    { id: 'cash', name: 'Tiền mặt', type: 'cash' },
    { id: 'mb', name: 'MB Bank', type: 'bank' },
    { id: 'vcb', name: 'Vietcombank', type: 'bank' },
  ];
  const transactions = [
    { id: 'cash-expense', dateKey: '2026-12-05', type: 'expense', walletId: 'cash', amount: 30000, note: 'Cà phê tiền mặt' },
    { id: 'bank-expense', dateKey: '2026-12-05', type: 'expense', walletId: 'mb', amount: 120000, note: 'Cà phê MB Bank' },
    { id: 'bank-income', dateKey: '2026-12-05', type: 'income', walletId: 'vcb', amount: 450000, note: 'Tiền vào Vietcombank' },
    { id: 'transfer', dateKey: '2026-12-06', type: 'transfer', walletId: 'cash', toWalletId: 'mb', amount: 10000, note: 'Nạp tiền vào MB Bank' },
  ].map(transaction => ({ ...transaction, amountMinor: transaction.amount * 100, categoryId: 'other', status: 'posted', imageUrl: null }));

  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { id: 'owner', name: 'An', email: 'owner@example.test' }, profile: {} } });
    if (path === '/api/wallets') return route.fulfill({ json: { wallets } });
    if (path === '/api/loans') return route.fulfill({ json: { loans: [] } });
    if (path === '/api/transactions') return route.fulfill({ json: { transactions } });
    if (path === '/api/transactions/stats') return route.fulfill({ json: {
      income: 450000, expense: 150000, count: 4, noPhoto: 0, uncategorized: 0,
      days: { '2026-12-05': { income: 450000, expense: 150000, count: 3 } },
    } });
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto('/app');
  const filter = page.getByRole('group', { name: 'Lọc theo ví và ngân hàng' });
  const wallet = filter.getByRole('button', { name: 'Wallet', exact: true });
  const bank = filter.getByRole('button', { name: 'Bank', exact: true });
  const board = page.locator('.cm-calendar-board');
  const day = (number: string) => board.locator('.cm-day-slot').filter({
    has: page.locator('.cm-day-number').filter({ hasText: new RegExp(`^${number}$`) }),
  });
  const summary = page.locator('.cm-summary-card strong');
  const details = page.locator('.cm-day-view-overlay');
  await expect(filter.getByRole('button')).toHaveCount(2);
  await expect(wallet).toHaveAttribute('aria-pressed', 'false');
  await expect(bank).toHaveAttribute('aria-pressed', 'false');
  expect((await filter.boundingBox())!.y).toBeLessThan((await board.boundingBox())!.y);
  await expect(summary.first()).toContainText('150.000');

  await bank.click();
  await expect(bank).toHaveAttribute('aria-pressed', 'true');
  await expect(summary.first()).toContainText('120.000');
  await expect(summary.last()).toContainText('450.000');
  await day('5').click();
  await expect(details).toContainText('Cà phê MB Bank');
  await expect(details).toContainText('Tiền vào Vietcombank');
  await expect(details).not.toContainText('Cà phê tiền mặt');
  await expect(details.locator('.cm-day-view-title')).toContainText('330.000');
  await details.getByRole('button', { name: 'Đóng', exact: true }).click();

  await day('6').click();
  await expect(details).toContainText('Nạp tiền vào MB Bank');
  await details.getByRole('button', { name: 'Đóng', exact: true }).click();
  await page.getByRole('button', { name: 'Tìm kiếm', exact: true }).click();
  await page.getByPlaceholder('Tìm theo ghi chú hoặc danh mục...').fill('Cà phê');
  await expect(day('6')).not.toHaveClass(/has-events/);
  await day('5').click();
  await expect(details).toContainText('Cà phê MB Bank');
  await expect(details).not.toContainText('Cà phê tiền mặt');
  await expect(details).not.toContainText('Tiền vào Vietcombank');
  await details.getByRole('button', { name: 'Đóng', exact: true }).click();

  await page.getByPlaceholder('Tìm theo ghi chú hoặc danh mục...').clear();
  await bank.click();
  await expect(bank).toHaveAttribute('aria-pressed', 'false');
  await expect(summary.first()).toContainText('150.000');
  await wallet.click();
  await expect(wallet).toHaveAttribute('aria-pressed', 'true');
  await expect(summary.first()).toContainText('30.000');
  await board.getByRole('button', { name: 'Thêm giao dịch', exact: true }).click();
  await page.locator('.cm-skip-camera').click();
  await expect(page.getByRole('combobox', { name: 'Ví giao dịch' })).toHaveValue('cash');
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
  await page.getByRole('link', { name: 'Hũ & Chia bill' }).click();
  await expect(page).toHaveURL(/\/app\/toolkit$/);
  const tools = page.getByRole('region', { name: 'Hũ & Chia bill' });
  await expect(tools.getByRole('tab', { name: 'Hũ tiết kiệm' })).toHaveAttribute('aria-selected', 'true');
  await tools.getByRole('tab', { name: '30 ngày' }).click();
  await tools.locator('.cm-challenge-cell').first().click();
  await expect(tools).toContainText('1/30 ngày hoàn thành');
  await tools.getByRole('tab', { name: 'Hũ tiết kiệm' }).click();
  await expect(tools).not.toContainText('Hũ cũ trên máy');
  await tools.getByRole('button', { name: '+50k' }).click();
  await expect.poll(() => records.get('owner:savings')?.value).toMatchObject({ savedAmount: 50000 });

  activeUser = 'other';
  await page.reload();
  await expect(tools.getByRole('tab', { name: 'Hũ tiết kiệm' })).toHaveAttribute('aria-selected', 'true');
  await tools.getByRole('tab', { name: '30 ngày' }).click();
  await expect(tools).toContainText('0/30 ngày hoàn thành');
  await tools.getByRole('tab', { name: 'Hũ tiết kiệm' }).click();
  await expect(tools.locator('.cm-goal-amount b')).toHaveText('0đ');
  await expect(tools.getByRole('button', { name: 'Chuyển hũ trên máy vào tài khoản' })).toBeVisible();
});
