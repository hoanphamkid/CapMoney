import { expect, test, type Page } from './fixtures';

const user = { id: 'owner', email: 'owner@example.test', name: 'Owner', role: 'user' };
const transaction = { id: '507f1f77bcf86cd799439011', type: 'expense', amount: 10000, amountMinor: 1000000, note: 'Hóa đơn', categoryId: 'bills', walletId: '507f1f77bcf86cd799439012', dateKey: '2026-11-13', transactionTime: '00:50:00', source: 'manual', status: 'posted', imageUrl: null };

type CameraTestWindow = Window & {
  testCamera: { grant: () => void; requests: string[]; tracks: MediaStreamTrack[] };
};

type ReceiptTestWindow = Window & {
  receiptScans: ((text: string) => void)[];
};

async function mockReceiptOcr(page: Page) {
  await page.addInitScript(() => {
    const scans: ReceiptTestWindow['receiptScans'] = [];
    (window as ReceiptTestWindow).receiptScans = scans;
    Object.defineProperty(window, 'TextDetector', { value: class {
      detect() {
        return new Promise(resolve => scans.push(rawValue => resolve([{ rawValue }])));
      }
    } });
    Object.defineProperty(window, 'Tesseract', { value: {
      createWorker: async () => ({ recognize: async () => ({ data: { text: '' } }) }),
    } });
  });
  const scanCount = () => page.evaluate(() => (window as ReceiptTestWindow).receiptScans.length);
  const finishScan = (index: number, text: string) => page.evaluate(async ({ index, text }) => {
    (window as ReceiptTestWindow).receiptScans[index](text);
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  }, { index, text });
  return { scanCount, finishScan };
}

async function fixture(page: Page, initiallyExpired = false) {
  let expired = initiallyExpired;
  let refreshes = 0;
  let imageUrl: string | null = transaction.imageUrl;
  let imageOrigin: 'ai' | undefined;
  const uploads: string[] = [];
  const wallets = [
    { id: transaction.walletId, name: 'Wallet', type: 'cash', balance: 100000, balanceMinor: 10000000, currency: 'VND', color: '#163e36' },
    { id: '507f1f77bcf86cd799439013', name: 'Bank', type: 'bank', balance: 200000, balanceMinor: 20000000, currency: 'VND', color: '#3c6684' },
  ];
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/refresh') {
      refreshes++;
      await new Promise(resolve => setTimeout(resolve, 50));
      expired = false;
      await route.fulfill({ json: { user } });
    } else if (expired) {
      await route.fulfill({ status: 401, json: { error: { code: 'UNAUTHENTICATED', message: 'Phiên truy cập hết hạn' } } });
    } else if (path === '/api/auth/me') {
      await route.fulfill({ json: { user, profile: {} } });
    } else if (path === '/api/transactions') {
      await route.fulfill({ json: { transactions: [{ ...transaction, imageUrl, imageOrigin }] } });
    } else if (path === '/api/wallets') {
      await route.fulfill({ json: { wallets } });
    } else if (path.startsWith('/api/wallets/') && route.request().method() === 'PATCH') {
      const wallet = wallets.find(row => path.endsWith(row.id))!;
      Object.assign(wallet, route.request().postDataJSON());
      await route.fulfill({ json: { wallet } });
    } else if (path === `/api/transactions/${transaction.id}` && route.request().method() === 'PUT') {
      const body = route.request().postData() ?? '';
      uploads.push(body);
      if (body.includes('name="image"')) {
        imageUrl = `/api/transactions/${transaction.id}/image`;
        imageOrigin = body.includes('name="imageOrigin"\r\n\r\nai') ? 'ai' : undefined;
      }
      await route.fulfill({ json: { transaction: { ...transaction, imageUrl, imageOrigin } } });
    } else {
      await route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Not found' } } });
    }
  });
  return { expire: () => { expired = true; }, refreshes: () => refreshes, uploads, wallets };
}

test('restores the session when reopening the app after the access cookie expires', async ({ page }) => {
  const state = await fixture(page, true);
  await page.goto('/app/transactions');
  await expect(page.locator('.ledger-row')).toBeVisible();
  await expect(page).toHaveURL(/\/app\/transactions$/);
  expect(state.refreshes()).toBe(1);
  await page.reload();
  await expect(page.locator('.ledger-row')).toBeVisible();
  expect(state.refreshes()).toBe(1);
});

