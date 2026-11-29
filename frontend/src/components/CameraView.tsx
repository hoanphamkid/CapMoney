import { Camera, Flashlight, ImagePlus, RefreshCcw, SquarePen, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ImageCropModal } from './ImageCropModal';

type CameraViewProps = {
  onCaptured: (file: File) => void;
  onSelected: (file: File) => void;
  onManual: () => void;
  onClose: () => void;
};

const cameraMessages = {
  loading: { title: 'Đang mở camera…', description: 'Cho phép truy cập camera nếu trình duyệt hỏi.' },
  denied: { title: 'Chưa cấp quyền Camera', description: 'Hãy cho phép quyền truy cập Camera hoặc chọn ảnh từ thư viện.' },
  unsupported: { title: 'Camera chưa khả dụng', description: 'Bạn có thể chọn ảnh từ thư viện để tiếp tục.' },
  unavailable: { title: 'Không mở được camera', description: 'Hãy thử mở lại camera hoặc chọn ảnh từ thư viện.' },
  'preview-error': { title: 'Chưa phát được hình camera', description: 'Bấm Bật xem trước để hiển thị hình camera.' },
} as const;

type CameraStatus = keyof typeof cameraMessages | 'ready';

export function CameraView({ onCaptured, onSelected, onManual, onClose }: CameraViewProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [flash, setFlash] = useState(false);
  const [status, setStatus] = useState<CameraStatus>('loading');
  const [attempt, setAttempt] = useState(0);
  const [pendingCropFile, setPendingCropFile] = useState<File | null>(null);
  const isCropping = pendingCropFile !== null;

  const playPreview = useCallback(async (video: HTMLVideoElement, stream: MediaStream) => {
    let nextStatus: CameraStatus = 'ready';
    try {
      await video.play();
    } catch {
      nextStatus = 'preview-error';
    }
    if (streamRef.current === stream && video.srcObject === stream) setStatus(nextStatus);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (isCropping || !video) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('unsupported');
      return;
    }

    let active = true;
    let openedStream: MediaStream | null = null;
    setStatus('loading');
    setFlash(false);

    async function startCamera(preview: HTMLVideoElement) {
      // Let the previous effect clean up before requesting the camera.
      await Promise.resolve();
      if (!active) return;

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facingMode }, width: { ideal: 1080 }, height: { ideal: 1080 } },
          audio: false,
        });
      } catch (caught) {
        if (active) {
          const denied = (caught instanceof DOMException || caught instanceof Error) && caught.name === 'NotAllowedError';
          setStatus(denied ? 'denied' : 'unavailable');
        }
        return;
      }
      if (!active) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }

      openedStream = stream;
      streamRef.current = stream;
      preview.muted = true;
      preview.srcObject = stream;
      await playPreview(preview, stream);
    }

    void startCamera(video);
    return () => {
      active = false;
      if (!openedStream) return;
      if (streamRef.current === openedStream) streamRef.current = null;
      if (video.srcObject === openedStream) video.srcObject = null;
      openedStream.getTracks().forEach(track => track.stop());
    };
  }, [facingMode, isCropping, attempt, playPreview]);

  function retryCamera() {
    const video = videoRef.current;
    const stream = streamRef.current;
    if (status === 'preview-error' && video && stream) {
      void playPreview(video, stream);
    } else {
      setAttempt(current => current + 1);
    }
  }

  const capture = () => {
    const video = videoRef.current;
    if (status === 'ready' && video && video.readyState >= 2) {
      const canvas = document.createElement('canvas');
      const size = Math.min(video.videoWidth || 720, video.videoHeight || 720);
      const sx = ((video.videoWidth || size) - size) / 2;
      const sy = ((video.videoHeight || size) - size) / 2;
      canvas.width = size;
      canvas.height = size;
      canvas.getContext('2d')?.drawImage(video, sx, sy, size, size, 0, 0, size, size);
      canvas.toBlob(
        blob => {
          if (blob) {
            onCaptured(new File([blob], `capmoney-${Date.now()}.jpg`, { type: 'image/jpeg' }));
          } else {
            onManual();
          }
        },
        'image/jpeg',
        0.9,
      );
      return;
    }
    const fallbackCanvas = document.createElement('canvas');
    fallbackCanvas.width = 720;
    fallbackCanvas.height = 720;
    const ctx = fallbackCanvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createLinearGradient(0, 0, 720, 720);
      grad.addColorStop(0, '#1e2028');
      grad.addColorStop(1, '#101217');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 720, 720);
    }
    fallbackCanvas.toBlob(
      blob => {
        if (blob) {
          onCaptured(new File([blob], `capmoney-${Date.now()}.jpg`, { type: 'image/jpeg' }));
        } else {
          onManual();
        }
      },
      'image/jpeg',
      0.85,
    );
  };

  const toggleFlash = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const capabilities = track.getCapabilities?.() as (MediaTrackCapabilities & { torch?: boolean }) | undefined;
    if (!capabilities?.torch) return;
    try {
      await track.applyConstraints({ advanced: [{ torch: !flash } as MediaTrackConstraintSet] });
      setFlash(value => !value);
    } catch {
      // Ignore unsupported torch constraint
    }
  };

  if (pendingCropFile) {
    return (
      <ImageCropModal
        file={pendingCropFile}
        onCancel={() => setPendingCropFile(null)}
        onConfirm={cropped => {
          setPendingCropFile(null);
          onSelected(cropped);
        }}
      />
    );
  }

  const message = status === 'ready' ? null : cameraMessages[status];

  return (
    <div className="cm-camera-modal" onClick={onClose}>
      <div className="cm-camera-sheet" onClick={event => event.stopPropagation()}>
        <div className="cm-camera-card">
          <div className="cm-camera-topbar">
            <button type="button" className="cm-pill-btn" onClick={onClose}>
              Hủy
            </button>
            <div className="cm-capture-top-right">
              <button
                type="button"
                className={`cm-flash-btn ${flash ? 'active' : ''}`}
                onClick={() => void toggleFlash()}
                aria-label="Đèn flash"
              >
                <Flashlight size={15} />
              </button>
              <span className="cm-quota-badge">
                <SquarePen size={13} /> 3/3
              </span>
            </div>
          </div>

          <video ref={videoRef} autoPlay playsInline muted className="cm-camera-video" aria-hidden="true" />
          {message && (
            <div className="cm-camera-fallback">
              <Camera size={38} />
              <strong role="status">{message.title}</strong>
              <p>{message.description}</p>
              <div className="cm-camera-fallback-actions">
                {status !== 'loading' && status !== 'unsupported' && (
                  <button type="button" className="cm-library-pill" onClick={retryCamera}>
                    <RefreshCcw size={16} /> {status === 'preview-error' ? 'Bật xem trước' : 'Thử lại camera'}
                  </button>
                )}
                <button type="button" className="cm-library-pill" onClick={() => inputRef.current?.click()}>
                  <ImagePlus size={16} /> Chọn ảnh từ thư viện
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="cm-camera-actions">
          <button
            type="button"
            className="cm-cam-side-btn"
            onClick={() => inputRef.current?.click()}
            aria-label="Chọn ảnh từ thư viện"
          >
            <ImagePlus size={22} />
            <span>Thư viện</span>
          </button>

          <button
            type="button"
            className="cm-shutter-btn"
            onClick={capture}
            disabled={status === 'loading' || status === 'preview-error'}
            aria-label="Chụp ảnh"
          >
            <span className="cm-shutter-inner" />
          </button>

          <button
            type="button"
            className="cm-cam-side-btn"
            onClick={() => setFacingMode(v => (v === 'environment' ? 'user' : 'environment'))}
            aria-label="Đổi camera"
          >
            <RefreshCcw size={22} />
            <span>Đổi cam</span>
          </button>
        </div>

        <button type="button" className="cm-skip-camera" onClick={onManual}>
          Nhập giá tiền không cần chụp ảnh <X size={13} style={{ display: 'none' }} />
        </button>

        <input
          ref={inputRef}
          className="visually-hidden"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={event => {
            const file = event.target.files?.[0];
            if (file) setPendingCropFile(file);
            event.target.value = '';
          }}
        />
      </div>
    </div>
  );
}
