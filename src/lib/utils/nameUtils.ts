import type { MoveMarker } from '../types';
import { formatNumberedSan } from './positionUtils';

const MOVE_TOKEN = /^(?:[O0]-[O0](?:-[O0])?|[NBKRQ](?:[a-h]|[1-8]|[a-h][1-8])?x?[a-h][1-8]|[a-h](?:x[a-h])?[1-8](?:=[NBKRQ])?)[+#]?$/;

function isMoveToken(token: string): boolean {
  const stripped = token
    .replace(/^(?:\d+\.\.\.?\s*)/, '')
    .replace(/[!?]+$/, '');
  return MOVE_TOKEN.test(stripped);
}

export function deriveChildName(
  parentName: string | undefined,
  san: string,
  marker: MoveMarker | undefined,
  depth: number | null,
  turn: 'w' | 'b',
): string {
  const labeledSan = formatNumberedSan(depth, turn, san) + (marker ?? '');
  if (!parentName) return labeledSan;

  const last = parentName.split(/[, ]+/).pop()?.trim() ?? '';
  if (isMoveToken(last)) {
    const sanWithMarker = san + (marker ?? '');
    return parentName + ' ' + (turn === 'b' ? sanWithMarker : labeledSan);
  }
  return parentName + ', ' + labeledSan;
}