test('shares one refresh across simultaneous protected requests', async ({ page }) => {
  const state = await fixture(page);
  await page.goto('/app/transactions');
  await expect(page.locator('.ledger-row')).toBeVisible();
  state.expire();
  const counts = await page.evaluate(async () => {
    const modulePath = '/src/services/api.ts';
    const { api } = await import(modulePath);
    const [wallets, transactions] = await Promise.all([api.wallets(), api.transactions()]);
    return [wallets.wallets.length, transactions.transactions.length];
  });
  expect(counts).toEqual([2, 1]);
  expect(state.refreshes()).toBe(1);
});

test('does not refresh or loop when a login password is incorrect', async ({ page }) => {
  const state = await fixture(page);
  await page.route('**/api/auth/login', route => route.fulfill({ status: 401, json: { error: { code: 'INVALID_CREDENTIALS', message: 'Email hoặc mật khẩu không đúng' } } }));
  await page.goto('/app/transactions');
  await expect(page.locator('.ledger-row')).toBeVisible();
  const code = await page.evaluate(async () => {
    const modulePath = '/src/services/api.ts';
    const { api } = await import(modulePath);
    try { await api.login({ email: 'wrong@example.test', password: 'wrong-password', remember: true }); }
    catch (error) { return (error as { code: string }).code; }
  });
  expect(code).toBe('INVALID_CREDENTIALS');
  expect(state.refreshes()).toBe(0);
});

test('opens the private password form after entering a temporary password', async ({ page }) => {
  const temporaryPassword = 'fa'.repeat(16);
  const newPassword = 'my-private-test-password';
  let passwordChanged = false;
  await page.route('**/api/auth/**', route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/auth/login') {
      if (!passwordChanged) {
        expect(request.postDataJSON().password).toBe(temporaryPassword);
        return route.fulfill({ status: 403, json: { error: { code: 'PASSWORD_CHANGE_REQUIRED' } } });
      }
      expect(request.postDataJSON().password).toBe(newPassword);
      return route.fulfill({ json: { user, profile: {} } });
    }
    if (path === '/api/auth/password/temporary') {
      expect(request.postDataJSON()).toEqual({ email: user.email, temporaryPassword, newPassword });
      passwordChanged = true;
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ status: 401, json: { error: { code: 'UNAUTHENTICATED' } } });
  });

  await page.goto('/login');
  await page.getByRole('button', { name: 'Quên mật khẩu?' }).click();
  await expect(page.getByRole('status')).toContainText('liên hệ quản trị viên');
  await page.getByLabel('Email', { exact: true }).fill(user.email);
  await page.getByLabel('Mật khẩu', { exact: true }).fill(temporaryPassword);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Đặt mật khẩu riêng' })).toBeVisible();
  await page.getByLabel('Mật khẩu mới').fill(newPassword);
  await page.getByLabel('Nhập lại mật khẩu').fill(newPassword);
  await page.getByRole('button', { name: 'Lưu mật khẩu mới' }).click();
  await expect(page.getByRole('status')).toContainText('Đã đặt mật khẩu mới.');
  await expect(page.getByLabel('Mật khẩu', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Email', { exact: true })).toHaveValue(user.email);
  await page.getByLabel('Mật khẩu', { exact: true }).fill(newPassword);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page).toHaveURL(/\/app$/);
});

