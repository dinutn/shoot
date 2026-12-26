import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { useState } from "react";
import { BlobImage } from "@/components/take/blob-image";
import { PageTitle } from "@/components/take/shell";
import { Button } from "@/components/ui/button";
import { FieldLabel, TextField } from "@/components/ui/field";
import { useStudio } from "@/lib/take/store";
import { coverBlobId, matchReport } from "@/lib/take/types";

export const Route = createFileRoute("/people/")({
  component: PeoplePage,
});

function PeoplePage() {
  const navigate = useNavigate();
  const ready = useStudio((state) => state.ready);
  const personas = useStudio((state) => state.personas);
  const createPersona = useStudio((state) => state.createPersona);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function start(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed) {
      setError("Give them a name.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const id = await createPersona(trimmed);
      await navigate({ to: "/people/$personaId", params: { personaId: id } });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageTitle
        kicker="People"
        title="Personas"
        lede="Name someone, then add face photos and body photos from the camera, your library, or a link. Saved on this phone."
      />
      <form
        className="mb-8 max-w-xl"
        onSubmit={(event) => {
          event.preventDefault();
          const field = event.currentTarget.elements.namedItem("person-name");
          const typed = field instanceof HTMLInputElement ? field.value : name;
          void start(typed);
        }}
      >
        <FieldLabel htmlFor="person-name">New person</FieldLabel>
        <div className="flex flex-col gap-2 sm:flex-row">
          <TextField
            id="person-name"
            name="person-name"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              if (error) setError("");
            }}
            placeholder="Name"
            maxLength={40}
            autoComplete="off"
          />
          <Button type="submit" disabled={busy}>
            {busy ? "Starting" : "Start"}
          </Button>
        </div>
        {error ? (
          <p role="alert" className="mt-2 text-sm text-danger">
            {error}
          </p>
        ) : null}
      </form>
      {!ready ? <p className="text-sm text-muted">Opening your desk…</p> : null}
      {ready && personas.length === 0 ? (
        <p className="max-w-md text-sm leading-relaxed text-muted">
          No one saved yet. A clear face and one photo that shows how they stand is enough to begin.
        </p>
      ) : null}
      <ul className="grid gap-3 sm:grid-cols-2">
        {personas.map((persona) => (
          <li key={persona.id}>
            <Link
              to="/people/$personaId"
              params={{ personaId: persona.id }}
              className="flex min-h-20 items-center gap-3 rounded-lg border border-line bg-card p-3"
            >
              <BlobImage
                blobId={coverBlobId(persona)}
                alt=""
                className="size-14 shrink-0 rounded-md"
              />
              <span className="min-w-0">
                <span className="block truncate font-medium">{persona.name}</span>
                <span className="block truncate text-sm text-muted">
                  {persona.photos.length
                    ? `Angles ${matchReport(persona).face} · Body ${matchReport(persona).body}`
                    : "No photos yet"}
                  {" · "}
                  {formatDistanceToNow(persona.updatedAt, { addSuffix: true })}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
