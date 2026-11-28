import { useId } from "react";
import { cn } from "@/lib/utils";

export type SolarEclipseLogoVariant = "full" | "symbol" | "icon";
export type SolarEclipseLogoSize = "xs" | "sm" | "md" | "lg" | "xl";

export type SolarEclipseLogoProps = {
  variant?: SolarEclipseLogoVariant;
  size?: SolarEclipseLogoSize;
  animated?: boolean;
  decorative?: boolean;
  className?: string;
};

const EMBLEM_SIZES: Record<SolarEclipseLogoSize, number> = {
  xs: 20,
  sm: 28,
  md: 40,
  lg: 64,
  xl: 112,
};

function EclipseSvgMark({
  variant,
  pixelSize,
  animated,
  decorative,
  className,
}: {
  variant: SolarEclipseLogoVariant;
  pixelSize: number;
  animated: boolean;
  decorative: boolean;
  className?: string | undefined;
}) {
  const uid = useId().replace(/:/g, "");
  const coronaGradId = `eclipse-corona-${uid}`;
  const ringGradId = `eclipse-ring-${uid}`;
  const coreGradId = `eclipse-core-${uid}`;
  const isCompact = variant === "icon";

  return (
    <svg
      width={pixelSize}
      height={pixelSize}
      viewBox="0 0 64 64"
      fill="none"
      role={decorative ? undefined : "img"}
      aria-hidden={decorative ? true : undefined}
      aria-label={decorative ? undefined : "L-Escanor Solar Eclipse emblem"}
      className={cn("shrink-0 select-none", className)}
    >
      <defs>
        <radialGradient id={coronaGradId} cx="50%" cy="50%" r="50%">
          <stop offset="42%" stopColor="var(--solar)" stopOpacity="0.92" />
          <stop offset="72%" stopColor="var(--solar-deep)" stopOpacity="0.32" />
          <stop offset="100%" stopColor="var(--solar-deep)" stopOpacity="0" />
        </radialGradient>
        <linearGradient
          id={ringGradId}
          x1="10"
          y1="10"
          x2="54"
          y2="54"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="oklch(0.92 0.12 88)" />
          <stop offset="48%" stopColor="var(--solar)" />
          <stop offset="100%" stopColor="var(--solar-deep)" />
        </linearGradient>
        <radialGradient id={coreGradId} cx="44%" cy="46%" r="54%">
          <stop offset="0%" stopColor="oklch(0.18 0.014 60)" />
          <stop offset="100%" stopColor="oklch(0.08 0.008 60)" />
        </radialGradient>
      </defs>

      {/* Outer solar corona */}
      <circle cx="32" cy="32" r={isCompact ? 26 : 28} fill={`url(#${coronaGradId})`} />

      {/* Precision orbital ring & geometric rays */}
      {!isCompact && (
        <g className={animated ? "eclipse-orbit" : undefined}>
          <circle
            cx="32"
            cy="32"
            r="26"
            stroke={`url(#${ringGradId})`}
            strokeOpacity="0.45"
            strokeWidth="0.9"
            strokeDasharray="3 4"
          />
          {/* Diagonal geometric flare ticks */}
          <path
            d="M15 15 L18.5 18.5 M49 15 L45.5 18.5 M15 49 L18.5 45.5 M49 49 L45.5 45.5"
            stroke={`url(#${ringGradId})`}
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeOpacity="0.7"
          />
        </g>
      )}

      {/* Cardinal architectural solar spikes */}
      <path
        d={
          isCompact
            ? "M32 4 L34 11 L32 13 L30 11 Z M32 60 L34 53 L32 51 L30 53 Z M4 32 L11 30 L13 32 L11 34 Z M60 32 L53 30 L51 32 L53 34 Z"
            : "M32 3 L34.2 12.2 L32 14.5 L29.8 12.2 Z M32 61 L34.2 51.8 L32 49.5 L29.8 51.8 Z M3 32 L12.2 29.8 L14.5 32 L12.2 34.2 Z M61 32 L51.8 29.8 L49.5 32 L51.8 34.2 Z"
        }
        fill={`url(#${ringGradId})`}
      />

      {/* Luminous corona annulus */}
      <circle
        cx="32"
        cy="32"
        r={isCompact ? 17 : 16.5}
        stroke={`url(#${ringGradId})`}
        strokeWidth={isCompact ? 2.6 : 2.2}
      />

      {/* Inner warm crescent highlight */}
      <path
        d="M35.5 16.2 A16 16 0 0 1 46.8 38.2"
        stroke="oklch(0.95 0.11 88)"
        strokeWidth={isCompact ? 1.8 : 1.5}
        strokeLinecap="round"
        strokeOpacity="0.88"
      />

      {/* Obsidian eclipse occulting disc */}
      <circle
        cx={isCompact ? 30.2 : 30.4}
        cy="32"
        r={isCompact ? 13.6 : 13.8}
        fill={`url(#${coreGradId})`}
        stroke={`url(#${ringGradId})`}
        strokeOpacity="0.35"
        strokeWidth="0.75"
      />

      {/* Diamond-ring solar flare bead */}
      <circle cx="44.8" cy="23.2" r={isCompact ? 2.2 : 1.9} fill="oklch(0.96 0.12 88)" />
    </svg>
  );
}

/**
 * Original geometric Solar Eclipse emblem for L-Escanor (Solar Sovereign).
 * Supports full lockup, standalone symbol, and compact application icon variants.
 */
export function SolarEclipseLogo({
  variant = "full",
  size = variant === "full" ? "md" : variant === "symbol" ? "xl" : "sm",
  animated = variant === "symbol",
  decorative = false,
  className,
}: SolarEclipseLogoProps) {
  const pixelSize = EMBLEM_SIZES[size];

  if (variant === "symbol" || variant === "icon") {
    return (
      <EclipseSvgMark
        variant={variant}
        pixelSize={pixelSize}
        animated={animated}
        decorative={decorative}
        className={className}
      />
    );
  }

  return (
    <div className={cn("inline-flex items-center gap-3 select-none", className)}>
      <EclipseSvgMark
        variant="symbol"
        pixelSize={pixelSize}
        animated={animated}
        decorative={true}
      />
      <div className="min-w-0 leading-none">
        <p className="font-display text-lg font-extrabold tracking-[0.12em] text-foreground md:text-xl">
          L-ESCANOR
        </p>
        <p className="mt-1 text-[10px] font-bold tracking-[0.24em] text-solar-deep dark:text-solar">
          SOLAR SOVEREIGN
        </p>
      </div>
    </div>
  );
}
