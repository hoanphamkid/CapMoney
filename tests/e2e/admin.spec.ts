import { expect, test } from './fixtures';

test('opens the private admin dashboard, searches for a user and filters their expenses', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const admin = { id: 'admin', name: 'Quản trị CapMoney', email: 'admin@example.test', role: 'admin' };
  const alice = { id: 'alice', name: 'Minh Anh', email: 'minhanh@example.test' };
  const bob = { id: 'bob', name: 'Hải Nam', email: 'hainam@example.test' };
  const expense = (id: string, note: string, dateKey: string, amountMinor: number) => ({
    id, note, dateKey, amountMinor, currency: 'VND', categoryId: 'food', status: 'posted',
  });
  const expenses = [expense('2', 'Ăn tối', '2026-11-02', 12_500_000), expense('1', 'Mua cà phê', '2026-11-01', 4_000_000)];
  let loggedIn = false;
  await page.route('**/api/**', route => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (pathname === '/api/auth/login') {
      loggedIn = true;
      return route.fulfill({ json: { user: admin, profile: null } });
    }
    if (pathname === '/api/auth/me' && loggedIn) return route.fulfill({ json: { user: admin, profile: null } });
    if (!loggedIn) return route.fulfill({ status: 401, json: { error: { code: 'UNAUTHENTICATED' } } });
    if (pathname === '/api/transactions') return route.fulfill({ json: { transactions: [] } });
    if (pathname === '/api/admin/users') {
      const query = searchParams.get('q') ?? '';
      const users = [alice, bob].filter(user => `${user.name} ${user.email}`.includes(query));
      return route.fulfill({ json: { users, total: users.length, pageSize: 20 } });
    }
    if (pathname === `/api/admin/users/${alice.id}/expenses`) {
      const from = searchParams.get('from');
      const to = searchParams.get('to');
      const index = Number(searchParams.get('page')) - 1;
      const matching = expenses.filter(row => (!from || row.dateKey >= from) && (!to || row.dateKey <= to));
      return route.fulfill({ json: {
        user: alice, expenses: matching.slice(index, index + 1), total: matching.length, pageSize: 1,
        summary: [{ currency: 'VND', spentMinor: matching.reduce((sum, row) => sum + row.amountMinor, 0) }],
      } });
    }
    if (pathname === `/api/admin/users/${bob.id}/expenses`) {
      return route.fulfill({ json: { user: bob, expenses: [], summary: [], total: 0, pageSize: 30 } });
    }
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(admin.email);
  await page.getByLabel('Mật khẩu', { exact: true }).fill('test-admin-password');
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole('heading', { name: 'Quản lý chi tiêu' })).toBeVisible();
  const dock = page.getByRole('navigation', { name: 'Điều hướng chính' });
  const adminTab = dock.getByRole('link', { name: 'Quản trị' });
  await expect(dock.getByRole('link')).toHaveCount(5);
  await expect(adminTab).toHaveAttribute('aria-current', 'page');
  await dock.getByRole('link', { name: 'Trang chủ' }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(adminTab).toBeVisible();
  await adminTab.click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(adminTab).toHaveAttribute('aria-current', 'page');

  const search = page.getByRole('searchbox', { name: 'Tìm người dùng' });
  await search.fill(alice.email);
  await search.press('Enter');
  await expect(page.getByRole('button', { name: /Hải Nam/ })).toHaveCount(0);
  await page.getByRole('button', { name: /Minh Anh/ }).click();
  const details = page.getByRole('region', { name: alice.name });
  const expensesTable = details.getByRole('table', { name: 'Lịch sử chi tiêu' });
  await expect(details.getByRole('heading', { name: alice.name })).toBeFocused();
  await expect(search).toBeHidden();
  await expect(details).toContainText('165.000');
  await expect(expensesTable).toContainText('Ăn tối');
  await details.getByRole('button', { name: 'Trang sau' }).click();
  await expect(expensesTable).toContainText('Mua cà phê');

  const from = details.getByLabel('Từ ngày');
  const to = details.getByLabel('Đến ngày');
  const apply = details.getByRole('button', { name: 'Áp dụng' });
  await from.fill('2026-11-02');
  await to.fill('2026-11-01');
  await apply.click();
  await expect(details.getByRole('alert')).toContainText('Ngày kết thúc');
  await to.fill('2026-11-02');
  await apply.click();
  await expect(details).toContainText('125.000');
  await expect(expensesTable).toContainText('Ăn tối');
  await expect(expensesTable).not.toContainText('Mua cà phê');
  await expect(details.getByRole('button', { name: 'Trang sau' })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await details.getByRole('button', { name: 'Đổi người dùng' }).click();
  await expect(page.getByRole('heading', { name: 'Người dùng', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Chi tiêu', exact: true }).click();
  await expect(details).toContainText('125.000');
  await details.getByRole('button', { name: 'Đổi người dùng' }).click();
  await search.fill('');
  await search.press('Enter');
  await page.getByRole('button', { name: /Hải Nam/ }).click();
  await expect(page.getByRole('region', { name: bob.name })).toContainText('Người dùng này chưa có khoản chi.');
  await expect(page.getByText('Ăn tối')).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(search).toBeVisible();
  await expect(page.getByRole('region', { name: bob.name })).toBeVisible();
});

test('blocks the admin page for regular accounts without requesting administrative data', async ({ page }) => {
  const requested: string[] = [];
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith('/api/admin')) requested.push(path);
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { id: 'user', name: 'Người dùng', role: 'user' }, profile: null } });
    if (path === '/api/transactions') return route.fulfill({ json: { transactions: [] } });
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto('/admin');
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole('heading', { name: 'Quản lý chi tiêu' })).toHaveCount(0);
  const dock = page.getByRole('navigation', { name: 'Điều hướng chính' });
  await expect(dock.getByRole('link')).toHaveCount(4);
  await expect(dock.getByRole('link', { name: 'Quản trị' })).toHaveCount(0);
  expect(requested).toEqual([]);
});
