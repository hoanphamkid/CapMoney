import { expect, test } from './fixtures';
import type { Loan, LoanPhotoUpload } from '../../frontend/src/services/loansApi';

test('shows the lending date, days until repayment, and days overdue on a recorded loan', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.clock.setFixedTime(new Date('2026-11-26T17:05:00Z'));
  const loans: Loan[] = [];
  await page.route('**/api/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { id: 'owner', name: 'An', email: 'owner@example.test' }, profile: {} } });
    if (path === '/api/loans' && request.method() === 'POST') {
      const loan = { ...request.postDataJSON(), payments: [] } as Loan;
      loans.push(loan);
      return route.fulfill({ status: 201, json: { loan } });
    }
    if (path === '/api/loans') return route.fulfill({ json: { loans } });
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto('/app/loans');
  await page.getByRole('button', { name: 'Ghi cho mượn' }).click();
  const form = page.getByRole('dialog', { name: 'Cho mượn' });
  await form.getByLabel('Cho ai mượn?').fill('Bạn Lan');
  await form.getByLabel('Số tiền gốc').fill('150000');
  await expect(form.getByLabel('Ngày phát sinh')).toHaveValue('2026-11-27');
  await form.getByLabel('Hạn trả (tùy chọn)').fill('2026-11-28');
  await form.getByRole('button', { name: 'Lưu khoản mới' }).click();

  const details = page.getByRole('dialog', { name: 'Bạn Lan' });
  const row = page.getByRole('button', { name: /Bạn Lan/ });
  const countdown = 'Còn 1 ngày đến hạn (28/11/2026)';
  await expect(details).toContainText(countdown);
  await details.getByRole('button', { name: 'Đóng' }).click();
  await expect(row).toContainText('Cho mượn từ ngày 27/11/2026');
  await expect(row).toContainText(countdown);

  await page.clock.setFixedTime(new Date('2026-11-27T17:05:00Z'));
  await page.reload();
  await expect(row).toContainText('Đến hạn hôm nay');

  await page.clock.setFixedTime(new Date('2026-11-30T17:05:00Z'));
  await page.reload();
  const overdue = 'Quá hạn 3 ngày (28/11/2026)';
  await expect(row.locator('time')).toHaveAttribute('datetime', '2026-11-27');
  await expect(row).toContainText(overdue);
  await row.click();
  await expect(details).toContainText(overdue);
});

