import type { FormEvent } from "react";
import { BlobImage } from "@/components/take/blob-image";
import { CrossIcon } from "@/components/take/icons";
import { LinkField, Switch } from "@/components/take/parts";
import { TextArea } from "@/components/ui/field";

/** Words and one picture for a single part of the photo. Adding either turns it on. */
export function OverrideCard({
  id,
  label,
  enabled,
  note,
  blobId,
  link,
  linking,
  onToggle,
  onNote,
  onFiles,
  onRemove,
  onLinkChange,
  onLink,
}: {
  id: string;
  label: string;
  enabled: boolean;
  note: string;
  blobId: string | null;
  link: string;
  linking: boolean;
  onToggle: (enabled: boolean) => void;
  onNote: (note: string) => void;
  onFiles: (files: FileList | null) => void;
  onRemove: () => void;
  onLinkChange: (value: string) => void;
  onLink: (event: FormEvent) => void;
}) {
  const filled = Boolean(note.trim() || blobId);
  return (
    <div className="grid gap-2">
      <label htmlFor={`over-${id}`} className="text-sm font-semibold">
        {label}
      </label>
      <TextArea
        id={`over-${id}`}
        className="min-h-20"
        value={note}
        maxLength={400}
        placeholder="Describe it"
        onChange={(event) => onNote(event.target.value)}
      />
      {blobId ? (
        <div className="relative w-24">
          <BlobImage
            blobId={blobId}
            alt={`${label} picture`}
            className="h-[120px] w-24 rounded-md"
          />
          <button
            type="button"
            aria-label={`Remove the ${label} picture`}
            onClick={onRemove}
            className="absolute right-0 top-0 flex size-11 items-center justify-center"
          >
            <span className="flex size-6 items-center justify-center rounded-full bg-ink text-card">
              <CrossIcon size={14} />
            </span>
          </button>
        </div>
      ) : (
        <LinkField
          name={`over-link-${id}`}
          label={`${label}, picture link`}
          placeholder="Paste image link"
          value={link}
          busy={linking}
          action="Add"
          onChange={onLinkChange}
          onSubmit={onLink}
          onFiles={onFiles}
        />
      )}
      {filled ? (
        <Switch label="Use in this shoot" on={enabled} onToggle={() => onToggle(!enabled)} />
      ) : null}
    </div>
  );
}
