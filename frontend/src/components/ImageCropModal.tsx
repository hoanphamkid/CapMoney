import { Check, Maximize2, Minimize2, RotateCcw, RotateCw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';

type ImageCropModalProps = {
  file: File;
  onCancel: () => void;
  onConfirm: (croppedFile: File) => void;
  wallpaperAspectRatio?: number;
};

export function ImageCropModal({ file, onCancel, onConfirm, wallpaperAspectRatio }: ImageCropModalProps) {
  const isWallpaper = wallpaperAspectRatio !== undefined;
  const [imgEl, setImgEl] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [rotation, setRotation] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [fitMode, setFitMode] = useState<'cover' | 'contain'>('cover');
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const dragStartRef = useRef<{ id: number; x: number; y: number; startX: number; startY: number } | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const minZoom = fitMode === 'cover' ? 1 : 0.4;
  const maxZoom = fitMode === 'cover' ? 3 : 1;

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const observer = new ResizeObserver(([entry]) => {
      setStageSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setImgEl(null);
    setError('');
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      setImgEl(img);
      setOffset({ x: 0, y: 0 });
      setZoom(1);
    };
    img.onerror = () => setError('Không đọc được ảnh. Hãy thử ảnh JPG, PNG hoặc WebP.');
    img.src = url;
    return () => {
      img.onload = null;
      img.onerror = null;
      URL.revokeObjectURL(url);
    };
  }, [file]);

  const { width, height } = stageSize;
  const isRotated = rotation % 180 !== 0;
  const naturalWidth = isRotated ? imgEl?.naturalHeight : imgEl?.naturalWidth;
  const naturalHeight = isRotated ? imgEl?.naturalWidth : imgEl?.naturalHeight;
  const fit = fitMode === 'cover' ? Math.max : Math.min;
  const scale = naturalWidth && naturalHeight ? fit(width / naturalWidth, height / naturalHeight) * zoom : 0;
  const drawWidth = (imgEl?.naturalWidth ?? 0) * scale;
  const drawHeight = (imgEl?.naturalHeight ?? 0) * scale;
  const maxX = Math.max(0, ((isRotated ? drawHeight : drawWidth) - width) / 2);
  const maxY = Math.max(0, ((isRotated ? drawWidth : drawHeight) - height) / 2);

  function constrainOffset(x: number, y: number) {
    return { x: Math.max(-maxX, Math.min(maxX, x)), y: Math.max(-maxY, Math.min(maxY, y)) };
  }

  const position = constrainOffset(offset.x, offset.y);
  const confirmDisabled = saving || !imgEl || !width || !height;

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!imgEl || (!maxX && !maxY) || dragStartRef.current || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStartRef.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      startX: position.x,
      startY: position.y,
    };
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current;
    if (start?.id !== event.pointerId) return;
    setOffset(constrainOffset(start.startX + event.clientX - start.x, start.startY + event.clientY - start.y));
  };

  const rotateRight = () => {
    setRotation(r => (r + 90) % 360);
    setOffset({ x: 0, y: 0 });
  };

  const toggleFitMode = () => {
    setFitMode(mode => (mode === 'cover' ? 'contain' : 'cover'));
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  };

  const resetTransform = () => {
    setRotation(0);
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    setFitMode('cover');
  };

  function cancelCrop() {
    dialogRef.current?.close();
    onCancel();
  }

  const applyCrop = () => {
    if (confirmDisabled || !imgEl) return;
    const saveError = 'Không thể cắt ảnh này. Hãy thử một ảnh khác.';
    const outputScale = isWallpaper ? 1280 / Math.max(width, height) : 900 / width;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * outputScale));
    canvas.height = isWallpaper ? Math.max(1, Math.round(height * outputScale)) : 900;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setError(saveError);
      return;
    }

    ctx.fillStyle = isWallpaper ? '#e9eaf0' : '#14161d';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(canvas.width / width, canvas.height / height);
    ctx.translate(width / 2 + position.x, height / 2 + position.y);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(imgEl, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);

    setError('');
    setSaving(true);
    canvas.toBlob(
      blob => {
        setSaving(false);
        if (blob) {
          dialogRef.current?.close();
          onConfirm(new File([blob], `capmoney-crop-${Date.now()}.jpg`, { type: 'image/jpeg' }));
        } else {
          setError(saveError);
        }
      },
      'image/jpeg',
      0.92,
    );
  };

  const content = (
    <>
      <header className="cm-crop-header">
        <button type="button" className="cm-crop-icon-btn" onClick={cancelCrop} disabled={saving} aria-label="Hủy cắt ảnh">
          <X size={20} />
        </button>
        <div>
          <strong>Căn chỉnh & Cắt ảnh</strong>
          <small>Kéo ảnh hoặc phóng to/thu nhỏ cho vừa khung</small>
        </div>
        <button type="button" className="cm-crop-confirm-top" onClick={applyCrop} disabled={confirmDisabled} aria-label="Xác nhận">
          <Check size={20} />
        </button>
      </header>

      <div
        ref={stageRef}
        className="cm-crop-stage"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onLostPointerCapture={event => {
          if (dragStartRef.current?.id === event.pointerId) dragStartRef.current = null;
        }}
      >
        {imgEl && (
          <img
            src={imgEl.src}
            alt="Ảnh cần cắt"
            draggable={false}
            className="cm-crop-image"
            style={{
              width: `${drawWidth}px`,
              height: `${drawHeight}px`,
              transform: `translate(-50%, -50%) translate(${position.x}px, ${position.y}px) rotate(${rotation}deg)`,
            }}
          />
        )}
        <div className="cm-crop-grid-lines" />
      </div>

      <div className="cm-crop-zoom-row">
        <button
          type="button"
          className="cm-crop-mini-btn"
          onClick={() => setZoom(z => Math.max(minZoom, Number((z - 0.15).toFixed(2))))}
          disabled={zoom <= minZoom}
          aria-label="Thu nhỏ"
        >
          <ZoomOut size={16} />
        </button>
        <input
          type="range"
          min={minZoom}
          max={maxZoom}
          step="0.05"
          value={zoom}
          onChange={e => setZoom(Number(e.target.value))}
          className="cm-crop-slider"
          aria-label="Mức thu phóng"
        />
        <button
          type="button"
          className="cm-crop-mini-btn"
          onClick={() => setZoom(z => Math.min(maxZoom, Number((z + 0.15).toFixed(2))))}
          disabled={zoom >= maxZoom}
          aria-label="Phóng to"
        >
          <ZoomIn size={16} />
        </button>
      </div>

      <div className="cm-crop-tools">
        <button type="button" className="cm-crop-tool-btn" onClick={rotateRight}>
          <RotateCw size={16} />
          <span>Xoay 90°</span>
        </button>
        {!isWallpaper && <button type="button" className="cm-crop-tool-btn" onClick={toggleFitMode}>
          {fitMode === 'cover' ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          <span>{fitMode === 'cover' ? 'Vừa toàn ảnh' : 'Lấp đầy khung'}</span>
        </button>}
        <button type="button" className="cm-crop-tool-btn" onClick={resetTransform}>
          <RotateCcw size={16} />
          <span>Đặt lại</span>
        </button>
      </div>

      {error && <p className="cm-crop-error" role="alert">{error}</p>}
      <button type="button" className="cm-crop-submit-btn" onClick={applyCrop} disabled={confirmDisabled}>
        <Check size={18} /> Dùng ảnh này
      </button>
    </>
  );

  if (isWallpaper) return (
    <dialog ref={dialogRef} className="cm-crop-modal cm-wallpaper-crop-dialog" aria-label="Cắt ảnh nền"
      style={{ '--wallpaper-aspect': wallpaperAspectRatio } as CSSProperties}
      onCancel={event => {
        event.preventDefault();
        event.stopPropagation();
        if (!saving) cancelCrop();
      }}>
      {content}
    </dialog>
  );

  return (
    <div className="cm-crop-overlay" onClick={saving ? undefined : cancelCrop}>
      <div className="cm-crop-modal" onClick={event => event.stopPropagation()}>{content}</div>
    </div>
  );
}
