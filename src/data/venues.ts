import type { Venue } from '../types/game';

/** 기본 대회장 (가상). prestigeRequired 이상이어야 대관 가능 */
export const DEFAULT_VENUES: Venue[] = [
  { id: 'venue-01', name: '하버사이드 아레나', city: '부산', capacity: 6_000, rentalCost: 150_000, baseTicketPrice: 90, prestigeRequired: 0 },
  { id: 'venue-02', name: '실버게이트 컨벤션홀', city: '라스베이거스', capacity: 12_000, rentalCost: 400_000, baseTicketPrice: 140, prestigeRequired: 30 },
  { id: 'venue-03', name: '크라운 스퀘어 가든', city: '뉴욕', capacity: 19_000, rentalCost: 900_000, baseTicketPrice: 220, prestigeRequired: 60 },
  { id: 'venue-04', name: '사막의 별 스타디움', city: '두바이', capacity: 45_000, rentalCost: 2_500_000, baseTicketPrice: 180, prestigeRequired: 85 },
];
