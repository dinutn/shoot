import { useState } from "react";
import { CrossIcon } from "@/components/take/icons";
import { Label } from "@/components/take/shell";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";

const MOST = 10;

/** The caption as it is copied: the text, then the people. */
export function fullCaption(caption: string, mentions: string[] = []): string {
  const line = mentions.map((name) => `@${name}`).join(" ");
  return [caption.trim(), line].filter(Boolean).join("\n\n");
}

/** Instagram accounts to name in a post. */
export function Mentions({
  value,
  onChange,
}: {
  value: string[];
  onChange: (value: string[]) => void;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  return (
    <section>
      <Label side="Optional">Mention people</Label>
      <form
        className="flex gap-2.5"
        onSubmit={(event) => {
          event.preventDefault();
          const name = text
            .trim()
            .replace(/^@/, "")
            .replace(/^https?:\/\/(www\.)?instagram\.com\/([^/?]+).*$/i, "$2")
            .toLowerCase();
          if (!/^[a-z0-9._]{1,30}$/.test(name)) {
            setError("Type an Instagram username, such as @ananya.k");
            return;
          }
          setError("");
          setText("");
          if (!value.includes(name)) onChange([...value, name].slice(0, MOST));
        }}
      >
        <TextField
          aria-label="Instagram username"
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          placeholder="@username"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <Button type="submit" variant="secondary" disabled={!text.trim() || value.length >= MOST}>
          Add
        </Button>
      </form>
      {error ? (
        <p role="alert" className="mt-1.5 px-1 text-[13px] font-semibold text-danger">
          {error}
        </p>
      ) : null}
      {value.length ? (
        <ul className="mt-2.5 flex flex-wrap gap-2">
          {value.map((name) => (
            <li key={name}>
              <button
                type="button"
                aria-label={`Remove @${name}`}
                className="flex min-h-11 items-center gap-1.5 rounded-full border border-line bg-card pl-3.5 pr-2.5 text-sm font-semibold hover:bg-paper-2"
                onClick={() => onChange(value.filter((item) => item !== name))}
              >
                @{name}
                <CrossIcon size={16} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="mt-2 px-1 text-[13px] leading-[18px] text-muted">
        They’re added to the end of your caption. To tag someone on the picture itself, do it in
        Instagram.
      </p>
    </section>
  );
}