test('starts the camera on first permission grant and restarts it after cancelling an album crop', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixture(page);
  await page.addInitScript(() => {
    let grant!: () => void;
    const permission = new Promise<void>(resolve => { grant = resolve; });
    const camera = { grant, requests: [] as string[], tracks: [] as MediaStreamTrack[] };
    (window as unknown as CameraTestWindow).testCamera = camera;

    navigator.mediaDevices.getUserMedia = async constraints => {
      const video = constraints?.video as MediaTrackConstraints;
      camera.requests.push((video.facingMode as ConstrainDOMStringParameters).ideal as string);
      await permission;
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 48;
      const context = canvas.getContext('2d')!;
      const stream = canvas.captureStream(12);
      const track = stream.getVideoTracks()[0];
      camera.tracks.push(track);
      function drawFrame() {
        if (track.readyState === 'ended') return;
        context.fillStyle = '#40a176';
        context.fillRect(0, 0, canvas.width, canvas.height);
        requestAnimationFrame(drawFrame);
      }
      drawFrame();
      return stream;
    };
  });

  await page.goto('/app/transactions');
  await page.getByRole('button', { name: 'Ghi chi', exact: true }).click();
  await expect(page.getByText('Đang mở camera…')).toBeVisible();
  const cameraState = () => page.evaluate(() => {
    const camera = (window as unknown as CameraTestWindow).testCamera;
    return { requests: camera.requests, tracks: camera.tracks.map(track => track.readyState) };
  });
  await expect.poll(cameraState).toEqual({ requests: ['environment'], tracks: [] });
  await page.evaluate(() => (window as unknown as CameraTestWindow).testCamera.grant());

  const preview = page.locator('.cm-camera-video');
  const isPlaying = () => preview.evaluate((video: HTMLVideoElement) => (
    video.srcObject instanceof MediaStream && !video.paused && video.videoWidth === 64 && video.readyState >= 2
  ));
  await expect.poll(isPlaying).toBe(true);
  await expect(page.locator('.cm-camera-fallback')).toHaveCount(0);

  await page.getByRole('button', { name: 'Đổi camera' }).click();
  await expect.poll(cameraState).toEqual({ requests: ['environment', 'user'], tracks: ['ended', 'live'] });
  await expect.poll(isPlaying).toBe(true);

  const png = await page.evaluate(() => document.createElement('canvas').toDataURL('image/png').split(',')[1]);
  await page.locator('.cm-camera-sheet input[type="file"]').setInputFiles({
    name: 'album.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64'),
  });
  await expect(page.getByRole('button', { name: 'Hủy cắt ảnh' })).toBeVisible();
  await expect.poll(cameraState).toEqual({ requests: ['environment', 'user'], tracks: ['ended', 'ended'] });
  await page.getByRole('button', { name: 'Hủy cắt ảnh' }).click();
  await expect.poll(isPlaying).toBe(true);
  await expect(page.locator('.cm-camera-fallback')).toHaveCount(0);

  await page.getByRole('button', { name: 'Hủy', exact: true }).click();
  await expect.poll(cameraState).toEqual({ requests: ['environment', 'user', 'user'], tracks: ['ended', 'ended', 'ended'] });
});

test('starts each retaken bill with a fresh amount and ignores late results from the previous photo', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixture(page);
  const saved: string[] = [];
  await page.route('**/api/transactions', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    saved.push(route.request().postData() ?? '');
    return route.fulfill({ status: 201, json: { transaction } });
  });
  const { scanCount, finishScan } = await mockReceiptOcr(page);
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 64;
      const context = canvas.getContext('2d')!;
      const stream = canvas.captureStream(12);
      const [track] = stream.getVideoTracks();
      function drawFrame() {
        if (track.readyState === 'ended') return;
        context.fillStyle = '#409a76';
        context.fillRect(0, 0, canvas.width, canvas.height);
        requestAnimationFrame(drawFrame);
      }
      drawFrame();
      return stream;
    };
  });
  await page.goto('/app/transactions');
  await page.getByRole('button', { name: 'Ghi chi', exact: true }).click();
  const form = page.locator('.cm-capture-modal');
  const amount = form.locator('.cm-amount-display');
  const note = form.getByPlaceholder('Thêm chi tiết');
  const shutter = page.getByRole('button', { name: 'Chụp ảnh', exact: true });
  const retake = form.getByRole('button', { name: 'Hủy', exact: true });
  async function shoot(expectedScans: number) {
    await expect(page.locator('.cm-camera-fallback')).toHaveCount(0);
    await shutter.click();
    await expect.poll(scanCount).toBe(expectedScans);
  }

  await shoot(1);
  await finishScan(0, 'CAFE\nTOTAL 45,000 VND');
  await expect(amount).toHaveText('45,000');
  await expect(note).toHaveValue('Ăn uống / Cafe');
  await retake.click();

  await shoot(2);
  await expect(amount).toHaveText('0');
  await expect(note).toHaveValue('');
  await retake.click();

  await shoot(3);
  await finishScan(1, 'NHAN TIEN\nTOTAL 92,000 VND');
  await expect(form.getByRole('button', { name: 'Đang nhận diện số...' })).toBeVisible();
  await expect(amount).toHaveText('0');
  await expect(form.getByRole('button', { name: 'Khoản chi' })).toHaveAttribute('aria-pressed', 'true');
  await finishScan(2, 'WINMART\nTOTAL 118,000 VND');
  await expect(amount).toHaveText('118,000');
  await expect(form.getByLabel('Danh mục giao dịch')).toHaveValue('shopping');

  await note.click();
  await form.getByRole('button', { name: 'Lưu và chụp thêm' }).click();
  await shoot(4);
  await expect(amount).toHaveText('0');
  await finishScan(3, 'TOTAL 31000 VND');
  await expect(amount).toHaveText('31,000');
  expect(saved).toHaveLength(1);
  expect(saved[0]).toContain('name="amount"\r\n\r\n118000\r\n');
  expect(saved[0]).toContain('name="image"; filename="capmoney-');
});

