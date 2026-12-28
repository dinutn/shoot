import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BlobImage } from "@/components/take/blob-image";
import { BackIcon, CrossIcon, DownIcon, NextIcon, PictureIcon } from "@/components/take/icons";
import { cn } from "@/lib/utils";

export function Choice({
  on,
  children,
  onClick,
  className,
  explore,
}: {
  on: boolean;
  children: ReactNode;
  onClick: () => void;
  className?: string;
  /** Only changes what is shown, so a signed-out visitor may use it. */
  explore?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      data-explore={explore ? "" : undefined}
      onClick={onClick}
      className={cn(
        "relative min-h-11 rounded-sm border px-3 text-sm font-semibold",
        on ? "border-ink bg-ink text-card" : "border-line bg-card text-ink hover:bg-paper-2",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Switch({
  label,
  note,
  on,
  onToggle,
}: {
  label: string;
  note?: string;
  on: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={onToggle}
      className="flex min-h-12 w-full items-center justify-between gap-3 py-1.5 text-left"
    >
      <span>
        <span className="block text-sm font-semibold">{label}</span>
        {note ? <span className="block text-[13px] leading-[18px] text-muted">{note}</span> : null}
      </span>
      <span
        className={cn(
          "flex h-7 w-12 shrink-0 items-center rounded-full p-[3px]",
          on ? "justify-end bg-ink" : "justify-start bg-[#8a8a8a]",
        )}
      >
        <span className="block size-[22px] rounded-full bg-card" />
      </span>
    </button>
  );
}

/** One closed row in a card. The status line says what is set without opening it. */
export function Fold({
  title,
  status,
  children,
}: {
  title: string;
  status: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-t border-line first:border-t-0">
      <button
        type="button"
        aria-expanded={open}
        data-explore=""
        onClick={() => setOpen((value) => !value)}
        className="flex min-h-[60px] w-full items-center justify-between gap-3 px-3.5 py-2 text-left hover:bg-paper-2"
      >
        <span className="min-w-0">
          <span className="block text-base font-semibold leading-5">{title}</span>
          <span
            className={cn(
              "block truncate text-[13px] leading-[18px]",
              status ? "font-semibold text-ink" : "text-muted",
            )}
          >
            {status || "Not set"}
          </span>
        </span>
        <span
          className={cn("transition-transform motion-reduce:transition-none", open && "rotate-180")}
        >
          <DownIcon />
        </span>
      </button>
      {open ? <div className="px-3.5 pb-4 pt-1">{children}</div> : null}
    </div>
  );
}

/** A link field with an upload button inside it. The button turns into the action once a link is typed. */
export function LinkField({
  name,
  label,
  placeholder,
  value,
  busy,
  action,
  multiple,
  onChange,
  onSubmit,
  onFiles,
}: {
  name: string;
  label: string;
  placeholder: string;
  value: string;
  busy: boolean;
  action: string;
  multiple?: boolean;
  onChange: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
  onFiles: (files: FileList | null) => void;
}) {
  return (
    <form
      onSubmit={onSubmit}
      onPaste={(event) => {
        if (![...event.clipboardData.files].some((file) => file.type.startsWith("image/"))) return;
        event.preventDefault();
        onFiles(event.clipboardData.files);
      }}
      className="relative"
    >
      <input
        id={name}
        name={name}
        aria-label={label}
        inputMode="url"
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={cn(
          "h-12 w-full rounded-md border border-[#b8b8b8] bg-card pl-4 text-base placeholder:text-faint",
          value.trim() || busy ? "pr-32" : "pr-14",
        )}
      />
      {value.trim() || busy ? (
        <button
          type="submit"
          disabled={busy}
          className="absolute right-0.5 top-0.5 h-11 rounded-sm bg-ink px-3 text-sm font-semibold text-card disabled:opacity-60"
        >
          {busy ? "Reading" : action}
        </button>
      ) : (
        <label
          title="Upload"
          className="absolute right-0.5 top-0.5 flex size-11 cursor-pointer items-center justify-center rounded-sm hover:bg-paper-2 has-[:focus-visible]:outline-2"
        >
          <PictureIcon />
          <input
            type="file"
            accept="image/*"
            multiple={multiple}
            aria-label="Upload pictures"
            className="sr-only"
            onChange={(event) => {
              onFiles(event.target.files);
              event.target.value = "";
            }}
          />
        </label>
      )}
    </form>
  );
}

function useEscape(onClose: () => void) {
  const latest = useRef(onClose);
  latest.current = onClose;
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key === "Escape") latest.current();
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);
}

export function Sheet({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  useEscape(onClose);
  return createPortal(
    <div
      className="fixed inset-0 z-40 flex flex-col justify-end bg-black/55 md:justify-center"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="mx-auto max-h-[85vh] w-full max-w-xl overflow-y-auto rounded-t-[20px] bg-card px-[18px] pb-[calc(24px+env(safe-area-inset-bottom))] pt-3.5 md:max-w-md md:rounded-[20px]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="px-1 text-xl font-bold">{title}</h2>
          <button
            type="button"
            autoFocus
            data-explore=""
            aria-label="Close"
            onClick={onClose}
            className="flex size-11 items-center justify-center rounded-md hover:bg-paper-2"
          >
            <CrossIcon size={22} />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmBox({
  title,
  body,
  keep = "Keep",
  confirm = "Delete",
  calm = false,
  onKeep,
  onConfirm,
}: {
  title: string;
  body: string;
  keep?: string;
  confirm?: string;
  /** Nothing is lost by going ahead, so the button is black, not red. */
  calm?: boolean;
  onKeep: () => void;
  onConfirm: () => void;
}) {
  useEscape(onKeep);
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 px-6">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-sm rounded-[18px] bg-card p-5"
      >
        <h2 className="text-xl font-bold leading-[26px]">{title}</h2>
        <p className="mt-2 text-sm leading-5 text-ink-soft">{body}</p>
        <div className="mt-5 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            autoFocus
            onClick={onKeep}
            className="min-h-12 rounded-md border border-[#b8b8b8] text-[15px] font-semibold hover:bg-paper-2"
          >
            {keep}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`min-h-12 rounded-md text-[15px] font-semibold text-card ${calm ? "bg-ink" : "bg-danger"}`}
          >
            {confirm}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** A picture shown large, with arrows to the ones beside it. */
export function Lightbox({
  blobIds,
  index,
  label,
  children,
  onIndex,
  onClose,
}: {
  blobIds: string[];
  index: number;
  label: string;
  children?: ReactNode;
  onIndex: (index: number) => void;
  onClose: () => void;
}) {
  useEscape(onClose);
  const arrow =
    "absolute top-1/2 -mt-[22px] flex size-11 items-center justify-center rounded-full bg-card text-ink";
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={label}
      className="fixed inset-0 z-40 flex flex-col justify-center gap-3 bg-ink px-[18px] text-card"
    >
      <div className="mx-auto flex w-full max-w-xl items-center justify-between">
        <span aria-live="polite" className="text-base font-semibold">
          {label} {index + 1} of {blobIds.length}
        </span>
        <button
          type="button"
          autoFocus
          data-explore=""
          aria-label="Close"
          onClick={onClose}
          className="flex size-11 items-center justify-center"
        >
          <CrossIcon />
        </button>
      </div>
      <div className="relative mx-auto flex h-[62vh] w-full max-w-xl items-center justify-center">
        <BlobImage
          blobId={blobIds[index]}
          alt={`${label} ${index + 1}`}
          className="max-h-full min-h-40 w-full rounded-lg bg-transparent object-contain"
        />
        {index > 0 ? (
          <button
            type="button"
            aria-label="Previous"
            data-explore=""
            className={cn(arrow, "left-2")}
            onClick={() => onIndex(index - 1)}
          >
            <BackIcon />
          </button>
        ) : null}
        {index < blobIds.length - 1 ? (
          <button
            type="button"
            aria-label="Next"
            data-explore=""
            className={cn(arrow, "right-2")}
            onClick={() => onIndex(index + 1)}
          >
            <NextIcon />
          </button>
        ) : null}
      </div>
      {children ? (
        <div className="mx-auto grid w-full max-w-xl auto-cols-fr grid-flow-col gap-2">
          {children}
        </div>
      ) : null}
    </div>,
    document.body,
  );
}

export const lightboxButton =
  "min-h-12 rounded-md border border-card px-3 text-[15px] font-semibold text-card";

/**
 * Hides an item at once and removes it for real five seconds later, so there is time to undo.
 * Leaving the page finishes a waiting removal.
 */
export function useUndo(commit: (id: string) => void | Promise<void>) {
  const [hidden, setHidden] = useState("");
  const waiting = useRef<{ id: string; timer: number } | null>(null);
  const latest = useRef(commit);
  latest.current = commit;

  const finish = useCallback(() => {
    const item = waiting.current;
    if (!item) return;
    waiting.current = null;
    window.clearTimeout(item.timer);
    void latest.current(item.id);
  }, []);

  const remove = useCallback(
    (id: string) => {
      finish();
      setHidden(id);
      waiting.current = {
        id,
        timer: window.setTimeout(() => {
          finish();
          setHidden((current) => (current === id ? "" : current));
        }, 5000),
      };
    },
    [finish],
  );

  const undo = useCallback(() => {
    if (waiting.current) window.clearTimeout(waiting.current.timer);
    waiting.current = null;
    setHidden("");
  }, []);

  useEffect(() => finish, [finish]);

  return { hidden, remove, undo };
}

export function UndoBar({ text, onUndo }: { text: string; onUndo: () => void }) {
  return createPortal(
    <div
      role="status"
      className="fixed inset-x-[18px] bottom-[calc(156px+env(safe-area-inset-bottom))] z-50 mx-auto flex min-h-12 max-w-xl items-center justify-between rounded-md border border-ink-soft bg-ink pl-4 pr-1.5 text-sm font-semibold text-card md:bottom-24"
    >
      <span>{text}</span>
      <button
        type="button"
        onClick={onUndo}
        className="min-h-11 px-3 font-bold underline underline-offset-4"
      >
        Undo
      </button>
    </div>,
    document.body,
  );
}

export function EmptyBox({
  title,
  body,
  children,
}: {
  title: string;
  body: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-1 rounded-lg border border-dashed border-[#b8b8b8] px-5 py-8 text-center">
      <p className="text-base font-semibold">{title}</p>
      <p className="mb-3 text-[13px] leading-[18px] text-muted">{body}</p>
      {children}
    </div>
  );
}
