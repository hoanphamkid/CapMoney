import { Ban, Check, Cloud, CloudFog, CloudRain, Crop, Droplet, Flower2, ImagePlus, Leaf, Moon, MoonStar, Palette, PawPrint, Rainbow, Snowflake, Sparkles, Sun, Trees, Waves, Wind, X } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { HOME_THEMES, MAX_WALLPAPER_BLUR, resolveColorMode, themePalette, themeVariables, WALKING_PETS, WALLPAPER_FILTERS, WEATHER_EFFECTS, wallpaperFilter, type Wallpaper } from '../constants/appearance';
import { useAppTheme } from '../contexts/ThemeContext';
import { encodeWallpaper } from '../services/wallpaperImage';
import { ImageCropModal } from './ImageCropModal';
import { PetFigure } from './WalkingPets';
import { WeatherScene } from './WeatherScene';
import './home-themes.css';

export const SLEEPY_CAT_IMAGE = '/sleepy-cat-theme.png';

const themeIcons = {
  classic: Sparkles, 'sleepy-cat': null, strawberry: Flower2, matcha: Leaf, lavender: Cloud, moonlight: MoonStar,
  ocean: Waves, amber: Sun, slate: Wind, jade: Trees, terracotta: Droplet, orchid: Flower2,
};

const modes = [
  { id: 'light', label: 'Sáng', icon: Sun },
  { id: 'dark', label: 'Tối', icon: Moon },
  { id: 'theme', label: 'Theo chủ đề', icon: Palette },
] as const;

const petPresets = [
  { id: 'both', label: 'Mèo và cún', icon: PawPrint },
  { id: 'all', label: 'Cả đàn', icon: PawPrint },
  { id: 'off', label: 'Tắt', icon: Ban },
] as const;

const weatherIcons = {
  clouds: Cloud, snow: Snowflake, sun: Sun, rain: CloudRain, fog: CloudFog,
  stars: MoonStar, leaves: Leaf, rainbow: Rainbow, off: Ban,
};

function AppearanceEffects() {
  const { walkingPets, setWalkingPets, weather, setWeather } = useAppTheme();
  return (
    <div className="cm-appearance-motion">
      <div className="cm-appearance-effect-group" role="group" aria-labelledby="cm-appearance-pets-label">
        <span id="cm-appearance-pets-label">Thú cưng đi dạo</span>
        <div className="cm-appearance-pet-options">
          {WALKING_PETS.map(({ id, label }) => (
            <button key={id} type="button" aria-pressed={walkingPets === id} onClick={() => setWalkingPets(id)}>
              <span className="cm-pet-preview" data-pet={id} aria-hidden="true"><PetFigure /></span>
              {label}
            </button>
          ))}
        </div>
        <div className="cm-appearance-pet-presets">
          {petPresets.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" aria-pressed={walkingPets === id} onClick={() => setWalkingPets(id)}>
              <Icon size={15} aria-hidden="true" /> {label}
            </button>
          ))}
        </div>
      </div>
      <div className="cm-appearance-effect-group" role="group" aria-labelledby="cm-appearance-weather-label">
        <span id="cm-appearance-weather-label">Thời tiết và hiệu ứng</span>
        <div className="cm-appearance-weather-options">
          {WEATHER_EFFECTS.map(({ id, label }) => {
            const Icon = weatherIcons[id];
            return <button key={id} type="button" aria-pressed={weather === id} onClick={() => setWeather(id)}>
              <Icon size={16} aria-hidden="true" /> {label}
            </button>;
          })}
        </div>
        {weather !== 'off' && <WeatherScene effect={weather} preview />}
      </div>
      <p className="cm-appearance-motion-note">Thiết bị đang bật chế độ giảm chuyển động.</p>
    </div>
  );
}

export function AppearanceModeControls() {
  const { mode, setMode } = useAppTheme();
  return <div className="cm-appearance-mode" role="group" aria-label="Chế độ hiển thị">
    {modes.map(({ id, label, icon: Icon }) => (
      <button key={id} type="button" aria-pressed={mode === id} onClick={() => setMode(id)}>
        <Icon size={17} aria-hidden="true" /> {label}
      </button>
    ))}
  </div>;
}

