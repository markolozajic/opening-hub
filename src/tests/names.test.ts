import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { Chess } from 'chess.js';
import { normalizeFen } from '../lib/utils/fen';
import { deriveChildName } from '../lib/utils/nameUtils';
import { STARTING_FEN } from '../lib/constants';
import type { Repertoire } from '../lib/types';
import { db } from '../lib/db/schema';
import {
  initPositionStore, positionCache, addMove, getPosition, getOrCreatePosition, setPositionName,
} from '../lib/db/positionStore.svelte';
import {
  renamePositionAndPropagate, setMoveMarkerAndPropagate,
  ambiguityState, chooseAmbiguityName, cancelAmbiguity, NamePropagationCancelled,
} from '../lib/state/namePropagation.svelte';

function fenSeq(moves: string[]): string {
  const chess = new Chess();
  for (const m of moves) chess.move(m);
  return normalizeFen(chess.fen());
}

const ROOT = STARTING_FEN;
const A = fenSeq(['e4']);
const B = fenSeq(['e4', 'e5']);
const C = fenSeq(['e4', 'e5', 'Nf3']);

const B1 = fenSeq(['Nf3']);
const B2 = fenSeq(['Nf3', 'Nc6']);
const B3 = fenSeq(['Nf3', 'Nc6', 'e4']);
const P = fenSeq(['e4', 'e5', 'Nf3', 'Nc6']);
const P_CHILD = fenSeq(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']);

const D1 = fenSeq(['d4']);
const D2 = fenSeq(['d4', 'd5']);
const D3 = fenSeq(['d4', 'd5', 'c4']);
const Q = fenSeq(['d4', 'd5', 'c4', 'Nc6']);
const C1 = fenSeq(['c4']);
const C2 = fenSeq(['c4', 'Nc6']);
const C3 = fenSeq(['c4', 'Nc6', 'd4']);

const rep: Repertoire = 'white';

async function flush(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0));
}

async function buildTransposition(): Promise<void> {
  await addMove(rep, ROOT, 'e4', A);
  await addMove(rep, A, 'e5', B);
  await addMove(rep, B, 'Nf3', C);
  await addMove(rep, C, 'Nc6', P);
  await addMove(rep, P, 'Bc4', P_CHILD);

  await addMove(rep, ROOT, 'Nf3', B1);
  await addMove(rep, B1, 'Nc6', B2);
  await addMove(rep, B2, 'e4', B3);
  await addMove(rep, B3, 'e5', P);
}

async function buildTwoTranspositions(): Promise<void> {
  await buildTransposition();

  await addMove(rep, ROOT, 'd4', D1);
  await addMove(rep, D1, 'd5', D2);
  await addMove(rep, D2, 'c4', D3);
  await addMove(rep, D3, 'Nc6', Q);

  await addMove(rep, ROOT, 'c4', C1);
  await addMove(rep, C1, 'Nc6', C2);
  await addMove(rep, C2, 'd4', C3);
  await addMove(rep, C3, 'd5', Q);
}

beforeEach(async () => {
  if (ambiguityState.open) cancelAmbiguity();
  for (const key of Object.keys(positionCache)) {
    delete positionCache[key];
  }
  await db.positions.clear();
  await initPositionStore();
});

