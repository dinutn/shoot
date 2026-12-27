import type { FormEvent } from "react";
import { BlobImage } from "@/components/take/blob-image";
import { Button } from "@/components/ui/button";
import { FieldLabel, TextArea, TextField } from "@/components/ui/field";

export function OverrideCard({
  id,
  label,
  uses,
  enabled,
  note,
  blobId,
  sourceUrl,
  link,
  linking,
  onToggle,
  onNote,
  onPick,
  onRemove,
  onLinkChange,
  onLink,
  emptyHint = "Add a description, a picture, or a link. Until then, this stays with the main reference.",
}: {
  id: string;
  label: string;
  uses: string;
  enabled: boolean;
  note: string;
  blobId: string | null;
  sourceUrl: string;
  link: string;
  linking: boolean;
  onToggle: (enabled: boolean) => void;
  onNote: (note: string) => void;
  onPick: () => void;
  onRemove: () => void;
  onLinkChange: (value: string) => void;
  onLink: (event: FormEvent) => void;
  emptyHint?: string;
}) {
  return (
    <li className="rounded-lg border border-line bg-card p-3">
      <button
        type="button"
        aria-pressed={enabled}
        className={`flex min-h-11 w-full items-center justify-between rounded-md px-3 text-left text-sm font-medium ${
          enabled ? "bg-ink text-paper" : "bg-paper text-ink"
        }`}
        onClick={() => onToggle(!enabled)}
      >
        <span>{label}</span>
        <span>{enabled ? "On" : "Off"}</span>
      </button>
      {enabled ? (
        <div className="mt-3">
          <FieldLabel htmlFor={`over-${id}`}>{`Describe ${label.toLowerCase()}`}</FieldLabel>
          <TextArea
            id={`over-${id}`}
            value={note}
            maxLength={400}
            placeholder={`Only the ${uses}`}
            onChange={(event) => onNote(event.target.value)}
          />
          <div className="mt-3 flex items-center gap-3">
            {blobId ? (
              <BlobImage blobId={blobId} alt="" className="size-16 shrink-0 rounded-md" />
            ) : (
              <div className="flex size-16 shrink-0 items-center justify-center rounded-md bg-paper-2 text-center text-xs text-muted">
                No picture
              </div>
            )}
            <div className="flex min-w-0 flex-col gap-2">
              <Button variant="secondary" onClick={onPick}>
                {blobId ? "Replace picture" : "Add picture"}
              </Button>
              {blobId ? (
                <Button variant="ghost" onClick={onRemove}>
                  Remove picture
                </Button>
              ) : null}
            </div>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-faint">Used only for {uses}. Not the face or the body.</p>
          <form className="mt-3 flex flex-col gap-2" onSubmit={onLink}>
            <FieldLabel htmlFor={`over-link-${id}`}>Reference link</FieldLabel>
            <TextField
              id={`over-link-${id}`}
              name={`over-link-${id}`}
              inputMode="url"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              placeholder="Instagram post, or a direct image link"
              value={link}
              onChange={(event) => onLinkChange(event.target.value)}
            />
            <Button type="submit" variant="secondary" disabled={linking}>
              {linking ? "Reading link" : "Use link"}
            </Button>
          </form>
          {sourceUrl ? <p className="mt-2 truncate text-xs text-faint">{sourceUrl}</p> : null}
          {!note.trim() && !blobId ? (
            <p className="mt-2 text-xs leading-relaxed text-faint">
              {emptyHint}
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
