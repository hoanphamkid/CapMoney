import { expect, test } from './fixtures';

test('requests a reset link and sets a new password from the email link', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const email = 'owner@gmail.com';
  const token = 'af'.repeat(32);
  const requests: unknown[] = [];
  const resets: unknown[] = [];
  await page.route('**/api/auth/**', route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/auth/forgot-password') {
      requests.push(request.postDataJSON());
      return route.fulfill({ status: 204 });
    }
    if (path === '/api/auth/reset-password') {
      resets.push(request.postDataJSON());
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ status: 401, json: { error: { code: 'UNAUTHENTICATED' } } });
  });

  await page.goto('/forgot-password');
  await expect(page.getByRole('heading', { name: 'Quên mật khẩu?' })).toBeVisible();
  await page.getByLabel('Email đã đăng ký').fill(email);
  await page.getByRole('button', { name: 'Lấy lại mật khẩu' }).click();
  await expect(page.getByRole('status')).toContainText('Nếu email đã đăng ký');
  expect(requests).toEqual([{ email }]);

  await page.goto('/reset-password');
  await expect(page.getByRole('link', { name: 'Yêu cầu liên kết mới' })).toBeVisible();
  await page.goto(`/reset-password#token=${token}`);
  const password = 'my-new-private-password';
  await page.getByLabel('Mật khẩu mới').fill(password);
  await page.getByLabel('Nhập lại mật khẩu').fill('wrong-password');
  await page.getByRole('button', { name: 'Đặt lại mật khẩu' }).click();
  await expect(page.getByRole('alert')).toHaveText('Mật khẩu nhập lại chưa trùng khớp.');
  expect(resets).toHaveLength(0);
  await page.getByLabel('Nhập lại mật khẩu').fill(password);
  await page.getByRole('button', { name: 'Đặt lại mật khẩu' }).click();
  await expect(page.getByRole('status')).toContainText('Mật khẩu đã được đặt lại.');
  expect(resets).toEqual([{ token, newPassword: password }]);
  await page.getByRole('link', { name: 'Quay lại đăng nhập' }).click();
  await expect(page).toHaveURL(/\/login$/);
});
