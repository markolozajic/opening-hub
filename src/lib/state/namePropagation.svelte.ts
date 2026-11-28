import type { MoveMarker, Repertoire } from '../types';
import {
  getPosition, positionCache, applyPositionNames, applyMoveMarkerAndPositionNames,
} from '../db/positionStore.svelte';
import { deriveChildName } from '../utils/nameUtils';
import { findMoveNumber } from '../utils/positionQueries';
import { getTurn } from '../utils/fen';
import { STARTING_FEN } from '../constants';

export class NamePropagationCancelled extends Error {
  constructor() {
    super('Name propagation cancelled');
  }
}

type Answer = { name: string; known: Set<string> };
type BlockedInfo = { depth: number; options: string[] };

interface QueueItem {
  fen: string;
  name: string;
  path: string[];
  depth: number;
}

export const ambiguityState = $state<{
  open: boolean;
  answering: boolean;
  promptId: number;
  repertoire: Repertoire;
  fen: string;
  currentName?: string;
  candidates: string[];
}>({
  open: false,
  answering: false,
  promptId: 0,
  repertoire: 'white',
  fen: '',
  currentName: undefined,
  candidates: [],
});

let pendingResolve: ((value: string | null) => void) | null = null;

function askAmbiguity(
  repertoire: Repertoire,
  fen: string,
  currentName: string | undefined,
  candidates: string[],
): Promise<string | null> {
  return new Promise(resolve => {
    pendingResolve = resolve;
    ambiguityState.open = true;
    ambiguityState.answering = false;
    ambiguityState.promptId += 1;
    ambiguityState.repertoire = repertoire;
    ambiguityState.fen = fen;
    ambiguityState.currentName = currentName;
    ambiguityState.candidates = candidates;
  });
}

export function chooseAmbiguityName(name: string): void {
  if (!pendingResolve || ambiguityState.answering) return;
  const resolve = pendingResolve;
  pendingResolve = null;
  ambiguityState.answering = true;
  resolve(name);
}

export function cancelAmbiguity(): void {
  const resolve = pendingResolve;
  pendingResolve = null;
  ambiguityState.open = false;
  ambiguityState.answering = false;
  ambiguityState.candidates = [];
  resolve?.(null);
}

function endAmbiguity(): void {
  pendingResolve = null;
  ambiguityState.open = false;
  ambiguityState.answering = false;
  ambiguityState.candidates = [];
}

function buildIncomingParents(repertoire: Repertoire): Map<string, Set<string>> {
  const incoming = new Map<string, Set<string>>();
  const prefix = repertoire + '|';
  for (const [key, pos] of Object.entries(positionCache)) {
    if (!key.startsWith(prefix)) continue;
    for (const edge of Object.values(pos.moves)) {
      let parents = incoming.get(edge.toFen);
      if (!parents) {
        parents = new Set<string>();
        incoming.set(edge.toFen, parents);
      }
      parents.add(pos.fen);
    }
  }
  return incoming;
}

function buildDepths(repertoire: Repertoire): Map<string, number> {
  const depths = new Map<string, number>([[STARTING_FEN, 0]]);
  const queue: string[] = [STARTING_FEN];
  while (queue.length > 0) {
    const fen = queue.shift()!;
    const pos = getPosition(repertoire, fen);
    if (!pos) continue;
    const depth = depths.get(fen)!;
    for (const edge of Object.values(pos.moves)) {
      if (depths.has(edge.toFen)) continue;
      depths.set(edge.toFen, depth + 1);
      queue.push(edge.toFen);
    }
  }
  return depths;
}

function addBlocked(
  blocked: Map<string, BlockedInfo>,
  fen: string,
  depth: number,
  options: string[],
): void {
  const existing = blocked.get(fen);
  if (!existing) {
    blocked.set(fen, { depth, options: [...new Set(options)] });
    return;
  }
  const merged = new Set(existing.options);
  for (const option of options) merged.add(option);
  blocked.set(fen, {
    depth: Math.min(existing.depth, depth),
    options: [...merged],
  });
}

