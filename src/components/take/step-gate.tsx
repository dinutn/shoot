import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { PageTitle } from "@/components/take/shell";
import { Button } from "@/components/ui/button";
import { currentShootId, useCurrentShoot, type Step } from "@/lib/take/current";
import { useStudio } from "@/lib/take/store";

const COPY: Record<Step, { title: string; body: string }> = {
  shoot: { title: "Prepare your shoot.", body: "Choose a model and a reference, then shoot." },
  edit: { title: "Review & refine.", body: "Your photos appear here after your first shoot." },
  post: {
    title: "Ready to share.",
    body: "Photos you pick in Edit get their caption and preview here.",
  },
};

/** Shoot, Edit and Post open the shoot you worked on last. With none yet, this starts one. */
export function StepGate({ step }: { step: Step }) {
  const navigate = useNavigate();
  const ready = useStudio((state) => state.ready);
  const posts = useStudio((state) => state.posts);
  const createPost = useStudio((state) => state.createPost);
  const remembered = useCurrentShoot((state) => state.id);
  const [busy, setBusy] = useState(false);
  const id = ready ? currentShootId(posts, remembered) : "";

  useEffect(() => {
    if (id)
      void navigate({
        to: "/posts/$postId",
        params: { postId: id },
        search: { step },
        replace: true,
      });
  }, [id, navigate, step]);

  if (!ready || id) return <p className="text-sm text-muted">Opening your shoot…</p>;
  return (
    <>
      <PageTitle title={COPY[step].title} lede={COPY[step].body} />
      <Button
        full
        className="md:w-auto"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void createPost()
            .then((postId) =>
              navigate({ to: "/posts/$postId", params: { postId }, search: { step: "shoot" } }),
            )
            .finally(() => setBusy(false));
        }}
      >
        Start your first shoot
      </Button>
    </>
  );
}