test('opens the loan journal from the dock and records partial and full payments', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  const loans: Loan[] = [];
  await page.route('**/api/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { id: 'owner', name: 'An', email: 'owner@example.test' }, profile: {} } });
    if (path === '/api/transactions') return route.fulfill({ json: { transactions: [] } });
    if (path === '/api/wallets') return route.fulfill({ json: { wallets: [] } });
    if (path === '/api/loans' && request.method() === 'POST') {
      const loan = { ...request.postDataJSON(), payments: [] } as Loan;
      loans.push(loan);
      return route.fulfill({ status: 201, json: { loan } });
    }
    if (path === '/api/loans') return route.fulfill({ json: { loans } });
    if (path.endsWith('/payments')) {
      const loan = loans.find(entry => path.includes(entry.id))!;
      loan.payments.unshift(request.postDataJSON());
      return route.fulfill({ status: 201, json: { loan } });
    }
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto('/app');
  await page.getByRole('navigation', { name: 'Điều hướng chính' }).getByRole('link', { name: 'Vay & cho mượn' }).click();
  await expect(page.getByRole('heading', { name: 'Vay & cho mượn' })).toBeVisible();
  await page.getByRole('button', { name: 'Ghi đi vay' }).click();
  const form = page.getByRole('dialog', { name: 'Đi vay' });
  await expect(form.getByRole('button', { name: 'Thêm ảnh' })).toBeVisible();
  await form.getByLabel('Vay từ ai?').fill('Chị Mai');
  await form.getByLabel('Số tiền gốc').fill('300000');
  await form.getByLabel('Ngày phát sinh').fill('2020-11-15');
  await form.getByLabel('Hạn trả (tùy chọn)').fill('2020-11-20');
  await form.getByRole('button', { name: 'Lưu khoản mới' }).click();

  const details = page.getByRole('dialog', { name: 'Chị Mai' });
  await expect(details).toContainText('300.000');
  await details.getByRole('button', { name: 'Ghi trả tiền' }).click();
  const payment = page.getByRole('dialog', { name: 'Ghi trả tiền' });
  await payment.getByLabel('Số tiền thanh toán').fill('100000');
  await payment.getByRole('button', { name: 'Lưu thanh toán' }).click();
  await expect(details.locator('.loans-principal-value')).toHaveText('300.000 ₫');
  await expect(details.locator('.loans-detail-balances span').filter({ hasText: 'Còn phải trả' })).toContainText('200.000 ₫');
  await expect(details.getByRole('region', { name: 'Lịch sử thanh toán' })).toContainText('100.000');
  await details.getByRole('button', { name: 'Đóng' }).click();
  await page.getByRole('button', { name: /1 khoản đến hạn/ }).click();
  const row = page.locator('.loans-row').filter({ hasText: 'Chị Mai' });
  await expect(row).toContainText('Đi vay từ ngày 15/11/2020');
  await expect(row).toContainText('Quá hạn');
  await row.click();
  await details.getByRole('button', { name: 'Ghi trả tiền' }).click();
  await payment.getByRole('button', { name: 'Điền toàn bộ số còn lại' }).click();
  await payment.getByRole('button', { name: 'Lưu thanh toán' }).click();
  await expect(details).toContainText('Đã hoàn tất');
  await details.getByRole('button', { name: 'Đóng' }).click();

  await expect(row).toHaveCount(0);
  await page.getByLabel('Trạng thái khoản vay').selectOption('done');
  await expect(row).toContainText('Đã tất toán');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('link', { name: 'Sổ ví' }).click();
  await expect(page.getByRole('heading', { name: 'Ví của tôi' })).toBeVisible();
});

