import { expect, test } from './fixtures';

const emptyStats = { income: 0, expense: 0, count: 0, noPhoto: 0, uncategorized: 0, days: {} };

test('saves an avatar and respects the visibility of Pro checkout', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const user = { id: 'owner', name: 'Hoan', email: 'owner@example.test', phone: '', proEnabled: false };
  const profile = { locale: 'vi-VN', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh', avatarUrl: undefined as string | undefined };
  const order = { code: 'CPPROABCDEF0123456789', amount: 5000, bankName: 'MB Bank', accountNumber: '00424242', accountName: 'CAPMONEY TEST' };
  let orderCreated = false;
  let checkoutRequests = 0;
  let transactionWrites = 0;
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/me') {
      if (route.request().method() === 'PATCH') {
        const input = route.request().postDataJSON();
        if ('avatarUrl' in input) profile.avatarUrl = input.avatarUrl ?? undefined;
      }
      return route.fulfill({ json: { user, profile } });
    }
    if (path === '/api/auth/pro') {
      checkoutRequests++;
      if (user.proEnabled) return route.fulfill({ json: { status: 'paid' } });
      if (route.request().method() === 'POST') orderCreated = true;
      return route.fulfill({ json: orderCreated ? { status: 'pending', order } : { status: 'available', price: 5000 } });
    }
    if (path === '/api/auth/sessions') return route.fulfill({ json: { sessions: [] } });
    if (path === '/api/transactions/stats') return route.fulfill({ json: emptyStats });
    if (path.startsWith('/api/transactions')) {
      if (route.request().method() !== 'GET') transactionWrites++;
      return route.fulfill({ json: { transactions: [] } });
    }
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto('/app/settings?section=profile');
  await expect(page.getByRole('heading', { name: 'Hồ sơ cá nhân' })).toBeVisible();
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 120;
    canvas.height = 80;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#68439c';
    context.fillRect(0, 0, 120, 80);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.getByLabel('Tệp ảnh đại diện').setInputFiles({ name: 'avatar.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await expect(page.locator('.cm-profile-avatar img')).toHaveJSProperty('naturalWidth', 256);
  await page.getByRole('button', { name: 'Lưu hồ sơ' }).click();
  await expect(page.getByRole('status')).toContainText('Đã lưu hồ sơ.');
  expect(profile.avatarUrl).toMatch(/^data:image\/jpeg;base64,/);

  await page.getByRole('link', { name: 'Trang chủ', exact: true }).click();
  await expect(page.locator('.cm-home-avatar img')).toHaveJSProperty('naturalWidth', 256);
  const toolkit = page.getByRole('region', { name: 'Hũ & Chia bill' });
  const toolkitLink = page.getByRole('link', { name: 'Hũ & Chia bill' });
  await toolkitLink.click();
  if (process.env.VITE_SHOW_PRO === 'true') {
    await toolkit.getByRole('tab', { name: 'Chi tiêu tuần (Pro)' }).click();
    await expect(toolkit.getByRole('link', { name: 'Mở khóa Pro' })).toBeVisible();
    await expect(toolkit.getByText('Đã chi tuần này')).toHaveCount(0);
    await toolkit.getByRole('tab', { name: 'Chia bill (Pro)' }).click();
    await expect(toolkit.getByText('Tổng hóa đơn')).toHaveCount(0);
    await toolkit.getByRole('link', { name: 'Mở khóa Pro' }).click();
    await expect(page.getByRole('heading', { name: 'Mở khóa Pro để trải nghiệm tất cả' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Tự nhận diện bill từ ngân hàng' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Demo nhận diện bill' })).toBeVisible();
    await expect(page.locator('.cm-pro-price')).toContainText('5.000');
    await page.getByRole('button', { name: 'Thanh toán để mở khóa Pro' }).click();
    await expect(page.locator('.cm-pro-payment')).toContainText(order.code);
    await expect(page.locator('.cm-pro-payment')).toContainText('5.000');
    await page.getByRole('button', { name: 'Kiểm tra thanh toán' }).click();
    await expect(page.getByRole('status')).toContainText('Chưa nhận được xác nhận chuyển khoản.');
    await expect(page.getByRole('heading', { name: 'Bạn đã mở khóa Pro' })).toHaveCount(0);
    user.proEnabled = true;
    await page.getByRole('button', { name: 'Kiểm tra thanh toán' }).click();
    await expect(page.getByRole('heading', { name: 'Bạn đã mở khóa Pro' })).toBeVisible();
    const demo = page.getByRole('region', { name: 'Demo nhận diện bill' });
    await demo.getByRole('button', { name: /Mở bill mẫu/ }).click();
    await expect(demo.getByText('Bill tự động')).toBeVisible();
    await expect(demo.getByText('Thanh toán cà phê')).toBeVisible();
    await demo.getByLabel('Ảnh hóa đơn mẫu').setInputFiles({ name: 'demo-bill.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await expect(page.getByAltText('Ảnh cần cắt')).toBeVisible();
    await page.getByRole('button', { name: 'Dùng ảnh này' }).click();
    await expect(demo.getByAltText('Ảnh hóa đơn trong demo')).toHaveJSProperty('naturalWidth', 900);
    await expect(demo.getByText('Chi tiêu 68.000 ₫')).toBeVisible();
    expect(await demo.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(transactionWrites).toBe(0);
    await demo.getByRole('button', { name: 'Đặt lại demo' }).click();
    await expect(demo.getByAltText('Ảnh hóa đơn trong demo')).toHaveCount(0);
    await page.getByRole('link', { name: 'Về trang chủ' }).click();
  } else {
    await expect(toolkit.getByRole('tab', { name: /Chi tiêu tuần|Chia bill/ })).toHaveCount(0);
    await toolkit.getByRole('tab', { name: 'Tổng quan' }).click();
    await expect(toolkit.getByRole('button', { name: /Chi tiêu tuần|Chia bill nhóm/ })).toHaveCount(0);
    await page.goto('/app/settings?section=pro');
    await expect(page).toHaveURL(/\/app\/settings$/);
    await expect(page.getByRole('heading', { name: 'Cài đặt', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: /Mở khóa Pro|CapMoney Pro/ })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Demo nhận diện bill' })).toHaveCount(0);
    expect(checkoutRequests).toBe(0);
    user.proEnabled = true;
    await page.getByRole('link', { name: 'Trang chủ', exact: true }).click();
  }
  await page.reload();
  await toolkitLink.click();
  await toolkit.getByRole('tab', { name: 'Chi tiêu tuần', exact: true }).click();
  await expect(toolkit.getByText('Đã chi tuần này')).toBeVisible();
  await toolkit.getByRole('tab', { name: 'Chia bill', exact: true }).click();
  await expect(toolkit.getByText('Tổng hóa đơn')).toBeVisible();
  await toolkit.getByLabel('Tổng hóa đơn').fill('480000');
  await toolkit.getByRole('button', { name: '÷3' }).click();
  await expect(toolkit.locator('.cm-split-result-box strong')).toHaveText('160.000đ');
  await expect(page).toHaveURL(/\/app\/toolkit\?tab=split$/);
  await page.reload();
  await expect(toolkit.getByRole('tab', { name: 'Chia bill', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('link', { name: 'Trang chủ', exact: true }).click();

  await page.getByRole('button', { name: 'Tài khoản và cài đặt' }).click();
  await page.getByRole('link', { name: /Chỉnh sửa hồ sơ/ }).click();
  await expect(page.locator('.cm-profile-avatar img')).toBeVisible();
  await page.getByRole('button', { name: 'Gỡ ảnh' }).click();
  await page.getByRole('button', { name: 'Lưu hồ sơ' }).click();
  await expect(page.locator('.cm-profile-avatar img')).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('Đã lưu hồ sơ.');
  expect(profile.avatarUrl).toBeUndefined();
  expect(user.proEnabled).toBe(true);
});

test('shows daily spending across a month boundary and lets the user browse previous weeks', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.clock.setFixedTime(new Date('2026-12-02T12:00:00Z'));
  const ranges: { from: string | null; to: string | null }[] = [];
  await page.route('**/api/**', route => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (pathname === '/api/auth/me') {
      return route.fulfill({ json: { user: { id: 'owner', name: 'Hoan', email: 'owner@example.test', proEnabled: true }, profile: {} } });
    }
    if (pathname === '/api/transactions/stats') {
      if (searchParams.get('type') !== 'expense') return route.fulfill({ json: emptyStats });
      const from = searchParams.get('from');
      ranges.push({ from, to: searchParams.get('to') });
      if (from === '2026-11-30') return route.fulfill({ json: {
        ...emptyStats, expense: 125000, count: 3,
        days: {
          '2026-11-30': { income: 0, expense: 55000, count: 2 },
          '2026-12-02': { income: 0, expense: 70000, count: 1 },
        },
      } });
      return route.fulfill({ json: {
        ...emptyStats, expense: 45000, count: 1,
        days: { '2026-11-29': { income: 0, expense: 45000, count: 1 } },
      } });
    }
    if (pathname === '/api/transactions') return route.fulfill({ json: { transactions: [] } });
    if (pathname === '/api/wallets') return route.fulfill({ json: { wallets: [] } });
    if (pathname === '/api/loans') return route.fulfill({ json: { loans: [] } });
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto('/app');
  await page.getByRole('link', { name: 'Hũ & Chia bill' }).click();
  expect(ranges).toHaveLength(0);
  const toolkit = page.getByRole('region', { name: 'Hũ & Chia bill' });
  await toolkit.getByRole('tab', { name: 'Chi tiêu tuần', exact: true }).click();
  const week = toolkit.getByRole('region', { name: 'Chi tiêu tuần' });
  await expect(week.getByText('30/11/2026 – 06/12/2026')).toBeVisible();
  await expect(week.locator('.cm-week-total strong')).toContainText('125.000');
  await expect(week.getByRole('button', { name: /3 tháng 12.*chưa đến ngày/ })).toBeDisabled();
  const monday = week.getByRole('button', { name: /30 tháng 11.*55\.000/ });
  await monday.click();
  await expect(monday).toHaveAttribute('aria-pressed', 'true');
  await expect(week.locator('.cm-week-day-detail')).toContainText('2 khoản chi');
  await expect(week.locator('.cm-week-day-detail strong')).toContainText('55.000');
  expect(await week.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);

  await week.getByRole('button', { name: 'Tuần trước' }).click();
  await expect(week.getByText('23/11/2026 – 29/11/2026')).toBeVisible();
  await expect(week.locator('.cm-week-total strong')).toContainText('45.000');
  await week.getByRole('button', { name: 'Tuần sau' }).click();
  await expect(week.locator('.cm-week-total strong')).toContainText('125.000');
  await expect(week.getByRole('button', { name: 'Tuần sau' })).toBeDisabled();
  const requestedWeeks = new Set(ranges.map(({ from, to }) => `${from}/${to}`));
  expect(requestedWeeks).toEqual(new Set(['2026-11-30/2026-12-02', '2026-11-23/2026-11-29']));
});