export function HomeThemePicker({ onClose }: { onClose: () => void }) {
  const { theme, mode, wallpaper, setTheme, setWallpaper } = useAppTheme();
  const [tab, setTab] = useState<'palette' | 'wallpaper' | 'motion'>('palette');
  const [draft, setDraft] = useState<Wallpaper | null>(wallpaper);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [aspectRatio, setAspectRatio] = useState(() => window.innerWidth / window.innerHeight);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const originalPhoto = useRef<File | null>(null);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  function close() {
    dialog.current?.close();
    onClose();
  }

  function choosePhoto(file: File) {
    setError('');
    setNotice('');
    if (file.size > 25 * 1024 * 1024) {
      setError('Vui lòng chọn ảnh nhỏ hơn hoặc bằng 25 MB.');
      return;
    }
    setAspectRatio(window.innerWidth / window.innerHeight);
    setCropFile(file);
  }

  async function reopenCrop(src: string) {
    if (originalPhoto.current) {
      choosePhoto(originalPhoto.current);
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(src);
      const blob = await response.blob();
      choosePhoto(new File([blob], 'wallpaper.jpg', { type: blob.type }));
    } catch {
      setNotice('');
      setError('Không đọc được ảnh nền để cắt lại.');
    } finally {
      setBusy(false);
    }
  }

  async function useCroppedPhoto(file: File) {
    setCropFile(null);
    setBusy(true);
    try {
      const src = await encodeWallpaper(file);
      originalPhoto.current = cropFile;
      setDraft(current => ({ src, filter: current?.filter ?? 'original', blur: current?.blur ?? 0 }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Không đọc được ảnh từ album.');
    } finally {
      setBusy(false);
    }
  }

  function applyWallpaper(next: Wallpaper | null) {
    setError('');
    setNotice('');
    try {
      setWallpaper(next);
      if (!next) originalPhoto.current = null;
      setDraft(next);
      setNotice(next ? 'Đã áp dụng ảnh nền.' : 'Đã gỡ ảnh nền.');
    } catch {
      setError('Không lưu được ảnh nền trên thiết bị này.');
    }
  }

  return (
    <dialog className="cm-home-theme-dialog" ref={dialog} id="cm-home-theme-dialog" aria-labelledby="cm-home-theme-title"
      onCancel={event => { event.preventDefault(); close(); }}
      onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <div className="cm-home-theme-dialog-body">
        <header className="cm-home-theme-dialog-head">
          <h2 id="cm-home-theme-title">Giao diện toàn ứng dụng</h2>
          <button type="button" aria-label="Đóng bộ chọn giao diện" onClick={close}><X size={20} /></button>
        </header>
        <AppearanceModeControls />

        <div className="cm-appearance-tabs" role="group" aria-label="Tùy chỉnh giao diện">
          <button type="button" aria-pressed={tab === 'palette'} onClick={() => setTab('palette')}><Palette size={16} aria-hidden="true" /> Chủ đề màu</button>
          <button type="button" aria-pressed={tab === 'wallpaper'} onClick={() => setTab('wallpaper')}><ImagePlus size={16} aria-hidden="true" /> Ảnh nền</button>
          <button type="button" aria-pressed={tab === 'motion'} onClick={() => setTab('motion')}><Sparkles size={16} aria-hidden="true" /> Hiệu ứng</button>
        </div>

        {tab === 'palette' ? (
          <div className="cm-home-theme-options" role="group" aria-label="Các mẫu giao diện">
            {HOME_THEMES.map(({ id, label }) => {
              const Icon = themeIcons[id];
              const palette = themePalette(id, resolveColorMode(mode, id));
              return (
                <button type="button" key={id} className="cm-home-theme-option" aria-pressed={theme === id} onClick={() => setTheme(id)}>
                  <span className="cm-home-theme-sample" data-theme-sample={id} style={themeVariables(palette) as CSSProperties} aria-hidden="true">
                    <span className="cm-home-theme-sample-calendar"><i /><i /><i /><i /><i /><i /></span>
                    {Icon ? <Icon size={29} /> : <img className="cm-home-theme-sample-cat" src={SLEEPY_CAT_IMAGE} alt="" />}
                  </span>
                  <span className="cm-home-theme-option-copy"><strong>{label}</strong></span>
                  {theme === id && <span className="cm-home-theme-check" aria-hidden="true"><Check size={14} /></span>}
                </button>
              );
            })}
          </div>
        ) : tab === 'wallpaper' ? (
          <section className="cm-wallpaper-picker" aria-label="Ảnh nền từ album">
            {draft && <div className="cm-wallpaper-preview"
              style={{ '--wallpaper-aspect': aspectRatio, '--wallpaper-bleed': `${draft.blur * .5}px` } as CSSProperties}>
              <img src={draft.src} alt="Xem trước ảnh nền" style={{ filter: wallpaperFilter(draft, .25) }} />
              <div className="cm-wallpaper-preview-card" aria-hidden="true"><span /><span /><span /></div>
            </div>}
            <input ref={fileInput} type="file" accept="image/*" hidden aria-label="Tệp ảnh nền"
              onChange={event => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (file) choosePhoto(file);
              }} />
            <div className="cm-wallpaper-actions">
              <button className="cm-wallpaper-button" type="button" disabled={busy} onClick={() => fileInput.current?.click()}>
                <ImagePlus size={17} aria-hidden="true" /> {busy ? 'Đang xử lý ảnh…' : 'Chọn ảnh từ album'}
              </button>
              {draft && <button className="cm-wallpaper-button" type="button" disabled={busy} onClick={() => void reopenCrop(draft.src)}>
                <Crop size={17} aria-hidden="true" /> Cắt lại
              </button>}
            </div>
            {draft && <div className="cm-wallpaper-filters" role="group" aria-label="Bộ lọc ảnh nền">
              {WALLPAPER_FILTERS.map(filter => <button type="button" key={filter.id} aria-pressed={draft.filter === filter.id}
                onClick={() => { setDraft({ ...draft, filter: filter.id }); setNotice(''); }}>{filter.label}</button>)}
            </div>}
            {draft && <label className="cm-wallpaper-blur">
              <span>Làm mờ ảnh nền</span><span aria-hidden="true">{draft.blur ? `${draft.blur} px` : 'Tắt'}</span>
              <input type="range" min={0} max={MAX_WALLPAPER_BLUR} value={draft.blur}
                aria-valuetext={draft.blur ? `${draft.blur} pixel` : 'Tắt'}
                onChange={event => { setDraft({ ...draft, blur: Number(event.currentTarget.value) }); setNotice(''); }} />
            </label>}
            <div className="cm-wallpaper-actions">
              {draft && <button type="button" className="cm-wallpaper-button is-primary"
                disabled={busy || (draft.src === wallpaper?.src && draft.filter === wallpaper.filter && draft.blur === wallpaper.blur)}
                onClick={() => applyWallpaper(draft)}>Áp dụng ảnh nền</button>}
              {wallpaper && <button className="cm-wallpaper-button" type="button" disabled={busy} onClick={() => applyWallpaper(null)}>Gỡ ảnh nền</button>}
            </div>
            {error && <p role="alert">{error}</p>}
            {notice && <p role="status">{notice}</p>}
            <p>Ảnh nền được lưu trên thiết bị này.</p>
          </section>
        ) : <AppearanceEffects />}
        <footer className="cm-home-theme-footer"><button className="cm-home-theme-done" type="button" onClick={close}>Xong</button></footer>
      </div>
      {cropFile && <ImageCropModal file={cropFile} wallpaperAspectRatio={aspectRatio}
        onCancel={() => setCropFile(null)} onConfirm={file => void useCroppedPhoto(file)} />}
    </dialog>
  );
}
