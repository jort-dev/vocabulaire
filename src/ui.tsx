import { useEffect, useRef, useState, type FormEvent, type PointerEvent, type ReactNode } from 'react';
import banner from './assets/banner.png';

const ICONS = {
  book: 'M12 6c-1.500-1.200-3.500-2-6-2H3v14h3.500c2.300 0 4.200.8 5.500 2 1.300-1.200 3.200-2 5.500-2H21V4h-3c-2.500 0-4.500.8-6 2Zm0 0v14',
  pencil: 'M4 20l1-4L16 5l3 3L8 19l-4 1ZM14 7l3 3',
  speaker: 'M4 9.500v5h3.500L12 18.500v-13L7.500 9.500H4ZM15.500 9a4 4 0 0 1 0 6M18 6.500a7.500 7.500 0 0 1 0 11',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5.500M14 11v5.500',
  close: 'M6 6l12 12M18 6L6 18',
  grip: 'M5 9h14M5 15h14',
  check: 'M5 12.500l4.500 4.500L19 7',
};

export function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg viewBox="0 0 24 24" className="icon" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

export const Banner = () => (
  <a className="banner" href="https://jort.dev">
    <img src={banner} width="300" height="61" alt="jort.dev" />
  </a>
);

interface ModalProps {
  title: string;
  onClose: () => void;
  dirty?: boolean; // then only the buttons close it, so nothing is lost by accident
  onSubmit?: () => unknown; // closes afterwards, or shows the error
  submit?: string;
  ready?: boolean;
  danger?: boolean;
  left?: ReactNode; // more buttons, on the left
  children: ReactNode;
}

export function Modal({ title, onClose, dirty = false, onSubmit, submit = 'Save', ready = true, danger, left, children }: ModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pressed = useRef(false);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (busy || !onSubmit) return;
    setBusy(true);
    setError('');
    try {
      await onSubmit();
      onClose();
    } catch (problem) {
      setError((problem as Error).message);
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-label={title}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return; // a file picker inside
        e.preventDefault();
        if (!dirty && !busy) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && (dirty || busy)) e.preventDefault(); // Chrome closes it at the second Escape
      }}
      onPointerDown={(e) => (pressed.current = e.target === e.currentTarget)}
      onClick={(e) => {
        if (e.target === e.currentTarget && pressed.current && !dirty && !busy) onClose();
      }}
    >
      <form onSubmit={send}>
        <header>
          <h2>{title}</h2>
          <button type="button" className="round" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>
        <div className="content">
          {error && <Problem>{error}</Problem>}
          {children}
        </div>
        {onSubmit && (
          <footer>
            {left}
            <span className="space" />
            <button type="button" className="link" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button className={danger ? 'button red' : 'button'} disabled={busy || !ready}>
              {busy ? 'One moment...' : submit}
            </button>
          </footer>
        )}
      </form>
    </dialog>
  );
}

export const Problem = ({ children }: { children: ReactNode }) => (
  <p className="problem" role="alert">
    {children}
  </p>
);

export function Password({ label, value, onChange, current }: { label: string; value: string; onChange: (value: string) => void; current?: boolean }) {
  const [visible, setVisible] = useState(true);
  return (
    <label>
      {label}
      <span className="password">
        <input
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={current ? 'current-password' : 'new-password'}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
        />
        <button type="button" className="link" onClick={() => setVisible(!visible)}>
          {visible ? 'Hide' : 'Show'}
        </button>
      </span>
    </label>
  );
}

export function Avatar({ user }: { user: { username: string; avatarUrl: string | null } }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (user.avatarUrl && user.avatarUrl !== broken) {
    return <img className="avatar" src={user.avatarUrl} alt="" onError={() => setBroken(user.avatarUrl)} />;
  }
  return <span className="avatar">{user.username.slice(0, 1).toUpperCase()}</span>;
}

export type MenuItem = { label: string; hint?: string; onClick: () => void } | null; // null: a line

