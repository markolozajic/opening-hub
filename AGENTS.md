# Opening Hub — Agent Guide

## Project
Chess opening repertoire manager — fully **client-side SPA** (no server). Built with **Svelte 5** (runes), **Vite 8**, **TypeScript**, **Dexie.js** (IndexedDB), **chess.js**.

## Quick Commands
| Command | Action |
|---------|--------|
| `npm run dev` | Start dev server |
| `npm test` | Run all vitest tests |
| `npm run check` | Type-check (svelte-check + tsc) |
| `npm run build` | Prod build → `dist/` |

## Key Directories
- `src/lib/components/` — 21 Svelte components (ChessBoard, MoveList, PositionEditor, NameAmbiguityDialog, etc.)
- `src/lib/db/` — IndexedDB schema (`schema.ts`), CRUD store (`positionStore.svelte.ts`)
- `src/lib/state/` — Reactive state: `navigation.svelte.ts`, `comfort.svelte.ts`, `labels.svelte.ts`, `preparation.svelte.ts`, `namePropagation.svelte.ts`
- `src/lib/chess/` — Board rendering & chess.js wrappers
- `src/lib/utils/` — FEN/PGN helpers, name derivation (`nameUtils.ts`), position queries, utilities
- `src/tests/` — 10 files (9 vitest suites + shared helpers)

## Data Model
Single `positions` table keyed by `[repertoire+fen]` (repertoire = `'white' | 'black'`). Each `Position` has `moves: Record<string, MoveEdge>` mapping SAN → target FEN. No server, no auth.

## Architecture
```
App.svelte (currentPanel switches views)
  ├── NavBar (repertoire tabs, back/forward)
  ├── ChessBoard (SVG, click/drag)
  ├── MoveList (sidebar, drag-reorder, labels)
  └── Panels: PositionDisplay | PositionEditor | SearchView | ImportPanel | ExportPanel | CleanupPanel | IssuesPanel | PreparationPanel
```
- **Panel routing**: `currentPanel` state (no URL router)
- **Navigation**: `nav` object with back/forward stacks + tree fallback
- **Comfort propagation**: leaves → root (worst wins, filtered by main-line on our turn)
- **Label propagation**: root → leaves (BFS, dominance rules: main > alternative, avoid > all)
- **Title propagation**: `namePropagation.svelte.ts` derives titles root → leaves (`deriveChildName`). Renaming a position retitles every reachable descendant; a single derived title overwrites silently, while multiple move orders deriving different titles queue an ambiguity prompt (`NameAmbiguityDialog`) offering each derived title, the current title, and a custom name. The dialog shows a mini board and move path for the disputed position, stays open across sequential questions, and only closes when propagation finishes or the user cancels. Chosen titles become the base for their subtree. Marker edits use the same engine and include quality markers in titles on both colors. All changes are staged and committed atomically; cancelling discards the whole operation. The former `autoNamed` flag is removed; legacy values are stripped on init/import. Adding a move to an existing position still never prompts.
- **Auto-transposition**: detected on addMove, must be confirmed/dismissed
- **Preparation (player filter)**: `PreparationRecord` stored in Dexie `preparation` table keyed by `[repertoire+player]`, each containing `taggedFens: string[]`. `tagPosition()` tags a FEN for a player along with all non-`everybody` ancestors on `nav.currentPath`. `untagPosition()` cascades to all descendants. `getOpponentsAt()` returns `{ name, certain }[]` — `certain: true` for direct tags or positions on the path to a tagged position (fen is ancestor of a taggedFen); `certain: false` for positions reachable without opponent deviation at any turn-role position along the path; not shown if the opponent deviated (opponent has tagged children at a turn-role position but the actual move isn't one of them). The path is built from `nav.currentPath` (the user's actual navigation) rather than `getAncestors` to avoid transposition false positives. All players taggable at any position. "Played by: everybody" hardcoded at root and after first player move, controlled by `isEverybodyPly()`. `nextSansForPath()` handles player filter narrowing — null = show all, [] = outside repertoire, SANs = show only those.

## Testing
Vitest + jsdom, `vi.mock()` for isolation, `fake-indexeddb` for store tests. Factories in `tests/helpers.ts`.

## Conventions
- Svelte 5 runes (`$state`, `$derived`, `$effect`, `$props`) everywhere
- No comments in code
- `toPlain()` for JSON-safe deep clone
- `$state` cache mirrors IndexedDB for reads
- No eslint/prettier config — match existing style

After each edit, make sure that README.md and AGENTS.md is updated accordingly, if necessary.