test('clears the old OCR amount when replacing a bill and preserves a manually entered amount', async ({ page }) => {
  await fixture(page);
  const { scanCount, finishScan } = await mockReceiptOcr(page);
  await page.goto('/app/transactions');
  await page.getByRole('button', { name: 'Ghi chi', exact: true }).click();
  await page.locator('.cm-skip-camera').click();
  const form = page.locator('.cm-capture-modal');
  const amount = form.locator('.cm-amount-display');
  const png = await page.evaluate(() => document.createElement('canvas').toDataURL('image/png').split(',')[1]);
  async function selectPhoto(name: string, expectedScans: number) {
    await form.locator('input[type="file"]').setInputFiles({ name, mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await page.getByRole('button', { name: 'Dùng ảnh này' }).click();
    await expect.poll(scanCount).toBe(expectedScans);
  }

  await selectPhoto('first.png', 1);
  await finishScan(0, 'SUBTOTAL 64000 VND\nTOTAL 83000 VND');
  await expect(amount).toHaveText('83,000');
  await form.getByRole('button', { name: 'Tự động nhận diện (2 số)' }).click();
  await form.getByRole('button', { name: '64,000đ' }).click();
  await expect(amount).toHaveText('64,000');
  await selectPhoto('unreadable.png', 2);
  await finishScan(1, '');
  await expect(amount).toHaveText('0');
  await expect(form.getByRole('button', { name: 'Chưa nhận diện được số tiền' })).toBeVisible();

  await form.getByRole('button', { name: '6', exact: true }).click();
  await form.getByRole('button', { name: '1', exact: true }).click();
  await form.getByRole('button', { name: '000', exact: true }).click();
  await selectPhoto('with-manual-amount.png', 3);
  await finishScan(2, 'TOTAL 75000 VND');
  await expect(amount).toHaveText('61,000');
});

test('chooses an album photo, changes the wallet, and saves after session expiry on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await fixture(page);
  await page.goto('/app/transactions');
  await page.locator('.ledger-row').click();
  await page.getByRole('button', { name: 'Sửa chi tiết' }).click();
  await page.getByLabel('Ví của giao dịch').selectOption(state.wallets[1].id);
  const album = page.getByLabel('Chọn ảnh từ album');
  expect(await album.getAttribute('capture')).toBeNull();
  await expect(page.getByLabel('Chụp ảnh mới')).toHaveAttribute('capture', 'environment');
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 300;
    canvas.height = 120;
    const context = canvas.getContext('2d')!;
    ['#cf3525', '#45ac51', '#3064c5'].forEach((color, index) => {
      context.fillStyle = color;
      context.fillRect(index * 100, 0, 100, 120);
    });
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await album.setInputFiles({ name: 'album-receipt.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') });
  const stage = page.locator('.cm-crop-stage');
  const photo = page.getByAltText('Ảnh cần cắt');
  await expect(page.getByRole('button', { name: 'Dùng ảnh này' })).toBeEnabled();
  await expect(stage).toHaveCSS('overflow', 'hidden');
  const frame = (await stage.boundingBox())!;
  const cover = (await photo.boundingBox())!;
  expect(cover.width).toBeGreaterThan(frame.width * 2);
  expect(cover.x + cover.width / 2).toBeCloseTo(frame.x + frame.width / 2, 0);
  expect(cover.y + cover.height / 2).toBeCloseTo(frame.y + frame.height / 2, 0);
  await expect(page.getByRole('button', { name: 'Thu nhỏ' })).toBeDisabled();

  await page.mouse.move(frame.x + 28, frame.y + 28);
  await page.mouse.down();
  await page.mouse.move(frame.x + frame.width - 8, frame.y + frame.height - 8, { steps: 6 });
  await page.mouse.up();
  const dragged = (await photo.boundingBox())!;
  expect(dragged.x).toBeCloseTo(frame.x + 2, 0);
  expect(dragged.y).toBeCloseTo(cover.y, 0);

  await page.getByRole('button', { name: 'Vừa toàn ảnh' }).click();
  const contained = (await photo.boundingBox())!;
  expect(contained.width).toBeCloseTo(frame.width - 4, 0);
  expect(contained.y + contained.height / 2).toBeCloseTo(frame.y + frame.height / 2, 0);
  await expect(page.getByRole('button', { name: 'Phóng to' })).toBeDisabled();

  await page.getByRole('button', { name: 'Dùng ảnh này' }).click();
  const saved = await page.locator('.edit-thumb').evaluate(async (image: HTMLImageElement) => {
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    return [0.16, 0.5, 0.84].map(x => Array.from(context.getImageData(canvas.width * x, canvas.height / 2, 1, 1).data).slice(0, 3));
  });
  expect(saved.map(pixel => pixel.indexOf(Math.max(...pixel)))).toEqual([0, 1, 2]);
  state.expire();
  await page.getByRole('button', { name: 'Lưu thay đổi' }).click();
  await expect(page.locator('.edit-transaction')).toHaveCount(0);
  expect(state.refreshes()).toBe(1);
  expect(state.uploads).toHaveLength(1);
  expect(state.uploads[0]).toContain(state.wallets[1].id);
  expect(state.uploads[0]).toContain('name="image"');
  expect(state.uploads[0]).toContain('image/jpeg');
  await expect(page).toHaveURL(/\/app\/transactions$/);
});

