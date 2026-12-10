import { expect, test } from './fixtures';

test('opens the private admin dashboard, searches for a user and filters their expenses', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const admin = { id: 'admin', name: 'Quản trị CapMoney', email: 'admin@example.test', role: 'admin' };
  const alice = { id: 'alice', name: 'Minh Anh', email: 'minhanh@example.test' };
  const bob = { id: 'bob', name: 'Hải Nam', email: 'hainam@example.test' };
  const receiptPath = `/admin/users/${alice.id}/expenses/2/image`;
  const expense = (id: string, note: string, dateKey: string, amountMinor: number, receipt: { path: string } | null = null) => ({
    id, note, dateKey, amountMinor, receipt, currency: 'VND', categoryId: 'food', status: 'posted',
  });
  const expenses = [
    { ...expense('2', 'Ăn tối', '2026-11-02', 12_500_000, { path: receiptPath }), transactionTime: '18:00:00', source: 'webhook_mbbank' },
    expense('1', 'Mua cà phê', '2026-11-01', 4_000_000),
  ];
  let receiptRequests = 0;
  let receiptUnavailable = true;
  let loggedIn = false;
  let deleteRequests = 0;
  let passwordResetRequests = 0;
  const temporaryPassword = 'af'.repeat(16);
  let bobDeleted = false;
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
      const users = (bobDeleted ? [alice] : [alice, bob]).filter(user => `${user.name} ${user.email}`.includes(query));
      return route.fulfill({ json: { users, total: users.length, pageSize: 20 } });
    }
    if (pathname === `/api${receiptPath}`) {
      if (route.request().resourceType() !== 'image') {
        receiptRequests++;
        if (receiptUnavailable) return route.fulfill({ status: 404, json: {} });
      }
      return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="1400"><rect width="480" height="1400" fill="white"/><text x="30" y="60">Bill test</text></svg>' });
    }
    if (pathname === `/api/admin/users/${alice.id}/expenses`) {
      const from = searchParams.get('from');
      const to = searchParams.get('to');
      const index = Number(searchParams.get('page')) - 1;
      const matching = expenses.filter(row => (!from || row.dateKey >= from) && (!to || row.dateKey <= to));
      return route.fulfill({ json: {
        user: alice, expenses: matching.slice(index, index + 1), total: matching.length, pageSize: 1, canDelete: false, canResetPassword: true,
        summary: [{ currency: 'VND', spentMinor: matching.reduce((sum, row) => sum + row.amountMinor, 0) }],
      } });
    }
    if (pathname === `/api/admin/users/${bob.id}/expenses`) {
      return route.fulfill({ json: { user: bob, expenses: [], summary: [], total: 0, pageSize: 30, canDelete: true, canResetPassword: true } });
    }
    if (pathname === `/api/admin/users/${alice.id}/password-reset` && route.request().method() === 'POST') {
      passwordResetRequests++;
      expect(route.request().postDataJSON()).toEqual({ confirm: true });
      return route.fulfill({ json: { temporaryPassword, expiresAt: '2026-12-11T12:00:00Z' } });
    }
    if (pathname === `/api/admin/users/${bob.id}` && route.request().method() === 'DELETE') {
      deleteRequests++;
      bobDeleted = true;
      return route.fulfill({ status: 204 });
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
  await expect(dock.getByRole('link')).toHaveCount(6);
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
  const resetPassword = details.getByRole('button', { name: 'Đặt lại mật khẩu' });
  await resetPassword.click();
  const resetDialog = page.getByRole('dialog', { name: 'Đặt lại mật khẩu?' });
  await expect(resetDialog).toContainText(alice.email);
  await resetDialog.getByRole('button', { name: 'Hủy', exact: true }).click();
  expect(passwordResetRequests).toBe(0);
  await resetPassword.click();
  await resetDialog.getByRole('button', { name: 'Tạo mật khẩu tạm' }).click();
  const secretDialog = page.getByRole('dialog', { name: 'Mật khẩu tạm đã tạo' });
  await expect(secretDialog.getByLabel('Mật khẩu tạm')).toHaveValue(temporaryPassword);
  await secretDialog.getByRole('button', { name: 'Đóng', exact: true }).click();
  await expect(page.getByLabel('Mật khẩu tạm')).toHaveCount(0);
  await expect(resetPassword).toBeFocused();
  expect(passwordResetRequests).toBe(1);
  await expect(details).toContainText('165.000');
  await expect(expensesTable).toContainText('Ăn tối');
  const viewBill = expensesTable.getByRole('button', { name: 'Xem bill của Ăn tối' });
  const thumbnail = viewBill.locator('img');
  await expect(thumbnail).toBeVisible();
  expect(await thumbnail.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBe(480);
  expect(receiptRequests).toBe(0);
  await thumbnail.click();
  const bill = page.getByRole('dialog', { name: 'Ảnh bill' });
  await expect(bill.getByRole('alert')).toHaveText('Không tải được ảnh bill.');
  await expect(bill.getByText('MB Bank Auto', { exact: true })).toBeVisible();
  await expect(bill.getByText('18:00:00', { exact: true })).toBeVisible();
  await expect(bill.getByText('Chi tiêu', { exact: true })).toBeVisible();
  await expect(bill.getByRole('heading', { name: /125\.000\s₫/ })).toBeVisible();
  await expect(bill.getByText('Ăn tối', { exact: true })).toBeVisible();
  await expect(bill.locator('time[datetime="2026-11-02"]')).toHaveText(/2 tháng 11,? 2026/);
  await expect(bill.getByText('Ăn uống', { exact: true })).toBeVisible();
  receiptUnavailable = false;
  await bill.getByRole('button', { name: 'Thử lại' }).click();
  const image = bill.getByRole('img', { name: 'Ảnh bill của Ăn tối' });
  await expect(image).toBeVisible();
  expect(await image.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBe(480);
  const viewport = bill.getByRole('region', { name: 'Nội dung ảnh bill' });
  expect(await viewport.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
  await bill.getByRole('button', { name: 'Phóng to' }).click();
  expect(await viewport.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);
  await bill.getByRole('button', { name: 'Thu nhỏ' }).click();
  expect(await viewport.evaluate(element => element.scrollWidth)).toBe(await viewport.evaluate(element => element.clientWidth));
  await bill.getByRole('button', { name: 'Đóng ảnh bill' }).click();
  await expect(bill).toHaveCount(0);
  await expect(viewBill).toBeFocused();
  await details.getByRole('button', { name: 'Trang sau' }).click();
  await expect(expensesTable).toContainText('Mua cà phê');
  await expect(expensesTable.getByRole('button', { name: /Xem bill/ })).toHaveCount(0);
  await expect(details.getByRole('button', { name: 'Xóa tài khoản' })).toHaveCount(0);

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
  await page.getByRole('button', { name: /Minh Anh/ }).click();
  await expect(expensesTable.getByRole('columnheader', { name: 'Ảnh bill' })).toBeVisible();
  await viewBill.click();
  await expect(image).toBeVisible();
  await expect(bill.getByRole('heading', { name: /125\.000\s₫/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(bill).toHaveCount(0);

  await page.setViewportSize({ width: 674, height: 750 });
  await expect(search).toBeHidden();
  await expect(expensesTable.getByRole('row', { name: /Ăn tối/ })).toHaveCSS('display', 'grid');
  await expect(thumbnail).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await details.getByRole('button', { name: 'Đổi người dùng' }).click();
  await page.getByRole('button', { name: /Hải Nam/ }).click();
  const deleteAccount = page.getByRole('button', { name: 'Xóa tài khoản' });
  await deleteAccount.click();
  const confirmation = page.getByRole('alertdialog', { name: 'Xóa tài khoản?' });
  await expect(confirmation).toContainText(bob.email);
  await confirmation.getByRole('button', { name: 'Hủy', exact: true }).click();
  expect(deleteRequests).toBe(0);
  await deleteAccount.click();
  await confirmation.getByRole('button', { name: 'Xác nhận xóa' }).click();
  await expect(page.getByText(`Đã xóa tài khoản ${bob.name}.`)).toBeVisible();
  await expect(page.getByRole('button', { name: /Hải Nam/ })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Người dùng', exact: true })).toBeFocused();
  expect(deleteRequests).toBe(1);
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
  await expect(dock.getByRole('link')).toHaveCount(5);
  await expect(dock.getByRole('link', { name: 'Quản trị' })).toHaveCount(0);
  expect(requested).toEqual([]);
});