test('previews loan attachments before saving and reopens them from the loan detail', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const loans: Loan[] = [];
  const images = new Map<string, Buffer>();
  const attempts: { id: string; photos: LoanPhotoUpload[] }[] = [];
  await page.route('**/api/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { id: 'owner', name: 'An', email: 'owner@example.test' }, profile: {} } });
    if (path === '/api/loans' && request.method() === 'POST') {
      const { photos, ...details } = request.postDataJSON() as Omit<Loan, 'payments' | 'photos'> & { photos: LoanPhotoUpload[] };
      attempts.push({ id: details.id, photos });
      if (attempts.length === 1) return route.fulfill({ status: 503, json: { error: { code: 'API_UNAVAILABLE', message: 'Hãy thử lưu lại.' } } });
      const loan = { ...details, payments: [], photos: photos.map(({ id, jpeg }) => {
        const url = `/api/loans/${details.id}/photos/${id}`;
        images.set(url, Buffer.from(jpeg, 'base64'));
        return { id, url };
      }) };
      loans.push(loan);
      return route.fulfill({ status: 201, json: { loan } });
    }
    if (path === '/api/loans') return route.fulfill({ json: { loans } });
    const image = images.get(path);
    if (image) return route.fulfill({ contentType: 'image/jpeg', body: image });
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto('/app/loans');
  await page.getByRole('button', { name: 'Ghi cho mượn' }).click();
  const form = page.getByRole('dialog', { name: 'Cho mượn' });
  const attachments = form.getByRole('region', { name: 'Ảnh đính kèm' });
  const save = form.getByRole('button', { name: 'Lưu khoản mới' });
  await expect(attachments.getByRole('button', { name: 'Thêm ảnh' })).toBeInViewport();
  await form.getByLabel('Cho ai mượn?').fill('Bạn An');
  await form.getByLabel('Số tiền gốc').fill('150000');
  const png = await page.evaluate(() => document.createElement('canvas').toDataURL('image/png').split(',')[1]);
  await attachments.getByLabel('Chọn ảnh đính kèm').setInputFiles(['bien-nhan.png', 'giay-vay.png'].map(name => ({
    name, mimeType: 'image/png', buffer: Buffer.from(png, 'base64'),
  })));
  await expect(attachments.getByRole('button', { name: /^Xem ảnh/ })).toHaveCount(2);
  await attachments.getByRole('button', { name: 'Xem ảnh 2' }).click();
  await expect(attachments.getByRole('img', { name: 'Ảnh đính kèm 2' })).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
  await attachments.getByRole('button', { name: 'Xóa ảnh', exact: true }).click();
  await attachments.getByRole('button', { name: 'Xác nhận xóa ảnh' }).click();
  await expect(attachments.getByRole('button', { name: /^Xem ảnh/ })).toHaveCount(1);
  expect(attempts).toHaveLength(0);

  await save.click();
  await expect(form.getByRole('alert')).toHaveText('Hãy thử lưu lại.');
  await expect(attachments.getByRole('button', { name: 'Xem ảnh 1' })).toBeVisible();
  await save.click();
  const details = page.getByRole('dialog', { name: 'Bạn An' });
  const gallery = details.getByRole('region', { name: 'Ảnh đính kèm' });
  await expect(gallery.getByRole('button', { name: 'Xem ảnh 1' })).toBeVisible();
  expect(attempts).toHaveLength(2);
  expect(attempts[0].photos).toHaveLength(1);
  expect(attempts[1]).toEqual(attempts[0]);

  await page.reload();
  await page.getByRole('button', { name: /Bạn An/ }).click();
  await gallery.getByRole('button', { name: 'Xem ảnh 1' }).click();
  const preview = gallery.getByRole('img', { name: 'Ảnh đính kèm 1' });
  await expect.poll(() => preview.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
});

test('adds multiple loan photos at once and can reopen and remove them', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const loan: Loan = {
    id: 'loan', kind: 'lend', person: 'Bạn Minh', amount: 200000, openedOn: '2026-01-01', dueOn: null,
    note: '', payments: [], photos: [],
  };
  const images = new Map<string, string>();
  await page.route('**/api/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { id: 'owner', name: 'An', email: 'owner@example.test' }, profile: {} } });
    if (path === '/api/loans') return route.fulfill({ json: { loans: [loan] } });
    if (path === '/api/loans/loan/photos' && request.method() === 'POST') {
      const { id, jpeg } = request.postDataJSON();
      images.set(id, jpeg);
      loan.photos!.push({ id, url: path + '/' + id });
      return route.fulfill({ status: 201, json: { loan } });
    }
    if (path.startsWith('/api/loans/loan/photos/')) {
      const id = path.split('/').pop()!;
      if (request.method() === 'DELETE') {
        loan.photos = loan.photos!.filter(photo => photo.id !== id);
        images.delete(id);
        return route.fulfill({ json: { loan } });
      }
      const jpeg = images.get(id);
      if (jpeg) return route.fulfill({ contentType: 'image/jpeg', body: Buffer.from(jpeg, 'base64') });
    }
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto('/app/loans');
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 50;
    canvas.height = 80;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#673ab7';
    ctx.fillRect(0, 0, 50, 80);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const row = page.getByRole('button', { name: /Bạn Minh/ });
  await row.click();
  const details = page.getByRole('dialog', { name: 'Bạn Minh' });
  await details.getByRole('button', { name: 'Sửa thông tin' }).click();
  const form = page.getByRole('dialog', { name: 'Sửa khoản vay/mượn' });
  const gallery = form.getByRole('region', { name: 'Ảnh đính kèm' });
  await gallery.getByLabel('Chọn nhiều ảnh đính kèm').setInputFiles(['biên nhận', 'giấy vay'].map(name => ({
    name: name + '.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64'),
  })));
  await expect(gallery.getByRole('status')).toHaveText('Đã thêm 2 ảnh.');
  await expect(gallery.getByRole('button', { name: /^Xem ảnh/ })).toHaveCount(2);

  await form.getByRole('button', { name: 'Đóng' }).click();
  await page.reload();
  await row.click();
  await page.getByRole('dialog', { name: 'Bạn Minh' }).getByRole('button', { name: 'Sửa thông tin' }).click();
  const reopenedForm = page.getByRole('dialog', { name: 'Sửa khoản vay/mượn' });
  const reopenedGallery = reopenedForm.getByRole('region', { name: 'Ảnh đính kèm' });
  await reopenedGallery.getByRole('button', { name: 'Xem ảnh 2' }).click();
  const image = reopenedGallery.getByRole('img', { name: 'Ảnh đính kèm 2' });
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalHeight)).toBe(80);
  await reopenedGallery.getByRole('button', { name: 'Xóa ảnh', exact: true }).click();
  await reopenedGallery.getByRole('button', { name: 'Xác nhận xóa ảnh' }).click();
  await expect(reopenedGallery.getByRole('button', { name: /^Xem ảnh/ })).toHaveCount(1);
});