function traverse(
  repertoire: Repertoire,
  seedFen: string,
  seedName: string,
  answers: Map<string, Answer>,
  incoming: Map<string, Set<string>>,
  moveDepths: Map<string, number>,
): { names: Map<string, string>; blocked: Map<string, BlockedInfo> } {
  const names = new Map<string, string>([[seedFen, seedName]]);
  const candidates = new Map<string, Set<string>>();
  const distances = new Map<string, number>([[seedFen, 0]]);
  const blocked = new Map<string, BlockedInfo>();
  const expanded = new Set<string>();
  const queue: QueueItem[] = [{ fen: seedFen, name: seedName, path: [seedFen], depth: 0 }];

  while (queue.length > 0) {
    const item = queue.shift()!;
    if (blocked.has(item.fen)) continue;

    const expandedKey = item.fen + '\u0000' + item.name;
    if (expanded.has(expandedKey)) continue;
    expanded.add(expandedKey);

    const pos = getPosition(repertoire, item.fen);
    if (!pos) continue;

    const moveDepth = moveDepths.get(item.fen) ?? null;
    const turn = getTurn(item.fen);

    for (const [san, edge] of Object.entries(pos.moves)) {
      const toFen = edge.toFen;
      if (item.path.includes(toFen)) continue;

      const child = getPosition(repertoire, toFen);
      if (!child) continue;

      const candidate = deriveChildName(item.name, san, edge.marker, moveDepth, turn);
      let candidateSet = candidates.get(toFen);
      if (!candidateSet) {
        candidateSet = new Set<string>();
        candidates.set(toFen, candidateSet);
      }
      candidateSet.add(candidate);

      const childDepth = item.depth + 1;
      const knownDepth = distances.get(toFen);
      if (knownDepth === undefined || childDepth < knownDepth) {
        distances.set(toFen, childDepth);
      }
      const effectiveDepth = distances.get(toFen) ?? childDepth;

      const answer = answers.get(toFen);
      if (answer) {
        const hasNewCandidate = [...candidateSet].some(name => !answer.known.has(name));
        if (!hasNewCandidate) {
          names.set(toFen, answer.name);
          queue.push({ fen: toFen, name: answer.name, path: [...item.path, toFen], depth: effectiveDepth });
          continue;
        }
        answers.delete(toFen);
        const options = [...candidateSet];
        if (child.name && !options.includes(child.name)) options.push(child.name);
        if (!options.includes(answer.name)) options.push(answer.name);
        addBlocked(blocked, toFen, effectiveDepth, options);
        continue;
      }

      const distinct = [...candidateSet];
      const parentCount = incoming.get(toFen)?.size ?? 0;
      const currentTitle = child.name;
      const hasDerivedConflict = distinct.length > 1;
      const hasCurrentConflict = parentCount > 1 && !!currentTitle && !candidateSet.has(currentTitle);

      if (hasDerivedConflict || hasCurrentConflict) {
        const options = [...distinct];
        if (currentTitle && !options.includes(currentTitle)) options.push(currentTitle);
        addBlocked(blocked, toFen, effectiveDepth, options);
        continue;
      }

      const name = distinct[0];
      names.set(toFen, name);
      queue.push({ fen: toFen, name, path: [...item.path, toFen], depth: effectiveDepth });
    }
  }

  return { names, blocked };
}

async function computePropagatedNames(
  repertoire: Repertoire,
  seedFen: string,
  seedName: string,
): Promise<Map<string, string>> {
  const answers = new Map<string, Answer>();
  const incoming = buildIncomingParents(repertoire);
  const moveDepths = buildDepths(repertoire);

  while (true) {
    const { names, blocked } = traverse(repertoire, seedFen, seedName, answers, incoming, moveDepths);
    if (blocked.size === 0) return names;

    let chosenFen: string | null = null;
    let chosenInfo: BlockedInfo | null = null;
    for (const [fen, info] of blocked) {
      if (!chosenInfo || info.depth < chosenInfo.depth) {
        chosenFen = fen;
        chosenInfo = info;
      }
    }
    if (!chosenFen || !chosenInfo) return names;

    const currentName = getPosition(repertoire, chosenFen)?.name;
    const chosenName = await askAmbiguity(repertoire, chosenFen, currentName, chosenInfo.options);
    if (chosenName === null) throw new NamePropagationCancelled();

    answers.set(chosenFen, { name: chosenName, known: new Set(chosenInfo.options) });
  }
}

function toUpdates(
  repertoire: Repertoire,
  names: Map<string, string>,
): Map<string, string | undefined> {
  const updates = new Map<string, string | undefined>();
  for (const [fen, name] of names) {
    const pos = getPosition(repertoire, fen);
    if (pos && pos.name !== name) updates.set(fen, name);
  }
  return updates;
}

export async function renamePositionAndPropagate(
  repertoire: Repertoire,
  fen: string,
  newName: string | undefined,
): Promise<void> {
  if (!getPosition(repertoire, fen)) return;

  if (!newName) {
    await applyPositionNames(repertoire, new Map<string, string | undefined>([[fen, undefined]]));
    return;
  }

  try {
    const names = await computePropagatedNames(repertoire, fen, newName);
    await applyPositionNames(repertoire, toUpdates(repertoire, names));
  } finally {
    endAmbiguity();
  }
}

export async function setMoveMarkerAndPropagate(
  repertoire: Repertoire,
  fromFen: string,
  san: string,
  marker: MoveMarker | undefined,
): Promise<void> {
  const from = getPosition(repertoire, fromFen);
  const edge = from?.moves[san];
  if (!from || !edge) return;
  if (edge.marker === marker) return;

  const child = getPosition(repertoire, edge.toFen);
  const depth = findMoveNumber(repertoire, fromFen);
  const turn = getTurn(fromFen);
  const childName = deriveChildName(from.name, san, marker, depth, turn);

  let names = new Map<string, string>();
  try {
    if (child) {
      names = await computePropagatedNames(repertoire, edge.toFen, childName);
    }

    await applyMoveMarkerAndPositionNames(
      repertoire,
      fromFen,
      san,
      marker,
      toUpdates(repertoire, names),
    );
  } finally {
    endAmbiguity();
  }
}
