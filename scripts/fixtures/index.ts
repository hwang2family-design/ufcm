/**
 * 검사 전용 고정 테스트 데이터 (게임에서는 쓰지 않음).
 * 가상 라이트급 로스터는 실제 선수만 쓰는 게임 본편에서 빠졌고, 엔진·시스템 검사의 결정적 기준값으로만 남아 있습니다.
 */
import { parseRoster } from '../../src/data/roster';
import type { RosterFile } from '../../src/types/game';
import fictional from './fictionalLightweightRoster.json';

export const loadFictionalFixture = (): RosterFile => parseRoster(fictional as unknown);