describe('renamePositionAndPropagate', () => {
  it('renames single-chain descendants, including manual titles', async () => {
    await addMove(rep, ROOT, 'e4', A);
    await addMove(rep, A, 'e5', B);
    await setPositionName(rep, B, 'My Line');
    await addMove(rep, B, 'Nf3', C);

    await renamePositionAndPropagate(rep, A, "King's Pawn");

    expect(getPosition(rep, A)?.name).toBe("King's Pawn");
    expect(getPosition(rep, B)?.name).toBe("King's Pawn, 1...e5");
    expect(getPosition(rep, C)?.name).toBe("King's Pawn, 1...e5 2. Nf3");
  });

  it('only clears the origin title when the new name is empty', async () => {
    await addMove(rep, ROOT, 'e4', A);
    await addMove(rep, A, 'e5', B);

    await renamePositionAndPropagate(rep, A, undefined);

    expect(getPosition(rep, A)?.name).toBeUndefined();
    expect(getPosition(rep, B)?.name).toBe('1. e4 e5');
  });

  it('asks about ambiguous descendants and applies the chosen title downstream', async () => {
    await buildTransposition();
    const pathOne = 'Start, 1. e4 e5 2. Nf3 Nc6';
    const pathTwo = 'Start, 1. Nf3 Nc6 2. e4 e5';
    const oldTitle = getPosition(rep, P)?.name;

    const operation = renamePositionAndPropagate(rep, ROOT, 'Start');
    await flush();

    expect(ambiguityState.open).toBe(true);
    expect(ambiguityState.fen).toBe(P);
    expect(ambiguityState.candidates).toContain(pathOne);
    expect(ambiguityState.candidates).toContain(pathTwo);
    expect(ambiguityState.candidates).toContain(oldTitle);

    chooseAmbiguityName(pathTwo);
    await operation;

    expect(getPosition(rep, P)?.name).toBe(pathTwo);
    expect(getPosition(rep, P_CHILD)?.name).toBe(`${pathTwo} 3. Bc4`);
    expect(getPosition(rep, A)?.name).toBe('Start, 1. e4');
    expect(getPosition(rep, B1)?.name).toBe('Start, 1. Nf3');
  });

  it('keeps the dialog open across sequential ambiguity prompts', async () => {
    await buildTwoTranspositions();

    const operation = renamePositionAndPropagate(rep, ROOT, 'Start');
    await flush();
    expect(ambiguityState.open).toBe(true);

    const firstFen = ambiguityState.fen;
    const firstChoice = ambiguityState.candidates[0];
    chooseAmbiguityName(firstChoice);
    await flush();

    expect(ambiguityState.open).toBe(true);
    expect(ambiguityState.fen).not.toBe(firstFen);

    const secondFen = ambiguityState.fen;
    const secondChoice = ambiguityState.candidates[0];
    chooseAmbiguityName(secondChoice);
    await operation;

    expect(ambiguityState.open).toBe(false);
    expect(getPosition(rep, firstFen)?.name).toBe(firstChoice);
    expect(getPosition(rep, secondFen)?.name).toBe(secondChoice);
  });

  it('discards every change when the ambiguity prompt is cancelled', async () => {
    await buildTransposition();

    const originalRoot = getPosition(rep, ROOT)?.name;
    const originalA = getPosition(rep, A)?.name;
    const originalP = getPosition(rep, P)?.name;

    const operation = renamePositionAndPropagate(rep, ROOT, 'Start');
    await flush();
    expect(ambiguityState.open).toBe(true);
    cancelAmbiguity();

    await expect(operation).rejects.toBeInstanceOf(NamePropagationCancelled);
    expect(getPosition(rep, ROOT)?.name).toBe(originalRoot);
    expect(getPosition(rep, A)?.name).toBe(originalA);
    expect(getPosition(rep, P)?.name).toBe(originalP);
  });

  it('terminates when the move graph contains a cycle', async () => {
    const a = await getOrCreatePosition(rep, A);
    await getOrCreatePosition(rep, B);
    await getOrCreatePosition(rep, C);
    a.moves['e5'] = { toFen: B };
    getPosition(rep, B)!.moves['Nf3'] = { toFen: C };
    getPosition(rep, C)!.moves['Nc6'] = { toFen: A };

    await renamePositionAndPropagate(rep, A, 'Loop');

    expect(getPosition(rep, A)?.name).toBe('Loop');
    expect(getPosition(rep, B)?.name).toBe('Loop, e5');
    expect(getPosition(rep, C)?.name).toBe('Loop, e5 Nf3');
  });
});

describe('setMoveMarkerAndPropagate', () => {
  async function buildLine(): Promise<void> {
    await addMove(rep, ROOT, 'e4', A);
    await addMove(rep, A, 'e5', B);
    await addMove(rep, B, 'Nf3', C);
  }

  it('adds and removes a marker on an opponent move', async () => {
    await buildLine();

    await setMoveMarkerAndPropagate(rep, A, 'e5', '?');
    expect(getPosition(rep, B)?.name).toBe('1. e4 e5?');
    expect(getPosition(rep, C)?.name).toBe('1. e4 e5? 2. Nf3');

    await setMoveMarkerAndPropagate(rep, A, 'e5', undefined);
    expect(getPosition(rep, B)?.name).toBe('1. e4 e5');
    expect(getPosition(rep, C)?.name).toBe('1. e4 e5 2. Nf3');
  });

  it('updates only the child and downstream titles for our move', async () => {
    await buildLine();

    await setMoveMarkerAndPropagate(rep, B, 'Nf3', '!');

    expect(getPosition(rep, B)?.name).toBe('1. e4 e5');
    expect(getPosition(rep, C)?.name).toBe('1. e4 e5 2. Nf3!');
  });
});

describe('deriveChildName', () => {
  it('continues after a pawn capture without repeating the move number', () => {
    expect(deriveChildName('6. exf4', 'd5', undefined, 11, 'b')).toBe('6. exf4 d5');
  });

  it('recognizes promotion captures with check', () => {
    expect(deriveChildName('12. exd8=Q+', 'Kxd8', undefined, 23, 'b')).toBe('12. exd8=Q+ Kxd8');
  });

  it('recognizes disambiguated piece moves', () => {
    expect(deriveChildName('1. Nbd2', 'd5', undefined, 1, 'b')).toBe('1. Nbd2 d5');
  });

  it('recognizes castling written with zeroes', () => {
    expect(deriveChildName('8. 0-0', 'd5', undefined, 15, 'b')).toBe('8. 0-0 d5');
  });

  it('keeps numbering when a fresh manual title segment starts', () => {
    expect(deriveChildName('Sicilian Defense', 'd5', undefined, 3, 'b')).toBe('Sicilian Defense, 2...d5');
  });
});
