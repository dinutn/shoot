type Listener = () => void;

const listeners = new Set<Listener>();
let installed = false;

function nudgePaint() {
  const shell = document.querySelector("[data-shell]");
  if (shell instanceof HTMLElement) void shell.offsetHeight;
}

function emit() {
  nudgePaint();
  for (const listener of listeners) listener();
}

function install() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  const wake = () => {
    if (document.visibilityState === "hidden") return;
    emit();
  };
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("pageshow", () => emit());
  window.addEventListener("focus", () => emit());
}

export function onResume(listener: Listener): () => void {
  install();
  listeners.add(listener);
  return () => listeners.delete(listener);
}
