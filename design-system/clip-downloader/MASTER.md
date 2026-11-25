# Design System Master File — Clip Downloader

> Generated and refined with `nextlevelbuilder/ui-ux-pro-max-skill` rules, motion tokens, and pre-delivery accessibility checklist, harmonized with Clip Downloader's Obsidian & Indigo brand identity.

---

**Project:** Clip Downloader (Windows Desktop + Android Mobile)
**Category:** Native Cross-Platform Media Utility & Product Launch
**Design Dials:** Variance 7/10 (Modern Editorial) | Motion 7/10 (Choreographed, GPU-composited) | Density 4/10 (Spacious, Scannable)

---

## Global Rules

### Color Palette (60-30-10 Obsidian & Indigo System)

| Role | Hex | CSS Variable | Contrast vs Canvas |
|------|-----|--------------|--------------------|
| Canvas / Background | `#090A0F` | `--color-background` | — |
| Surface (Card) | `#111420` | `--color-card` | Δ < 10% |
| Surface Raised | `#171B2B` | `--color-surface-raised` | Δ < 12% |
| Foreground (Primary Text) | `#F5F7FA` | `--color-foreground` | 18.2:1 |
| Secondary Body Text | `#B0B8CC` | `--color-muted-foreground` | 9.4:1 |
| Quiet Metadata Text | `#949EB6` | `--color-subtle-foreground` | 6.6:1 (WCAG AA+) |
| Primary Brand Accent | `#6C52E8` | `--color-primary` | Focused 10% budget |
| Primary Accent Hover | `#7D65F0` | `--color-primary-hover` | — |
| Native App Accent | `#635BFF` | `--color-app-accent` | Matches Windows v2 & Android M3 |
| Semantic Success | `#34D399` | `--color-success` | Paired with text label |
| Semantic Warning | `#F59E0B` | `--color-warning` | Paired with text label |
| Hairline Border | `rgba(255,255,255,0.09)` | `--color-border` | — |
| Focus Ring | `#9A89F4` | `--color-ring` | 2px solid, 2px offset |

### Typography (2+1 Rule)

- **Display / Headings:** `Bricolage Grotesque` (500, 600, 700), tight negative tracking (`-0.025em` to `-0.03em`), `text-wrap: balance`
- **Body Prose:** `Plus Jakarta Sans` (400, 500, 600, 700), 15px–16px base, `1.6` line-height
- **Data / Telemetry / Paths:** `JetBrains Mono` (400, 500, 600) with `font-variant-numeric: tabular-nums`

### Spacing Scale (4/8px Rhythm)

| Token | Value | Usage |
|-------|-------|-------|
| `--space-xs` | `4px` | Micro gaps |
| `--space-sm` | `8px` | Inline icon gaps |
| `--space-md` | `16px` | Control & compact card padding |
| `--space-lg` | `24px` | Standard card & grid gaps |
| `--space-xl` | `32px` | Featured card padding |
| `--space-2xl` | `48px` | Subsection spacing |
| `--space-3xl` | `88px` | Desktop section rhythm |

### Motion Tokens (GPU-Composited Only)

| Token | Value | Usage |
|-------|-------|-------|
| `--motion-fast` | `160ms` | Button hover, focus rings, chip selection |
| `--motion-base` | `260ms` | Tab transitions, spotlight sheen, card micro-lift |
| `--motion-slow` | `440ms` | Scroll reveals, hero entrance choreography |
| `--ease-out-expo` | `cubic-bezier(0.16, 1, 0.3, 1)` | Primary settling curve |
| `--ease-spring` | `cubic-bezier(0.22, 1, 0.36, 1)` | Subtle elevation & modal entrance |

- Only animate compositor properties (`transform`, `opacity`).
- Zero-latency DOM availability: fallback ensures no content stays invisible without JS.
- Full `@media (prefers-reduced-motion: reduce)` override renders final states immediately.

---

## Pre-Delivery Accessibility & Polish Checklist

- [x] Zero emojis used as icons — consistent inline SVG icons (`1.6px–1.75px` stroke) with `aria-hidden="true"`
- [x] `cursor: pointer` on all interactive controls (`button`, `summary`, `select`, links)
- [x] Smooth hover & active states (`160–260ms`) without layout shift
- [x] WCAG AA contrast >= 4.5:1 across all readable body and metadata copy
- [x] Visible `focus-visible` rings (`2px solid #9A89F4`, `2px` offset) and modal focus return
- [x] `prefers-reduced-motion: reduce` disables reveals, parallax, shimmer, and magnetic pull
- [x] Responsive across 390px, 768px, 1024px, and 1440px with zero horizontal overflow
- [x] Strict 3-zone Top Bar Contract & <= 15% mobile sticky height cap
- [x] Authentic Dark & Light UI themes showcased for both Windows Desktop v2 and Android Material 3