test('generates two AI illustrations on demand and saves the selected file on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await fixture(page);
  await page.goto('/app/transactions');
  const previews = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 36;
    const context = canvas.getContext('2d')!;
    return ['#df9d3d', '#24548b'].map(color => {
      context.fillStyle = color;
      context.fillRect(0, 0, 36, 36);
      return canvas.toDataURL('image/webp').split(',')[1];
    });
  });
  let attempts = 0;
  await page.route('**/api/transaction-illustrations', async route => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().postDataJSON()).toEqual({ term: 'bim bim' });
    if (++attempts === 1) {
      await route.fulfill({ status: 402, json: { error: {
        code: 'IMAGE_GENERATION_BILLING', message: 'Tài khoản OpenAI API đã hết số dư để tạo ảnh.',
      } } });
      return;
    }
    await route.fulfill({ json: { images: [
      { style: 'photo', base64: previews[0] }, { style: 'illustration', base64: previews[1] },
    ] } });
  });
  const savedUrl = `/api/transactions/${transaction.id}/image`;
  await page.route(`**${savedUrl}`, route => route.fulfill({
    contentType: 'image/webp', body: Buffer.from(previews[1], 'base64'),
  }));
  await page.locator('.ledger-row').click();
  await page.getByRole('button', { name: 'Sửa chi tiết' }).click();
  const generate = page.getByRole('button', { name: 'Tạo ảnh', exact: true });
  await expect(generate).toBeDisabled();
  await page.getByLabel('Gợi ý ảnh AI').fill('bim bim');
  expect(attempts).toBe(0);
  await generate.click();
  await expect(page.getByText('Tài khoản OpenAI API đã hết số dư để tạo ảnh.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Mở OpenAI Billing' })).toHaveAttribute(
    'href', 'https://platform.openai.com/settings/organization/billing/overview',
  );
  await generate.click();

  const results = page.getByRole('list', { name: 'Ảnh AI gợi ý' }).getByRole('button');
  await expect(results).toHaveCount(2);
  const sketch = page.getByRole('button', { name: 'Tranh minh họa' });
  await sketch.click();
  await expect(sketch).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Đã chọn ảnh AI')).toBeVisible();
  await expect(page.locator('.edit-thumb')).toHaveAttribute('src', /^blob:/);
  expect(await page.locator('.edit-thumb').evaluate(async (image: HTMLImageElement) => {
    await image.decode();
    return image.naturalWidth;
  })).toBe(36);
  expect(state.uploads).toHaveLength(0);

  await page.getByRole('button', { name: 'Lưu thay đổi' }).click();
  await expect(page.locator('.edit-transaction')).toHaveCount(0);
  expect(state.uploads).toHaveLength(1);
  expect(state.uploads[0]).toContain('filename="minh-hoa-ai-illustration.webp"');
  expect(state.uploads[0]).toContain('name="imageOrigin"\r\n\r\nai');
  await expect(page.locator('.ledger-row img')).toHaveAttribute('src', savedUrl);
  await page.locator('.ledger-row').click();
  await expect(page.getByText('Ảnh minh họa AI', { exact: true })).toBeVisible();
});

test('renames the selected wallet explicitly without saving the transaction', async ({ page }) => {
  const state = await fixture(page);
  await page.goto('/app/transactions');
  await page.locator('.ledger-row').click();
  await page.getByRole('button', { name: 'Sửa chi tiết' }).click();
  await page.getByLabel('Ví của giao dịch').selectOption(state.wallets[1].id);
  await page.getByRole('button', { name: 'Đổi tên ví' }).click();
  await page.getByLabel('Tên ví', { exact: true }).fill('MB Bank');
  await page.getByRole('button', { name: 'Lưu tên ví' }).click();
  await expect(page.getByLabel('Ví của giao dịch').locator('option:checked')).toHaveText('MB Bank');
  expect(state.uploads).toHaveLength(0);
  expect(state.wallets[1].type).toBe('bank');
});
