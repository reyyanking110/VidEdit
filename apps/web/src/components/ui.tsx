'use client';
import { Aperture, ArrowUpRight, X } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';

export function Brand({ small = false }: { small?: boolean }) {
  return (
    <span className={`brand ${small ? 'small' : ''}`}>
      <Aperture aria-hidden="true" size={27} strokeWidth={1.4} />
      <span>
        video<span className="brand-light">studio</span>
        <span className="brand-dot" aria-hidden="true">
          ·
        </span>
      </span>
    </span>
  );
}
export function Spinner() {
  return <span className="spinner" aria-hidden="true" />;
}
export function Modal({
  title,
  children,
  close,
  wide = false,
  error,
}: {
  title: string;
  children: React.ReactNode;
  close: () => void;
  wide?: boolean;
  error?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    const cancel = (event: Event) => {
      event.preventDefault();
      closeRef.current();
    };
    dialog?.addEventListener('cancel', cancel);
    return () => {
      dialog?.removeEventListener('cancel', cancel);
      dialog?.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      className={`dialog ${wide ? 'wide' : ''}`}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div className="dialog-head">
        <h2 id={id}>{title}</h2>
        <button className="icon-button" aria-label="Close dialog" onClick={close}>
          <X size={20} />
        </button>
      </div>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {children}
    </dialog>
  );
}
export function ExternalNote({ children }: { children: React.ReactNode }) {
  return (
    <span className="external-note">
      {children}
      <ArrowUpRight size={13} aria-hidden="true" />
    </span>
  );
}
