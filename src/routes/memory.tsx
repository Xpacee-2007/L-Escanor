import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowLeft, Brain, Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { SolarEclipseLogo } from "@/components/solar-eclipse-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import {
  addMemory,
  deleteMemory,
  readMemories,
  updateMemory,
  type EscanorMemory,
  type MemoryCategory,
} from "@/lib/l-escanor-memory";

export const Route = createFileRoute("/memory")({
  component: MemoryPage,
});

const categories: MemoryCategory[] = ["preference", "project", "fact", "instruction", "other"];

function MemoryPage() {
  const [memories, setMemories] = useState<EscanorMemory[]>([]);
  const [content, setContent] = useState("");
  const [category, setCategory] = useState<MemoryCategory>("other");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  useEffect(() => {
    setMemories(readMemories());
  }, []);

  const refresh = () => setMemories(readMemories());

  const resetForm = () => {
    setContent("");
    setCategory("other");
    setEditingId(null);
  };

  const handleSave = () => {
    if (!content.trim()) {
      toast.error("Enter memory content first.");
      return;
    }

    if (content.trim().length > 1000) {
      toast.error("Memory cannot exceed 1000 characters.");
      return;
    }

    if (editingId) {
      const updated = updateMemory(editingId, { content, category });

      if (!updated) {
        toast.error("Update failed. Check for duplicate content.");
        return;
      }

      toast.success("Memory updated.");
    } else {
      const added = addMemory(content, category);

      if (!added) {
        toast.error("Could not add memory. Storage may be full.");
        return;
      }

      if (added.content !== content.trim()) {
        toast.info("This memory already exists.");
        return;
      }

      toast.success("Memory saved.");
    }

    refresh();
    resetForm();
  };

  const handleEdit = (memory: EscanorMemory) => {
    setEditingId(memory.id);
    setContent(memory.content);
    setCategory(memory.category);
  };

  const handleDelete = (id: string) => {
    if (!window.confirm("Delete this saved memory?")) return;

    if (!deleteMemory(id)) {
      toast.error("Could not delete memory.");
      return;
    }

    refresh();

    if (editingId === id) resetForm();

    toast.success("Memory deleted.");
  };

  const filteredMemories = memories.filter((memory) => {
    const query = search.toLowerCase().trim();

    return memory.content.toLowerCase().includes(query) || memory.category.includes(query);
  });

  return (
    <main className="solar-surface min-h-dvh px-4 py-6 text-foreground md:px-8 md:py-10">
      <div className="mx-auto max-w-5xl space-y-8">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-6">
          <div className="flex items-start gap-4">
            <SolarEclipseLogo variant="symbol" size="md" animated={false} className="mt-1" />
            <div>
              <p className="text-xs font-bold tracking-[0.22em] text-solar-deep dark:text-solar">
                SOLAR SOVEREIGN · MEMORY VAULT
              </p>
              <h1 className="mt-1.5 flex items-center gap-3 font-display text-3xl font-extrabold">
                <Brain className="size-7 text-solar-deep dark:text-solar" />
                Memory Vault
              </h1>
              <p className="mt-1.5 text-sm text-muted-foreground">
                Manage the information L-Escanor can recall during conversations.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <ThemeToggle compact />
            <Button asChild variant="outline">
              <Link to="/">
                <ArrowLeft className="mr-2 size-4" />
                Return to chat
              </Link>
            </Button>
          </div>
        </header>

        <section className="solar-card rounded-xl p-5">
          <div className="mb-5 flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-bold">
                {editingId ? "Edit memory" : "Create memory"}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Memories are stored locally in this browser.
              </p>
            </div>

            {editingId && (
              <Button variant="ghost" size="icon" aria-label="Cancel editing" onClick={resetForm}>
                <X className="size-4" />
              </Button>
            )}
          </div>

          <label htmlFor="memory-content-input" className="mb-1.5 block text-xs font-semibold">
            Memory content
          </label>
          <textarea
            id="memory-content-input"
            value={content}
            onChange={(event) => setContent(event.target.value)}
            placeholder="Example: My project is L-Escanor, an AI orchestration system..."
            maxLength={1000}
            rows={4}
            className="w-full resize-y rounded-lg border border-input bg-background p-3 text-sm outline-none focus:ring-2 focus:ring-ring"
          />

          <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-muted-foreground">{content.length}/1000 characters</span>

            <div className="flex items-center gap-2">
              <label
                htmlFor="memory-category-select"
                className="text-xs font-semibold text-muted-foreground"
              >
                Category
              </label>
              <select
                id="memory-category-select"
                value={category}
                onChange={(event) => setCategory(event.target.value as MemoryCategory)}
                className="rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
              >
                {categories.map((item) => (
                  <option key={item} value={item}>
                    {item.charAt(0).toUpperCase() + item.slice(1)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mt-4 flex gap-2">
            <Button variant="solar" onClick={handleSave}>
              <Plus className="mr-2 size-4" />
              {editingId ? "Save changes" : "Save memory"}
            </Button>

            {editingId && (
              <Button variant="outline" onClick={resetForm}>
                Cancel
              </Button>
            )}
          </div>
        </section>

        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-bold">Saved memories ({memories.length})</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Up to 500 memories can be stored in this browser.
              </p>
            </div>

            <div className="w-full sm:w-64">
              <label htmlFor="memory-search-input" className="sr-only">
                Search memories
              </label>
              <input
                id="memory-search-input"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search memories..."
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
          </div>

          {filteredMemories.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-card/50 p-10 text-center">
              <Brain className="mx-auto size-10 text-muted-foreground" />
              <p className="mt-3 font-semibold">No memories found</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Add a memory above to begin building your Memory Vault.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredMemories.map((memory) => (
                <article
                  key={memory.id}
                  className="solar-card flex flex-wrap items-start justify-between gap-4 rounded-xl p-4"
                >
                  <div className="min-w-0 flex-1">
                    <span className="inline-block rounded-full border border-solar/30 bg-muted px-3 py-1 text-xs font-semibold text-solar-deep dark:text-solar">
                      {memory.category}
                    </span>

                    <p className="mt-3 whitespace-pre-wrap break-words text-sm">{memory.content}</p>

                    <p className="mt-3 text-xs text-muted-foreground">
                      Updated: {new Date(memory.updatedAt).toLocaleString()}
                    </p>
                  </div>

                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="icon"
                      aria-label="Edit memory"
                      onClick={() => handleEdit(memory)}
                    >
                      <Pencil className="size-4" />
                    </Button>

                    <Button
                      variant="destructive"
                      size="icon"
                      aria-label="Delete memory"
                      onClick={() => handleDelete(memory.id)}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        <p className="text-center text-xs text-muted-foreground">
          Memory is browser-local. Clearing browser storage can erase saved memories. No cloud
          synchronization is implemented.
        </p>
      </div>
    </main>
  );
}
