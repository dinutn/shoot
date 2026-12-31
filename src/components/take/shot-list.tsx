import { Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { BlobImage } from "@/components/take/blob-image";
import {
  DownIcon,
  DownloadIcon,
  EditPenIcon,
  MinusIcon,
  MoveDownIcon,
  MoveUpIcon,
  PlusIcon,
  TrashIcon,
  UploadIcon,
} from "@/components/take/icons";
import { Choice, Switch, UndoBar, useUndo } from "@/components/take/parts";
import { BackLink, Label } from "@/components/take/shell";
import { Button } from "@/components/ui/button";
import { FieldLabel, TextArea, TextField } from "@/components/ui/field";
import { downloadBlob } from "@/lib/take/images";
import {
  clipLength,
  isFilled,
  LONGEST_CLIP,
  MAX_SHOTS,
  newShot,
  rangeOf,
  secondsText,
  secsToSay,
  SHOT_TEMPLATE,
  shotsFromFile,
  shotsFromText,
  toneLabel,
  totalSecs,
  type Shot,
} from "@/lib/take/shots";
import { VOICE_TONES, type VoiceTone } from "@/lib/take/types";
import { cn } from "@/lib/utils";

const small = "min-h-11 px-3 text-sm";

function planned(shots: Shot[], length: number): { text: string; over: boolean } {
  const total = totalSecs(shots);
  const clip = clipLength(shots, length);
  const over = total - clip;
  if (over > 0)
    return {
      text: `${secondsText(total)}, ${over} more than ${length ? "the clip" : "the longest clip"}`,
      over: true,
    };
  return {
    text: length ? `${total} of ${secondsText(clip)} planned` : `${secondsText(total)} in total`,
    over: false,
  };
}

/** The shot list on the video page: a table to read, and the ways to fill it. */
export function ShotSummary({
  shots,
  length,
  hasProduct,
  toneOf,
  onShots,
}: {
  shots: Shot[];
  length: number;
  hasProduct: boolean;
  toneOf: (character: string) => string;
  onShots: (shots: Shot[]) => void;
}) {
  const [problem, setProblem] = useState("");
  const status = planned(shots, length);
  const fromVideo = shots.some((shot) => shot.frameId);
  const heads = fromVideo
    ? ["Seconds", "Reference", "Description", "Action", "Dialogue", "Camera"]
    : ["Time", "Character", "Action", "Dialogue", "Tone", "Camera"];
  if (!fromVideo && hasProduct) heads.push("Product");

  function take(found: Shot[], none: string) {
    setProblem(found.length ? "" : none);
    if (found.length) onShots(found);
  }

  return (
    <section id="shot-list" className="mb-5">
      <Label
        side={
          shots.length ? `${shots.length} ${shots.length === 1 ? "shot" : "shots"}` : "Optional"
        }
      >
        06 Shot list
      </Label>
      <p className="mb-2.5 px-1 text-[13px] leading-[18px] text-muted">
        {shots.some((shot) => shot.frameId)
          ? "Read from the part of the video you marked. Edit a row, or shoot it as it is."
          : "Add shots here, paste them from Excel, or fill in the template and upload it."}
      </p>
      <div className="mb-2.5 grid grid-cols-2 gap-2.5">
        <Button
          variant="secondary"
          className={small}
          onClick={() =>
            downloadBlob(new Blob([SHOT_TEMPLATE], { type: "text/csv" }), "shot-list-template.csv")
          }
        >
          <DownloadIcon size={20} />
          Get template
        </Button>
        <label className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-md border border-[#b8b8b8] bg-card px-3 text-sm font-semibold hover:bg-paper-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2">
          <UploadIcon size={20} />
          Upload table
          <input
            type="file"
            accept=".xlsx,.csv,.tsv,.txt"
            aria-label="Upload table"
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              const none = "No shots found in that file. Check it has the template’s columns.";
              shotsFromFile(file)
                .then((found) => take(found, none))
                .catch(() => setProblem("Couldn’t read that file. Save it as Excel or CSV."));
            }}
          />
        </label>
      </div>
      {problem ? (
        <p
          role="alert"
          className="mb-2.5 px-1 text-[13px] font-semibold leading-[18px] text-danger"
        >
          {problem}
        </p>
      ) : null}
      {shots.length ? (
        <>
          <div
            className="-mx-[18px] overflow-x-auto px-[18px] md:mx-0 md:px-0"
            tabIndex={0}
            role="region"
            aria-label="Shot list table"
          >
            <table className="w-full min-w-[780px] table-fixed border-separate border-spacing-0 overflow-clip rounded-md border border-line bg-card text-left">
              <thead>
                <tr className="bg-paper text-xs font-bold leading-4 text-ink-soft">
                  {heads.map((head) => (
                    <th
                      key={head}
                      scope="col"
                      className={cn(
                        "border-b border-line px-2.5 py-2",
                        (head === "Action" || head === "Dialogue" || head === "Description") &&
                          "w-[18%]",
                        head === "Tone" && "w-[13%]",
                        head === "Reference" && "w-16",
                      )}
                    >
                      {head}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shots.map((shot, index) => (
                  <tr
                    key={shot.id}
                    className="align-top text-sm leading-5 [&:last-child>td]:border-b-0 [&>td]:border-b [&>td]:border-line [&>td]:p-2.5 [&>td]:[overflow-wrap:anywhere]"
                  >
                    <td className="whitespace-nowrap font-semibold">{rangeOf(shots, index)}</td>
                    {fromVideo ? (
                      <td>
                        {shot.frameId ? (
                          <BlobImage
                            blobId={shot.frameId}
                            alt=""
                            className="h-16 w-12 rounded-sm"
                          />
                        ) : null}
                      </td>
                    ) : (
                      <td className="font-semibold">{shot.character}</td>
                    )}
                    {fromVideo ? <td>{shot.description}</td> : null}
                    <td>{shot.action}</td>
                    <td>{shot.dialogue}</td>
                    {fromVideo ? null : (
                      <td>{toneLabel(shot.tone || toneOf(shot.character)) || "Default"}</td>
                    )}
                    <td>{shot.camera}</td>
                    {!fromVideo && hasProduct ? <td>{shot.product ? "Shown" : "No"}</td> : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-2.5 flex items-center justify-between gap-3">
            <p
              role="status"
              className={cn(
                "px-1 text-[13px] font-semibold leading-[18px]",
                status.over ? "text-danger" : "text-ink-soft",
              )}
            >
              {status.text}
            </p>
            <Link
              to="/video"
              search={{ shots: true }}
              className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-md border border-ink bg-card px-4 text-sm font-semibold hover:bg-paper-2"
            >
              <EditPenIcon size={18} />
              Edit shots
            </Link>
          </div>
        </>
      ) : (
        <div className="grid gap-2.5">
          <Link
            to="/video"
            search={{ shots: true }}
            className="flex min-h-12 items-center justify-center gap-2 rounded-md border border-ink bg-card text-[15px] font-semibold hover:bg-paper-2"
          >
            <PlusIcon size={20} />
            Add shots
          </Link>
          <TextArea
            aria-label="Paste shots from Excel"
            rows={2}
            value=""
            placeholder="Or paste rows from Excel here"
            className="min-h-0 resize-none border-dashed border-[#8a8a8a]"
            onChange={() => undefined}
            onPaste={(event) => {
              event.preventDefault();
              take(
                shotsFromText(event.clipboardData.getData("text/plain")),
                "No shots found in what you pasted.",
              );
            }}
          />
        </div>
      )}
    </section>
  );
}

function IconButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="flex size-11 shrink-0 items-center justify-center rounded-sm hover:bg-paper-2 disabled:text-[#b8b8b8] disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}

/** One card per shot. Every change is saved as it is made. */
export function ShotEditor({
  shots,
  length,
  people,
  hasProduct,
  toneOf,
  onShots,
  bare = false,
}: {
  shots: Shot[];
  length: number;
  people: string[];
  hasProduct: boolean;
  toneOf: (character: string) => string;
  onShots: (update: (shots: Shot[]) => Shot[]) => void;
  /** The shot-list page draws its own title and way back. */
  bare?: boolean;
}) {
  const [open, setOpen] = useState(shots[0]?.id ?? "");
  const removal = useUndo((id) => onShots((all) => all.filter((shot) => shot.id !== id)));
  const visible = shots.filter((shot) => shot.id !== removal.hidden);
  const filled = visible.filter(isFilled);
  const status = planned(filled, length);

  const patch = (id: string, change: Partial<Shot>) =>
    onShots((all) => all.map((shot) => (shot.id === id ? { ...shot, ...change } : shot)));

  function move(id: string, by: number) {
    const target = visible[visible.findIndex((shot) => shot.id === id) + by];
    if (!target) return;
    onShots((all) => {
      const next = all.slice();
      const from = next.findIndex((shot) => shot.id === id);
      const to = next.findIndex((shot) => shot.id === target.id);
      [next[from], next[to]] = [next[to], next[from]];
      return next;
    });
  }

  /** Rows copied from Excel can go into any field. An empty shot is replaced. */
  function paste(event: React.ClipboardEvent, shot: Shot) {
    const text = event.clipboardData.getData("text/plain");
    if (!text.includes("\t")) return;
    const found = shotsFromText(text);
    if (!found.length) return;
    event.preventDefault();
    setOpen(found[0].id);
    onShots((all) =>
      all
        .flatMap((item) =>
          item.id === shot.id ? (isFilled(item) ? [item, ...found] : found) : [item],
        )
        .slice(0, MAX_SHOTS),
    );
  }

  return (
    <div className={bare ? "" : "mx-auto max-w-2xl"}>
      {bare ? null : (
        <>
          <BackLink to="/video" label="Shoot" />
          <h1 className="px-1 text-[28px] font-bold leading-[34px] tracking-tight md:text-[34px] md:leading-10">
            Edit shots.
          </h1>
          <p
            role="status"
            className={cn(
              "mb-4 mt-1 px-1 text-[13px] leading-[18px]",
              status.over ? "font-semibold text-danger" : "text-muted",
            )}
          >
            {status.text}
            {!length && !status.over && filled.length ? ". The clip will match." : ""}
          </p>
        </>
      )}
      <div className="grid gap-3">
        {visible.map((shot, index) => {
          const name = `shot ${index + 1}`;
          const on = open === shot.id;
          const who = shot.character.trim();
          const need = secsToSay(shot.dialogue);
          const own = toneLabel(toneOf(who));
          const field = (key: string) => `${key}-${shot.id}`;
          return (
            <section
              key={shot.id}
              aria-label={`Shot ${index + 1}`}
              className={cn(
                "overflow-hidden rounded-lg border bg-card",
                on ? "border-ink" : "border-line",
              )}
            >
              <div className="flex items-center pr-1.5">
                <button
                  type="button"
                  data-explore=""
                  aria-expanded={on}
                  onClick={() => setOpen(on ? "" : shot.id)}
                  className="flex min-h-[68px] min-w-0 flex-1 items-center gap-2.5 py-2 pl-3.5 pr-1 text-left hover:bg-paper-2"
                >
                  <span
                    className={cn(
                      "transition-transform motion-reduce:transition-none",
                      on && "rotate-180",
                    )}
                  >
                    <DownIcon size={18} />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-base font-semibold leading-5">
                      Shot {index + 1} · {rangeOf(visible, index)}
                    </span>
                    <span className="block truncate text-[13px] leading-[18px] text-muted">
                      {[who, shot.action.trim() || shot.description.trim()].filter(Boolean).join(", ") ||
                        "Nothing added yet"}
                    </span>
                  </span>
                </button>
                <IconButton
                  label={`Move ${name} up`}
                  disabled={index === 0}
                  onClick={() => move(shot.id, -1)}
                >
                  <MoveUpIcon size={20} />
                </IconButton>
                <IconButton
                  label={`Move ${name} down`}
                  disabled={index === visible.length - 1}
                  onClick={() => move(shot.id, 1)}
                >
                  <MoveDownIcon size={20} />
                </IconButton>
              </div>
              {on ? (
                <div
                  className="grid gap-4 px-3.5 pb-3.5 pt-1"
                  onPaste={(event) => paste(event, shot)}
                >
                  {shot.frameId ? (
                    <BlobImage
                      blobId={shot.frameId}
                      alt=""
                      className="h-28 w-20 rounded-md"
                    />
                  ) : null}
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold">Seconds</span>
                    <div
                      role="group"
                      aria-label={`Seconds for ${name}`}
                      className="flex items-center rounded-md border border-[#b8b8b8]"
                    >
                      <IconButton
                        label={`Shorten ${name}`}
                        disabled={shot.secs <= 1}
                        onClick={() => patch(shot.id, { secs: shot.secs - 1 })}
                      >
                        <MinusIcon size={18} />
                      </IconButton>
                      <span
                        aria-live="polite"
                        className="min-w-6 text-center text-base font-semibold"
                      >
                        {shot.secs}
                      </span>
                      <IconButton
                        label={`Lengthen ${name}`}
                        disabled={shot.secs >= LONGEST_CLIP}
                        onClick={() => patch(shot.id, { secs: shot.secs + 1 })}
                      >
                        <PlusIcon size={18} />
                      </IconButton>
                    </div>
                  </div>
                  <div>
                    <FieldLabel htmlFor={field("character")}>Character</FieldLabel>
                    {people.length ? (
                      <div
                        role="group"
                        aria-label="Pick a character"
                        className="mb-2 grid auto-cols-fr grid-flow-col gap-2"
                      >
                        {people.map((person) => (
                          <Choice
                            key={person}
                            on={who === person}
                            className="truncate"
                            onClick={() => patch(shot.id, { character: person })}
                          >
                            {person}
                          </Choice>
                        ))}
                      </div>
                    ) : null}
                    <TextField
                      id={field("character")}
                      autoComplete="off"
                      maxLength={40}
                      placeholder={people.length ? "Or type a name" : "Who is in the shot"}
                      value={shot.character}
                      onChange={(event) => patch(shot.id, { character: event.target.value })}
                    />
                  </div>
                  <div>
                    <FieldLabel htmlFor={field("description")}>Description</FieldLabel>
                    <TextArea
                      id={field("description")}
                      rows={2}
                      maxLength={220}
                      className="min-h-0 resize-none"
                      placeholder="Place, clothes, and light"
                      value={shot.description}
                      onChange={(event) => patch(shot.id, { description: event.target.value })}
                    />
                  </div>
                  <div>
                    <FieldLabel htmlFor={field("action")}>Action</FieldLabel>
                    <TextArea
                      id={field("action")}
                      rows={2}
                      maxLength={300}
                      className="min-h-0 resize-none"
                      placeholder="What they do"
                      value={shot.action}
                      onChange={(event) => patch(shot.id, { action: event.target.value })}
                    />
                  </div>
                  <div>
                    <FieldLabel htmlFor={field("dialogue")}>Dialogue</FieldLabel>
                    <TextArea
                      id={field("dialogue")}
                      rows={2}
                      maxLength={300}
                      className="min-h-0 resize-none"
                      placeholder="What they say"
                      value={shot.dialogue}
                      onChange={(event) => patch(shot.id, { dialogue: event.target.value })}
                    />
                    {need > shot.secs ? (
                      <p
                        role="status"
                        className="mt-1.5 text-[13px] font-semibold leading-[18px] text-danger"
                      >
                        This line needs about {secondsText(need)}.
                      </p>
                    ) : null}
                  </div>
                  {hasProduct ? (
                    <Switch
                      label="Show the product"
                      note={
                        shot.product
                          ? "It appears in this shot."
                          : visible.some((item) => item.product)
                            ? "Not in this shot."
                            : "Off in every shot, so it can appear anywhere."
                      }
                      on={shot.product}
                      onToggle={() => patch(shot.id, { product: !shot.product })}
                    />
                  ) : null}
                  <div>
                    <FieldLabel htmlFor={field("tone")}>Tone of voice</FieldLabel>
                    <select
                      id={field("tone")}
                      value={shot.tone}
                      onChange={(event) =>
                        patch(shot.id, { tone: event.target.value as VoiceTone | "" })
                      }
                      className="h-12 w-full rounded-md border border-[#b8b8b8] bg-card px-2.5 text-base"
                    >
                      <option value="">Default</option>
                      {VOICE_TONES.map((tone) => (
                        <option key={tone.id} value={tone.id}>
                          {tone.label}
                        </option>
                      ))}
                    </select>
                    <p className="mt-1.5 text-[13px] leading-[18px] text-muted">
                      {shot.tone
                        ? "Only in this shot."
                        : `Uses the default${own ? `: ${own}` : ". Set it under Tone of voice"}.`}
                    </p>
                  </div>
                  <div>
                    <FieldLabel htmlFor={field("camera")}>Camera view or motion</FieldLabel>
                    <TextArea
                      id={field("camera")}
                      rows={1}
                      maxLength={160}
                      className="min-h-0 resize-none"
                      placeholder="Wide, slow push in"
                      value={shot.camera}
                      onChange={(event) => patch(shot.id, { camera: event.target.value })}
                    />
                  </div>
                  <Button
                    variant="danger"
                    className="-mb-2 -mt-1.5 justify-self-start px-1"
                    onClick={() => removal.remove(shot.id)}
                  >
                    <TrashIcon size={18} />
                    Remove shot
                  </Button>
                </div>
              ) : null}
            </section>
          );
        })}
        {visible.length < MAX_SHOTS ? (
          <button
            type="button"
            onClick={() => {
              const shot = newShot({ character: people.length === 1 ? people[0] : "" });
              onShots((all) => [...all, shot]);
              setOpen(shot.id);
            }}
            className="flex min-h-12 items-center justify-center gap-2 rounded-lg border border-dashed border-[#8a8a8a] bg-card text-[15px] font-semibold hover:bg-paper-2"
          >
            <PlusIcon size={20} />
            Add a shot
          </button>
        ) : null}
        {bare ? null : (
          <Link
            to="/video"
            search={{}}
            className="mt-1 flex min-h-12 items-center justify-center rounded-md bg-ink text-[15px] font-semibold text-card hover:bg-ink-soft"
          >
            Done
          </Link>
        )}
      </div>
      {removal.hidden ? <UndoBar text="Shot removed" onUndo={removal.undo} /> : null}
    </div>
  );
}
