import {
  useEffect,
  useRef,
  useState,
  type InputHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { cn } from "@/lib/utils";

const control =
  "w-full rounded-md border border-[#b8b8b8] bg-card px-3 text-base text-ink placeholder:text-faint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";

function asText(value: string | number | readonly string[] | null | undefined): string {
  return value == null ? "" : String(value);
}

/**
 * Keep what the person is typing in the field itself. Saved text can arrive late,
 * and putting that older text back moves the cursor to the end.
 */
export function useCaretValue(value: string | number | readonly string[] | null | undefined) {
  const saved = asText(value);
  const editing = useRef(false);
  const [draft, setDraft] = useState(saved);
  useEffect(() => {
    if (!editing.current) setDraft(saved);
  }, [saved]);
  return {
    value: editing.current ? draft : saved,
    hold(next: string) {
      editing.current = true;
      setDraft(next);
    },
    focus() {
      editing.current = true;
      setDraft(saved);
    },
    blur() {
      editing.current = false;
      setDraft(saved);
    },
  };
}

export function TextField({
  className,
  value,
  onChange,
  onFocus,
  onBlur,
  ...props
}: InputHTMLAttributes<HTMLInputElement>) {
  const held = useCaretValue(value);
  const controlled = value !== undefined;
  return (
    <input
      {...props}
      className={cn(control, "min-h-12", className)}
      {...(controlled ? { value: held.value } : {})}
      onFocus={(event) => {
        if (controlled) held.focus();
        onFocus?.(event);
      }}
      onBlur={(event) => {
        if (controlled) held.blur();
        onBlur?.(event);
      }}
      onChange={(event) => {
        if (controlled) held.hold(event.target.value);
        onChange?.(event);
      }}
    />
  );
}

export function TextArea({
  className,
  value,
  onChange,
  onFocus,
  onBlur,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const held = useCaretValue(value);
  const controlled = value !== undefined;
  return (
    <textarea
      {...props}
      className={cn(control, "min-h-28 py-3 leading-normal", className)}
      {...(controlled ? { value: held.value } : {})}
      onFocus={(event) => {
        if (controlled) held.focus();
        onFocus?.(event);
      }}
      onBlur={(event) => {
        if (controlled) held.blur();
        onBlur?.(event);
      }}
      onChange={(event) => {
        if (controlled) held.hold(event.target.value);
        onChange?.(event);
      }}
    />
  );
}

export function FieldLabel({
  htmlFor,
  children,
  hint,
}: {
  htmlFor?: string;
  children: string;
  hint?: string;
}) {
  return (
    <div className="mb-2 flex items-baseline justify-between gap-3">
      <label htmlFor={htmlFor} className="text-sm font-semibold text-ink">
        {children}
      </label>
      {hint ? <span className="text-xs text-faint">{hint}</span> : null}
    </div>
  );
}
