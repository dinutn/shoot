import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { useEffect, useState } from "react";
import { TrashIcon } from "@/components/take/icons";
import { ConfirmBox } from "@/components/take/parts";
import { PageTitle } from "@/components/take/shell";
import { Button } from "@/components/ui/button";
import { deleteBlob } from "@/lib/take/db";
import { useClipDraft } from "@/lib/take/clip-draft";
import { secondsText, newShot, totalSecs } from "@/lib/take/shots";
import {
  emptyShotList,
  loadShotLists,
  saveShotLists,
  shotListsChanged,
  upsertShotList,
  type SavedShotList,
} from "@/lib/take/shot-lists";

export const Route = createFileRoute("/shots/")({
  component: ShotsPage,
});

function ShotsPage() {
  const navigate = useNavigate();
  const [lists, setLists] = useState<SavedShotList[]>([]);
  const [deleting, setDeleting] = useState<SavedShotList | null>(null);

  useEffect(() => {
    const read = () => setLists(loadShotLists());
    read();
    return shotListsChanged(read);
  }, []);

  function openNew(fromVideo: boolean) {
    const list = emptyShotList(fromVideo ? "From video" : "New shot list");
    if (!fromVideo) list.shots = [newShot()];
    upsertShotList(list);
    void navigate({
      to: "/shots/$listId",
      params: { listId: list.id },
      search: fromVideo ? { video: true } : {},
    });
  }

  return (
    <>
      <PageTitle
        title="Shot lists."
        lede="Write one, or read one from a video. Then use it in a shoot."
      />
      <div className="grid gap-2">
        <Button full onClick={() => openNew(false)}>
          Create new shot list
        </Button>
        <Button full variant="secondary" onClick={() => openNew(true)}>
          Create shot list from video
        </Button>
      </div>
      <hr className="my-6 border-line" />
      {lists.length ? (
        <ul className="grid gap-2">
          {lists.map((list) => {
            const count = list.shots.length;
            const detail = count
              ? `${count} ${count === 1 ? "shot" : "shots"} · ${secondsText(totalSecs(list.shots))}`
              : list.videoRefId
                ? "From a video"
                : "No shots yet";
            return (
              <li
                key={list.id}
                className="flex items-center gap-1 rounded-lg border border-line bg-card"
              >
                <Link
                  to="/shots/$listId"
                  params={{ listId: list.id }}
                  search={list.videoRefId && !count ? { video: true } : {}}
                  className="min-w-0 flex-1 px-3.5 py-3 hover:bg-paper-2"
                >
                  <span className="block truncate text-base font-semibold leading-5">
                    {list.name}
                  </span>
                  <span className="mt-0.5 block truncate text-[13px] leading-[18px] text-muted">
                    {detail}
                    {" · "}
                    {formatDistanceToNow(list.updatedAt, { addSuffix: true })}
                  </span>
                </Link>
                <button
                  type="button"
                  aria-label={`Delete ${list.name}`}
                  className="mr-1 flex size-11 items-center justify-center rounded-md hover:bg-paper-2"
                  onClick={() => setDeleting(list)}
                >
                  <TrashIcon size={18} />
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="px-1 text-sm text-muted">No shot lists yet.</p>
      )}
      {deleting ? (
        <ConfirmBox
          title="Delete this shot list?"
          body="The shots are removed. A clip you already made from them stays."
          onKeep={() => setDeleting(null)}
          onConfirm={() => {
            const draft = useClipDraft.getState().draft;
            const kept = new Set((draft?.shots ?? []).map((shot) => shot.frameId));
            for (const shot of deleting.shots) {
              if (shot.frameId && !kept.has(shot.frameId)) void deleteBlob(shot.frameId);
            }
            if (deleting.videoRefId && deleting.videoRefId !== draft?.videoRefId) {
              void deleteBlob(deleting.videoRefId);
            }
            saveShotLists(loadShotLists().filter((item) => item.id !== deleting.id));
            setDeleting(null);
          }}
        />
      ) : null}
    </>
  );
}
