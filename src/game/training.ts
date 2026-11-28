/** 훈련 캠프 집중 과제 지정 (소속 선수만) */
import type { GameState, ID, TrainingFocus } from '../types/game';
import { clone } from './core';

export function setTrainingFocus(state: GameState, fighterId: ID, focus: TrainingFocus): GameState {
  const f = state.fighters[fighterId];
  if (!f || f.status === 'FREE_AGENT' || f.status === 'RETIRED') throw new Error('소속 선수만 훈련 과제를 정할 수 있습니다');
  if ((f.trainingFocus ?? 'BALANCED') === focus) return state;
  const s = clone(state);
  s.fighters[fighterId].trainingFocus = focus;
  return s;
}
