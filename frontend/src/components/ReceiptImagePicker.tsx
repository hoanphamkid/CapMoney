import { Check, LoaderCircle, Sparkles } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ApiError, api, type ReceiptIllustration } from '../services/api';
import './receipt-image-picker.css';

const styleLabels = { photo: 'Phong cách ảnh chụp', illustration: 'Tranh minh họa' };

type Candidate = {
  style: ReceiptIllustration['style'];
  file: File;
  url: string;
};

type Props = {
  selectedImage?: File;
  disabled: boolean;
  onSelect: (file: File) => void;
};

export function ReceiptImagePicker({ selectedImage, disabled, onSelect }: Props) {
  const inputId = useId();
  const activeRequest = useRef<AbortController | null>(null);
  const [input, setInput] = useState('');
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [generationTerm, setGenerationTerm] = useState('');
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<{ message: string; billing?: boolean } | null>(null);
  const term = input.trim().replace(/\s+/g, ' ');

  useEffect(() => () => activeRequest.current?.abort(), []);
  useEffect(() => () => {
    candidates.forEach(candidate => URL.revokeObjectURL(candidate.url));
  }, [candidates]);

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (term.length < 2 || disabled || activeRequest.current) return;

    const controller = new AbortController();
    activeRequest.current = controller;
    setGenerating(true);
    setError(null);
    setCandidates([]);
    try {
      const { images } = await api.generateReceiptIllustrations(term, controller.signal);
      if (controller.signal.aborted) return;
      const files = images.map(({ style, base64 }) => ({
        style,
        file: new File([Uint8Array.from(atob(base64), character => character.charCodeAt(0))],
          `minh-hoa-ai-${style}.webp`, { type: 'image/webp' }),
      }));
      if (!files.length) {
        setError({ message: 'AI chưa trả về ảnh. Bạn có thể thử lại.' });
        return;
      }
      setGenerationTerm(term);
      setCandidates(files.map(candidate => ({ ...candidate, url: URL.createObjectURL(candidate.file) })));
    } catch (caught) {
      if (!controller.signal.aborted) {
        setError(caught instanceof ApiError
          ? { message: caught.message, billing: caught.code === 'IMAGE_GENERATION_BILLING' }
          : { message: 'Không tạo được ảnh AI. Vui lòng thử lại.' });
      }
    } finally {
      if (!controller.signal.aborted) {
        activeRequest.current = null;
        setGenerating(false);
      }
    }
  }

  return (
    <div className="receipt-image-picker">
      <form className="receipt-image-form" onSubmit={generate}>
        <label className="receipt-image-label" htmlFor={inputId}>
          <Sparkles size={16} aria-hidden="true" /> Gợi ý ảnh AI
        </label>
        <div className="receipt-image-input">
          <input
            id={inputId}
            value={input}
            placeholder="Ví dụ: bim bim, nồi cơm điện"
            autoComplete="off"
            maxLength={100}
            disabled={disabled || generating}
            onChange={event => {
              setInput(event.target.value);
              setError(null);
            }}
          />
          <button type="submit" disabled={disabled || generating || term.length < 2}>
            Tạo ảnh
          </button>
        </div>
      </form>
      {generating && (
        <p className="receipt-image-status" role="status">
          <LoaderCircle size={14} className="spin" aria-hidden="true" /> Đang tạo ảnh…
        </p>
      )}
      {error && (
        <p className="receipt-image-status" role="alert">
          {error.message}
          {error.billing && (
            <a className="receipt-image-source" href="https://platform.openai.com/settings/organization/billing/overview"
              target="_blank" rel="noreferrer">Mở OpenAI Billing</a>
          )}
        </p>
      )}
      {term === generationTerm && candidates.length > 0 && (
        <ul className="receipt-image-grid" aria-label="Ảnh AI gợi ý">
          {candidates.map(candidate => (
            <li key={candidate.style}>
              <button
                type="button"
                className="receipt-image-tile"
                aria-pressed={candidate.file === selectedImage}
                disabled={disabled}
                onClick={() => onSelect(candidate.file)}
              >
                <img src={candidate.url} alt="" decoding="async" />
                {candidate.file === selectedImage && <Check size={18} aria-hidden="true" />}
                <span>{styleLabels[candidate.style]}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {selectedImage && <p className="receipt-image-selection" role="status"><Check size={14} aria-hidden="true" /> Đã chọn ảnh AI</p>}
    </div>
  );
}