test('shows principal and can increase debt, edit and delete a payment with photos on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 350, height: 760 });
  await page.clock.setFixedTime(new Date('2026-12-03T12:00:00Z'));
  const loan: Loan = {
    id: 'loan', kind: 'lend', person: 'Bạn Dung', amount: 500000, openedOn: '2026-11-26', dueOn: null, note: '',
    payments: [{ id: 'payment', amount: 2, date: '2026-11-28', note: 'Ghi chú cũ' }],
  };
  const images = new Map<string, string>();
  const wallet = { id: 'wallet', name: 'Tiền mặt', currency: 'VND', balance: 300000 };
  let edits = 0;
  let deletions = 0;
  await page.route('**/api/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { id: 'owner', name: 'An', email: 'owner@example.test' }, profile: {} } });
    if (path === '/api/wallets') return route.fulfill({ json: { wallets: [wallet] } });
    if (path === '/api/loans') return route.fulfill({ json: { loans: [loan] } });
    if (path === '/api/loans/loan/additions' && request.method() === 'POST') {
      const { id, amount } = request.postDataJSON();
      expect(id).toMatch(/^[a-f0-9-]{36}$/);
      expect(amount).toBe(50000);
      loan.amount += amount;
      return route.fulfill({ status: 201, json: { loan } });
    }
    if (path === '/api/loans/loan/payments/payment' && request.method() === 'PATCH') {
      const { amount, date, note, walletId, addPhotos, removePhotoIds } = request.postDataJSON();
      expect(walletId).toBe(wallet.id);
      for (const id of removePhotoIds) images.delete(id);
      for (const photo of addPhotos) images.set(photo.id, photo.jpeg);
      loan.payments[0] = {
        id: 'payment', amount, date, note, walletId,
        photos: [...images.keys()].map(id => ({ id, url: `/api/loans/loan/photos/${id}` })),
      };
      edits++;
      return route.fulfill({ json: { loan } });
    }
    if (path === '/api/loans/loan/payments/payment' && request.method() === 'DELETE') {
      loan.payments = [];
      images.clear();
      deletions++;
      return route.fulfill({ json: { loan } });
    }
    if (path.startsWith('/api/loans/loan/photos/')) {
      const jpeg = images.get(path.split('/').pop()!);
      if (jpeg) return route.fulfill({ contentType: 'image/jpeg', body: Buffer.from(jpeg, 'base64') });
    }
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto('/app/loans');
  const row = page.getByRole('button', { name: /Bạn Dung/ });
  const detail = page.getByRole('dialog', { name: 'Bạn Dung' });
  await row.click();
  const remaining = detail.locator('.loans-detail-balances span').filter({ hasText: 'Còn phải thu' });
  await expect(detail.locator('.loans-principal-value')).toHaveText('500.000 ₫');
  await detail.getByRole('button', { name: 'Cộng số nợ' }).click();
  const addition = page.getByRole('dialog', { name: 'Cộng số nợ' });
  await expect(addition.locator('.loans-principal-value')).toHaveText('500.000 ₫');
  await addition.getByLabel('Số tiền cộng thêm').fill('50000');
  await expect(addition.locator('.loans-detail-money').filter({ hasText: 'Số tiền còn lại sau khi cộng' })).toContainText('549.998 ₫');
  await addition.getByRole('button', { name: 'Cộng vào số nợ' }).click();
  await expect(detail.locator('.loans-principal-value')).toHaveText('550.000 ₫');
  await expect(remaining).toContainText('549.998 ₫');

  await detail.getByRole('button', { name: 'Sửa thanh toán ngày 28/11/2026' }).click();
  const edit = page.getByRole('dialog', { name: 'Sửa thanh toán' });
  await expect(edit.getByLabel('Số tiền thanh toán')).toHaveValue('2');
  await edit.getByLabel('Số tiền thanh toán').fill('20000');
  await edit.getByLabel('Ngày thanh toán').fill('2026-11-30');
  await edit.getByLabel('Ví nhận tiền trả nợ').selectOption(wallet.id);
  await edit.getByLabel('Ghi chú').fill('Đã chuyển khoản');
  const png = await page.evaluate(() => document.createElement('canvas').toDataURL('image/png').split(',')[1]);
  await edit.getByLabel('Chọn ảnh thanh toán').setInputFiles({ name: 'bien-nhan.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await expect(edit.getByRole('button', { name: 'Xem ảnh 1' })).toBeVisible();
  expect(edits).toBe(0);
  await edit.getByRole('button', { name: 'Lưu thay đổi' }).click();
  await expect(remaining).toContainText('530.000 ₫');
  const history = detail.getByRole('region', { name: 'Lịch sử thanh toán' });
  await expect(history).toContainText('Đã chuyển khoản');
  await expect(history).toContainText('Tiền mặt');
  await expect(history.getByRole('button', { name: 'Sửa thanh toán ngày 30/11/2026' })).toBeVisible();

  await page.reload();
  await row.click();
  await history.getByRole('button', { name: 'Xem ảnh 1' }).click();
  const preview = history.getByRole('img', { name: 'Ảnh đính kèm 1' });
  await expect.poll(() => preview.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
  await history.getByRole('button', { name: 'Sửa thanh toán ngày 30/11/2026' }).click();
  await edit.getByRole('button', { name: 'Xem ảnh 1' }).click();
  await edit.getByRole('button', { name: 'Xóa ảnh', exact: true }).click();
  await edit.getByRole('button', { name: 'Xác nhận xóa ảnh' }).click();
  await edit.getByRole('button', { name: 'Đóng', exact: true }).click();
  await expect(history.getByRole('button', { name: 'Xem ảnh 1' })).toBeVisible();
  expect(edits).toBe(1);

  const remove = history.getByRole('button', { name: 'Xóa thanh toán ngày 30/11/2026' });
  const confirmation = page.getByRole('dialog', { name: 'Xóa lần thanh toán?' });
  await remove.click();
  await expect(confirmation).toContainText('20.000 ₫');
  await confirmation.getByRole('button', { name: 'Hủy' }).click();
  await expect(history.getByRole('button', { name: 'Xem ảnh 1' })).toBeVisible();
  expect(deletions).toBe(0);
  await remove.click();
  await confirmation.getByRole('button', { name: 'Xác nhận xóa' }).click();
  await expect(history).toContainText('Chưa ghi khoản thanh toán nào.');
  await expect(detail.locator('.loans-principal-value')).toHaveText('550.000 ₫');
  await expect(remaining).toContainText('550.000 ₫');
  await expect(detail.getByRole('progressbar')).toHaveAttribute('value', '0');
  expect(deletions).toBe(1);
});