export function Menu({ items }: { items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !menu.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  return (
    <div className="menu" ref={menu}>
      <button type="button" className="button square" aria-label="Menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="book" />
      </button>
      {open && (
        <div className="items">
          {items.map((item, index) =>
            item ? (
              <button key={index} type="button" onClick={() => (setOpen(false), item.onClick())}>
                {item.label}
                {item.hint && <span className="quiet">{item.hint}</span>}
              </button>
            ) : (
              <hr key={index} />
            ),
          )}
        </div>
      )}
    </div>
  );
}

export interface Message {
  text: string;
  undo?: () => void;
}

export function useToast() {
  const [message, setMessage] = useState<Message | null>(null);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), message.undo ? 6000 : 3500);
    return () => clearTimeout(timer);
  }, [message]);
  const toast = message && (
    <div className="toast" role="status">
      {message.text}
      {message.undo && (
        <button type="button" onClick={() => (setMessage(null), message.undo!())}>
          Undo
        </button>
      )}
    </div>
  );
  return { toast, show: (text: string, undo?: () => void) => setMessage({ text, undo }) };
}

// Sorting with a handle, for mouse, touch and the arrow keys. The rows need `data-row={index}`.
export function useSorting(onMove: (from: number, to: number) => void) {
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const start = (from: number) => (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const list = e.currentTarget.closest('[data-rows]')!;
    const scroller = e.currentTarget.closest('.content') ?? document.scrollingElement!;
    let to = from;
    let y = e.clientY;
    const update = () => {
      const rows = [...list.querySelectorAll('[data-row]')];
      const over = rows.findIndex((row) => y < row.getBoundingClientRect().bottom);
      to = over < 0 ? rows.length - 1 : over;
      setDrag({ from, to });
    };
    // Scrolls when it's near the top or bottom
    const timer = setInterval(() => {
      const box = scroller === document.scrollingElement ? { top: 130, bottom: innerHeight } : scroller.getBoundingClientRect();
      const speed = y < box.top + 50 ? -12 : y > box.bottom - 50 ? 12 : 0;
      if (speed) {
        scroller.scrollTop += speed;
        update();
      }
    }, 16);
    const events = new AbortController();
    const { signal } = events;
    stop.current = () => {
      events.abort();
      clearInterval(timer);
      setDrag(null);
      stop.current = null;
    };
    window.addEventListener('pointermove', (event) => ((y = event.clientY), update()), { signal });
    window.addEventListener('pointerup', () => (stop.current?.(), from !== to && onMove(from, to)), { signal });
    window.addEventListener('pointercancel', () => stop.current?.(), { signal });
    setDrag({ from, to });
  };

  return {
    row: (index: number) => ({
      'data-row': index,
      'data-drag': !drag ? undefined : index === drag.from ? 'from' : index !== drag.to ? undefined : drag.to < drag.from ? 'above' : 'below',
    }),
    handle: (index: number, count: number) => ({
      type: 'button' as const,
      className: 'round grip',
      'aria-label': 'Move: drag, or use the arrow keys',
      onPointerDown: start(index),
      onKeyDown: (e: React.KeyboardEvent) => {
        const to = index + (e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0);
        if (to === index || to < 0 || to >= count) return;
        e.preventDefault();
        onMove(index, to);
      },
    }),
  };
}

export function move<T>(items: T[], from: number, to: number): T[] {
  const copy = [...items];
  copy.splice(to, 0, ...copy.splice(from, 1));
  return copy;
}

// A box to click on or drop a file on
export function DropBox({ accept, onDrop, children }: { accept: string; onDrop: (data: DataTransfer | File) => void; children: ReactNode }) {
  const [over, setOver] = useState(false);
  return (
    <label
      className={over ? 'drop over' : 'drop'}
      onDragOver={(e) => (e.preventDefault(), setOver(true))}
      onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget as Node) || setOver(false)}
      onDrop={(e) => (e.preventDefault(), setOver(false), onDrop(e.dataTransfer))}
    >
      <FileInput accept={accept} onFile={onDrop} />
      {children}
    </label>
  );
}

export const FileInput = ({ accept, onFile }: { accept: string; onFile: (file: File) => void }) => (
  <input
    type="file"
    accept={accept}
    onChange={(e) => {
      const file = e.target.files?.[0];
      e.target.value = ''; // so the same file can be chosen again
      if (file) onFile(file);
    }}
  />
);
