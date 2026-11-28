import { Monitor, Moon, Sun } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useTheme, type ThemePreference } from "@/components/theme-provider";
import { cn } from "@/lib/utils";

const OPTIONS: Array<{
  value: ThemePreference;
  label: string;
  icon: typeof Sun;
}> = [
  { value: "dark", label: "Obsidian Dark", icon: Moon },
  { value: "light", label: "Pearl Ivory", icon: Sun },
  { value: "system", label: "System", icon: Monitor },
];

export function ThemeToggle({
  compact = false,
  className,
}: {
  compact?: boolean;
  className?: string;
}) {
  const { theme, resolvedTheme, setTheme, cycleTheme } = useTheme();

  if (compact) {
    const Icon = theme === "system" ? Monitor : resolvedTheme === "dark" ? Moon : Sun;
    const label =
      theme === "system"
        ? `Theme: System (${resolvedTheme === "dark" ? "Obsidian" : "Ivory"})`
        : theme === "dark"
          ? "Theme: Obsidian Dark"
          : "Theme: Pearl Ivory";

    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={cycleTheme}
        aria-label={`${label}. Click to switch theme`}
        title={label}
        data-testid="theme-toggle-compact"
        className={cn("gap-1.5 text-xs", className)}
      >
        <Icon className="size-3.5 text-solar-deep dark:text-solar" />
        <span className="hidden sm:inline">
          {theme === "dark" ? "Obsidian" : theme === "light" ? "Ivory" : "Auto"}
        </span>
      </Button>
    );
  }

  return (
    <div
      role="group"
      aria-label="Theme mode"
      data-testid="theme-toggle-group"
      className={cn(
        "grid grid-cols-3 gap-1 rounded-lg border border-border bg-muted/60 p-1",
        className,
      )}
    >
      {OPTIONS.map((option) => {
        const Icon = option.icon;
        const active = theme === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => setTheme(option.value)}
            className={cn(
              "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
              active
                ? "bg-card text-foreground shadow-sm ring-1 ring-solar/40"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon
              className={cn(
                "size-3.5",
                active ? "text-solar-deep dark:text-solar" : "text-muted-foreground",
              )}
            />
            <span>
              {option.value === "dark" ? "Dark" : option.value === "light" ? "Light" : "Auto"}
            </span>
          </button>
        );
      })}
    </div>
  );
}
