import { Link } from "@tanstack/react-router";
import {
  Activity,
  Brain,
  Check,
  Cpu,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";

import { SolarEclipseLogo } from "@/components/solar-eclipse-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { EscanorThread } from "@/lib/l-escanor-types";

export function EscanorSidebar({
  activeId,
  threads,
  onNew,
  onDelete,
  onRename,
  onNavigate,
}: {
  activeId: string;
  threads: EscanorThread[];
  onNew: () => void;
  onDelete: (id: string) => void;
  onRename?: (id: string, title: string) => void;
  onNavigate?: () => void;
}) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<EscanorThread | null>(null);

  const sortedThreads = [...threads].sort((a, b) => b.updatedAt - a.updatedAt);

  const beginRename = (thread: EscanorThread) => {
    setRenamingId(thread.id);
    setRenameDraft(thread.title);
  };

  const commitRename = () => {
    if (!renamingId || !onRename) {
      setRenamingId(null);
      return;
    }
    const cleaned = renameDraft.trim();
    if (cleaned) {
      onRename(renamingId, cleaned.slice(0, 80));
    }
    setRenamingId(null);
  };

  return (
    <aside
      aria-label="Primary sidebar"
      className="flex h-full min-h-0 w-full flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground"
    >
      <div className="flex h-20 items-center gap-3 border-b border-sidebar-border px-5">
        <SolarEclipseLogo variant="full" size="md" animated={false} />
      </div>

      <nav aria-label="Workspace navigation" className="space-y-2 p-4">
        <Button onClick={onNew} className="w-full justify-start font-semibold" variant="solar">
          <Plus className="size-4" /> New decree
        </Button>
        <div className="grid grid-cols-1 gap-1.5 pt-1">
          <Button
            asChild
            variant="ghost"
            className="w-full justify-start bg-sidebar-accent/70 text-sidebar-accent-foreground hover:bg-sidebar-accent"
          >
            <Link to="/chat/$threadId" params={{ threadId: activeId }} onClick={onNavigate}>
              <MessageSquare className="mr-2 size-4 text-solar-deep dark:text-solar" />
              Command Chat
            </Link>
          </Button>
          <Button
            asChild
            variant="ghost"
            className="w-full justify-start text-sidebar-foreground/85 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
          >
            <Link to="/models" onClick={onNavigate}>
              <Cpu className="mr-2 size-4 text-solar-deep dark:text-solar" />
              Model Hub
            </Link>
          </Button>
          <Button
            asChild
            variant="ghost"
            className="w-full justify-start text-sidebar-foreground/85 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
          >
            <Link to="/monitor" onClick={onNavigate}>
              <ShieldCheck className="mr-2 size-4 text-solar-deep dark:text-solar" />
              System Monitor
            </Link>
          </Button>
          <Button
            asChild
            variant="ghost"
            className="w-full justify-start text-sidebar-foreground/85 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
          >
            <Link to="/performance" onClick={onNavigate}>
              <Activity className="mr-2 size-4 text-solar-deep dark:text-solar" />
              Token Analytics
            </Link>
          </Button>
          <Button
            asChild
            variant="ghost"
            className="w-full justify-start text-sidebar-foreground/85 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
          >
            <Link to="/memory" onClick={onNavigate}>
              <Brain className="mr-2 size-4 text-solar-deep dark:text-solar" />
              Memory Vault
            </Link>
          </Button>
        </div>
      </nav>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        <p className="px-2 pb-2 text-[10px] font-bold tracking-[0.2em] text-sidebar-muted">
          YOUR AUDIENCES
        </p>
        <div className="space-y-1">
          {sortedThreads.map((thread) => {
            const isActive = thread.id === activeId;
            const isRenaming = renamingId === thread.id;

            if (isRenaming) {
              return (
                <div
                  key={thread.id}
                  className="flex items-center gap-1 rounded-lg border border-solar/40 bg-sidebar-accent px-2 py-1.5"
                >
                  <input
                    aria-label="Rename conversation title"
                    value={renameDraft}
                    onChange={(event) => setRenameDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") commitRename();
                      if (event.key === "Escape") setRenamingId(null);
                    }}
                    autoFocus
                    maxLength={80}
                    className="min-w-0 flex-1 rounded bg-background px-2 py-1 text-xs text-foreground outline-none focus:ring-1 focus:ring-ring"
                  />
                  <Button
                    type="button"
                    aria-label="Save title"
                    variant="ghost"
                    size="icon-sm"
                    onClick={commitRename}
                    className="size-7"
                  >
                    <Check className="size-3.5" />
                  </Button>
                  <Button
                    type="button"
                    aria-label="Cancel rename"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => setRenamingId(null)}
                    className="size-7"
                  >
                    <X className="size-3.5" />
                  </Button>
                </div>
              );
            }

            return (
              <div
                key={thread.id}
                className={`group flex items-center rounded-lg transition-colors ${
                  isActive
                    ? "border border-solar/35 bg-sidebar-accent text-sidebar-accent-foreground"
                    : "border border-transparent text-sidebar-muted hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
                }`}
              >
                <Link
                  to="/chat/$threadId"
                  params={{ threadId: thread.id }}
                  onClick={onNavigate}
                  className="min-w-0 flex-1 px-3 py-2.5 text-sm font-medium"
                >
                  <span className="block truncate">{thread.title}</span>
                </Link>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      aria-label={`Options for ${thread.title}`}
                      variant="ghost"
                      size="icon"
                      className="mr-1 size-7 opacity-75 focus-visible:opacity-100 md:opacity-0 md:group-hover:opacity-100"
                    >
                      <MoreHorizontal className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {onRename && (
                      <DropdownMenuItem onClick={() => beginRename(thread)}>
                        <Pencil className="mr-2 size-3.5" /> Rename
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem
                      onClick={() => setDeleteTarget(thread)}
                      className="text-destructive focus:text-destructive"
                    >
                      <Trash2 className="mr-2 size-3.5" /> Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            );
          })}
        </div>
      </div>

      <div className="space-y-3 border-t border-sidebar-border p-4">
        <ThemeToggle />
        <p className="inline-flex items-center gap-2 text-xs text-sidebar-muted">
          <ShieldCheck className="size-3.5 shrink-0 text-solar-deep dark:text-solar" />
          <span>History remains in this browser</span>
        </p>
      </div>

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="font-display">Delete conversation?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently remove{" "}
              <span className="font-semibold text-foreground">
                {deleteTarget?.title ?? "this conversation"}
              </span>{" "}
              from browser storage.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (deleteTarget) {
                  onDelete(deleteTarget.id);
                  setDeleteTarget(null);
                }
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </aside>
  );
}
