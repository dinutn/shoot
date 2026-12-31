import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { BlobImage } from "@/components/take/blob-image";
import { ArrowIcon, PlusIcon } from "@/components/take/icons";
import { Choice, Sheet } from "@/components/take/parts";
import { ImportSheet } from "@/components/take/transfer";
import { Label, PageTitle } from "@/components/take/shell";
import { Button } from "@/components/ui/button";
import { FieldLabel, TextField } from "@/components/ui/field";
import { useStudio } from "@/lib/take/store";
import { measuredFace } from "@/lib/take/likeness";
import { coverBlobId, photosOf, type Persona } from "@/lib/take/types";

export const Route = createFileRoute("/people/")({
  component: PeoplePage,
});

function summary(persona: Persona): string {
  const faces = photosOf(persona, "face").length;
  const bodies = photosOf(persona, "body").length;
  if (!faces && !bodies) return "No photos yet";
  return [`${faces} face`, `${bodies} body`, persona.origin === "ai" ? "AI" : persona.origin === "real" ? "Real" : "", persona.voices.length ? "Voice" : ""]
    .filter(Boolean)
    .join(" · ");
}

function PeoplePage() {
  const navigate = useNavigate();
  const ready = useStudio((state) => state.ready);
  const personas = useStudio((state) => state.personas);
  const posts = useStudio((state) => state.posts);
  const createPersona = useStudio((state) => state.createPersona);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [name, setName] = useState("");
  const [origin, setOrigin] = useState<"" | "ai" | "real">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function start(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed) {
      setError("Give them a name.");
      return;
    }
    if (!origin) {
      setError("Say if this is an AI model or a real person.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const id = await createPersona(trimmed, origin);
      await navigate({ to: "/people/$personaId", params: { personaId: id } });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageTitle
        title="People, made reusable."
        lede="Save someone once, then use them in any shoot."
      />
      <div className="mb-5 flex justify-end gap-2.5">
        <Button variant="secondary" onClick={() => setImporting(true)}>
          Import
        </Button>
        <Button onClick={() => setAdding(true)}>
          <PlusIcon />
          Add model
        </Button>
      </div>
      <Label>{ready ? `Your models · ${personas.length}` : "Your models"}</Label>
      {!ready ? <p className="px-1 text-sm text-muted">Opening…</p> : null}
      {ready && personas.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[#b8b8b8] px-5 py-8 text-center">
          <p className="text-base font-semibold">No models yet</p>
          <p className="mt-1 text-[13px] leading-[18px] text-muted">
            A few clear face photos and one clothed, full-length photo are enough to begin.
          </p>
        </div>
      ) : null}
      <ul className="grid gap-2 md:grid-cols-2 lg:grid-cols-3">
        {personas.map((persona) => {
          const measured = measuredFace(persona, posts);
          return (
            <li key={persona.id}>
              <Link
                to="/people/$personaId"
                params={{ personaId: persona.id }}
                className="flex min-h-24 items-center gap-3.5 rounded-lg border border-line bg-card p-3.5 hover:bg-paper-2"
              >
                <BlobImage
                  blobId={coverBlobId(persona)}
                  alt=""
                  className="size-16 shrink-0 rounded-full"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-semibold leading-5">
                    {persona.name}
                  </span>
                  <span className="block truncate text-[13px] leading-[18px] text-muted">
                    {summary(persona)}
                  </span>
                  {photosOf(persona, "face").length ? (
                    <span className="mt-1 block truncate text-xs font-semibold leading-4 text-muted">
                      {measured ? `Face match ${measured.score}%` : "Face not measured yet"}
                    </span>
                  ) : null}
                </span>
                <ArrowIcon />
              </Link>
            </li>
          );
        })}
      </ul>
      {importing ? <ImportSheet onClose={() => setImporting(false)} /> : null}
      {adding ? (
        <Sheet
          title="New model"
          onClose={() => {
            setAdding(false);
            setOrigin("");
            setError("");
          }}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void start(name);
            }}
          >
            <p className="mb-2 text-sm font-medium">This model is</p>
            <div className="mb-3 flex gap-2" role="radiogroup" aria-label="Kind of model">
              <Choice on={origin === "ai"} onClick={() => setOrigin("ai")}>
                AI model
              </Choice>
              <Choice on={origin === "real"} onClick={() => setOrigin("real")}>
                Real person
              </Choice>
            </div>
            <FieldLabel htmlFor="person-name">Name</FieldLabel>
            <TextField
              id="person-name"
              value={name}
              autoFocus
              onChange={(event) => {
                setName(event.target.value);
                if (error) setError("");
              }}
              maxLength={40}
              autoComplete="off"
            />
            {error ? (
              <p role="alert" className="mt-2 text-sm font-semibold text-danger">
                {error}
              </p>
            ) : null}
            <p className="my-3 text-[13px] leading-[18px] text-muted">
              {origin === "real"
                ? "The body is read from the photos. Only height and weight can be set."
                : "An AI model can use a detected shape, or a shape you pick. Only add adults."}
            </p>
            <Button type="submit" full disabled={busy}>
              {busy ? "Starting" : "Continue"}
            </Button>
          </form>
        </Sheet>
      ) : null}
    </>
  );
}
