/**
 * 시즌 순환 (12주마다)
 * - 컨텐더 시리즈: 20대 초반 가상 유망주 2~3명이 FA 시장에 합류
 * - FA 노장 정리: 38세 이상 FA 시장 선수는 나이·자기 관리·야망에 따라 은퇴
 *   (소속 선수는 강제 은퇴 없음 → game/retirement.ts의 성향 기반 은퇴 고민·설득)
 */
import type { Fighter, FighterTrait, FightingStyle, GameState, Personality, StatKey, WeightClass } from '../types/game';
import { activeClasses } from './weightClass';
import type { Rng } from '../engine/rng';
import { clamp } from '../engine/rng';
import { ALL_STAT_KEYS, areaOf, getStat, overallRating } from '../engine/stats';
import { newId, pushInbox, usd, weekRng } from './core';
import { refillRankings } from './contracts';
import { josa } from '../engine/matchSimulator';
import { staffEffects, staffOf } from './staff';

export const SEASON_CYCLE_WEEKS = 12;

/** 국적별 이름 풀: [영문 이름, 한글 이름] */
const NAMES: Record<string, { first: [string, string][]; last: [string, string][] }> = {
  KOR: {
    first: [['Min-jun', '민준'], ['Seo-jun', '서준'], ['Do-yun', '도윤'], ['Ha-jun', '하준'], ['Ji-ho', '지호'], ['Tae-yang', '태양'], ['Hyun-woo', '현우'], ['Joon-ho', '준호']],
    last: [['Kim', '김'], ['Lee', '이'], ['Park', '박'], ['Choi', '최'], ['Jung', '정'], ['Kang', '강'], ['Yoon', '윤'], ['Han', '한']],
  },
  USA: {
    first: [['Jaylen', '제일런'], ['Tyler', '타일러'], ['Marcus', '마커스'], ['Cody', '코디'], ['Brandon', '브랜든'], ['Dante', '단테'], ['Caleb', '케일럽'], ['Isaiah', '아이제아']],
    last: [['Brooks', '브룩스'], ['Carter', '카터'], ['Hayes', '헤이스'], ['Mitchell', '미첼'], ['Reed', '리드'], ['Coleman', '콜먼'], ['Foster', '포스터'], ['Price', '프라이스']],
  },
  BRA: {
    first: [['Gabriel', '가브리에우'], ['Lucas', '루카스'], ['Matheus', '마테우스'], ['Rafael', '하파엘'], ['Thiago', '치아구'], ['Vitor', '비토르'], ['Caio', '카이우'], ['Diego', '지에구']],
    last: [['Silva', '실바'], ['Souza', '소우자'], ['Oliveira', '올리베이라'], ['Costa', '코스타'], ['Ferreira', '페헤이라'], ['Almeida', '아우메이다'], ['Rocha', '호샤'], ['Nunes', '누니스']],
  },
  RUS: {
    first: [['Magomed', '마고메드'], ['Islam', '이슬람'], ['Ruslan', '루슬란'], ['Shamil', '샤밀'], ['Ibragim', '이브라김'], ['Akhmed', '아흐메드'], ['Timur', '티무르'], ['Murad', '무라드']],
    last: [['Magomedov', '마고메도프'], ['Abdulaev', '압둘라예프'], ['Gadzhiev', '가지예프'], ['Aliev', '알리예프'], ['Khasanov', '하사노프'], ['Isaev', '이사예프'], ['Umarov', '우마로프'], ['Saidov', '사이도프']],
  },
  MEX: {
    first: [['Alejandro', '알레한드로'], ['Diego', '디에고'], ['Emiliano', '에밀리아노'], ['Javier', '하비에르'], ['Santiago', '산티아고'], ['Mateo', '마테오'], ['Luis', '루이스'], ['Raul', '라울']],
    last: [['Hernandez', '에르난데스'], ['Ramirez', '라미레스'], ['Castillo', '카스티요'], ['Morales', '모랄레스'], ['Vargas', '바르가스'], ['Ortega', '오르테가'], ['Reyes', '레예스'], ['Navarro', '나바로']],
  },
  GBR: {
    first: [['Callum', '칼럼'], ['Liam', '리암'], ['Ryan', '라이언'], ['Jack', '잭'], ['Connor', '코너'], ['Harry', '해리'], ['Kieran', '키어런'], ['Owen', '오언']],
    last: [['Walsh', '월시'], ['Turner', '터너'], ['Hughes', '휴즈'], ['Bennett', '베넷'], ['Doyle', '도일'], ['Shaw', '쇼'], ['Murphy', '머피'], ['Clarke', '클라크']],
  },
  JPN: {
    first: [['Ren', '렌'], ['Sota', '소타'], ['Haruto', '하루토'], ['Yuto', '유토'], ['Kaito', '카이토'], ['Riku', '리쿠'], ['Takumi', '타쿠미'], ['Daiki', '다이키']],
    last: [['Sato', '사토'], ['Takahashi', '다카하시'], ['Nakamura', '나카무라'], ['Kobayashi', '고바야시'], ['Yamamoto', '야마모토'], ['Matsuda', '마쓰다'], ['Inoue', '이노우에'], ['Kimura', '기무라']],
  },
  POL: {
    first: [['Kacper', '카츠페르'], ['Jakub', '야쿠프'], ['Bartosz', '바르토시'], ['Szymon', '시몬'], ['Filip', '필리프'], ['Mateusz', '마테우슈'], ['Igor', '이고르'], ['Dawid', '다비트']],
    last: [['Nowak', '노바크'], ['Kowalski', '코발스키'], ['Wojcik', '부이치크'], ['Zielinski', '지엘린스키'], ['Krawczyk', '크라프치크'], ['Mazur', '마주르'], ['Lis', '리스'], ['Sikora', '시코라']],
  },
  FRA: {
    first: [['Yanis', '야니스'], ['Hugo', '위고'], ['Nathan', '나탕'], ['Mehdi', '메디'], ['Enzo', '엔조'], ['Karim', '카림'], ['Louis', '루이'], ['Adam', '아당']],
    last: [['Benali', '베날리'], ['Moreau', '모로'], ['Laurent', '로랑'], ['Girard', '지라르'], ['Mercier', '메르시에'], ['Fontaine', '퐁텐'], ['Diallo', '디알로'], ['Rousseau', '루소']],
  },
  AUS: {
    first: [['Jayden', '제이든'], ['Lachlan', '라클런'], ['Mitchell', '미첼'], ['Riley', '라일리'], ['Cooper', '쿠퍼'], ['Bailey', '베일리'], ['Kai', '카이'], ['Blake', '블레이크']],
    last: [['Walker', '워커'], ['Kelly', '켈리'], ['Ryan', '라이언'], ['Harris', '해리스'], ['Morgan', '모건'], ['Webb', '웹'], ['Lowe', '로우'], ['Stone', '스톤']],
  },
};

const NICKNAMES = ['The Prodigy', 'Young Gun', 'Wildfire', 'Hurricane', 'The Natural', 'Silent Storm', 'Thunder', 'The Hammer', 'Lightning', 'Ice', 'The Machine', 'Bulldog', 'Viper', 'Cyclone', 'The Kid', 'Rising Sun', 'Phantom', 'Iron Lung'];

/** 스타일별 능력치 보정 (레벨 대비) */
const STYLE_OFFSETS: Record<FightingStyle, Partial<Record<StatKey, number>>> = {
  STRIKER: { boxing: 2, combinations: 2, kicking: 1.5, punchPower: 1.5, kickPower: 1, headMovement: 1, footwork: 1, distanceControl: 1, takedownOffense: -3, chainWrestling: -3, topControl: -2.5, guardPassing: -2.5, submissionOffense: -2.5, guardPlay: -2 },
  WRESTLER: { takedownOffense: 3, chainWrestling: 3, topControl: 3, takedownDefense: 2, clinchControl: 2, groundAndPound: 1.5, cardio: 1.5, strength: 1.5, kicking: -3, kickPower: -3, boxing: -1.5, combinations: -2, headMovement: -1.5, guardPlay: -1.5 },
  BJJ_SPECIALIST: { submissionOffense: 4, guardPlay: 4, guardPassing: 2.5, submissionDefense: 2, scrambling: 1.5, flexibility: 3, boxing: -2.5, combinations: -2.5, punchPower: -2, kickPower: -2, headMovement: -2, takedownDefense: -2 },
  ALL_ROUNDER: { takedownDefense: 1, adaptability: 1.5, fightIQ: 0.5 },
};

const STYLE_TRAITS: Record<FightingStyle, FighterTrait[]> = {
  STRIKER: ['CALF_KICK_SPECIALIST', 'PHONE_BOOTH_BRAWLER', 'FIRST_ROUND_BLITZ', 'COUNTER_SNIPER', 'BRAWL_WHEN_TIRED'],
  WRESTLER: ['LEVEL_CHANGE_OVERHAND', 'CLINCH_MAULER'],
  BJJ_SPECIALIST: ['LEG_LOCK_HUNTER'],
  ALL_ROUNDER: ['FIRST_ROUND_BLITZ', 'LEVEL_CHANGE_OVERHAND', 'COUNTER_SNIPER'],
};

const STYLE_BIO: Record<FightingStyle, string[]> = {
  STRIKER: ['아마추어 킥복싱 무대를 휩쓸고 올라온 타격 유망주.', '컨텐더 시리즈에서 1라운드 KO로 계약을 따낸 하드펀처.', '빠른 손과 과감한 전진으로 데이나 화이트… 아니, 대표의 눈에 든 신예.'],
  WRESTLER: ['대학 레슬링 올아메리칸 출신. 타격은 아직 거칠지만 태클은 이미 완성형.', '지역 대회를 레슬링 하나로 평정한 압박형 신예.', '체력과 태클로 상대를 지치게 만드는 그라인더 스타일.'],
  BJJ_SPECIALIST: ['주짓수 세계대회 입상 경력의 그래플링 천재.', '어느 자세에서든 서브미션을 노리는 관절기 사냥꾼.', '가드에서 위험한 신예 주짓떼로. 타격은 보완이 필요하다.'],
  ALL_ROUNDER: ['타격과 레슬링을 고루 갖춘 완성형 유망주.', '약점이 뚜렷하지 않은 균형 잡힌 신예.', '나이에 비해 경기 운영이 노련한 올라운더.'],
};

/** 컨텐더 시리즈 유망주 1명 생성 (FA, 미스카우팅). quality = 수석 스카우트 보너스 (0~1.5) */
export function generateProspect(s: GameState, rng: Rng, quality = 0, weightClass?: WeightClass): Fighter {
  // 체급: 지정이 없으면 단체가 운영하는 체급 중 하나
  const classes = activeClasses(s);
  const wc: WeightClass = weightClass ?? (classes.length > 1 ? rng.pick(classes) : (classes[0] ?? 'LIGHTWEIGHT'));
  const nat = rng.pick(Object.keys(NAMES));
  const pool = NAMES[nat];
  let first = rng.pick(pool.first);
  let last = rng.pick(pool.last);
  for (let i = 0; i < 10 && Object.values(s.fighters).some((f) => f.name === `${first[0]} ${last[0]}`); i++) {
    first = rng.pick(pool.first);
    last = rng.pick(pool.last);
  }
  const korean = nat === 'KOR' || nat === 'JPN';
  const nameKo = korean ? `${last[1]}${first[1]}` : `${first[1]} ${last[1]}`;
  const name = korean ? `${last[0]} ${first[0]}` : `${first[0]} ${last[0]}`;
  const style = rng.weighted<FightingStyle>([['STRIKER', 4], ['WRESTLER', 3], ['BJJ_SPECIALIST', 2], ['ALL_ROUNDER', 2]]);
  const personality = rng.weighted<Personality>([['GENTLEMAN', 4], ['TRASH_TALKER', 3], ['VILLAIN', 1], ['VETERAN', 0.5]]);
  const age = rng.int(21, 24);
  const tier = rng.float(9.3, 11.6) + quality * 0.6;

  const flat: Record<string, number> = {};
  for (const k of ALL_STAT_KEYS) flat[k] = tier + (STYLE_OFFSETS[style][k] ?? 0) + rng.float(-1.5, 1.5);
  flat.fightIQ -= 1.5;
  flat.composure -= 1;
  flat.explosiveness += 1;
  flat.showmanship = personality === 'TRASH_TALKER' ? rng.int(12, 17) : personality === 'VILLAIN' ? rng.int(11, 16) : rng.int(5, 11);
  flat.weightCut = rng.int(9, 16);
  flat.naturalFitness = rng.int(10, 17);
  const stats = { striking: {}, grappling: {}, mental: {}, physical: {} } as Record<string, Record<string, number>>;
  for (const k of ALL_STAT_KEYS) stats[areaOf(k)][k] = Math.round(clamp(flat[k], 1, 20));
  const fighterStats = stats as unknown as Fighter['stats'];
  const ovr = overallRating(fighterStats);

  const wins = rng.int(5, 10);
  const losses = rng.int(0, 2);
  const ko = rng.int(0, Math.ceil(wins * (style === 'STRIKER' ? 0.7 : 0.35)));
  const sub = Math.min(wins - ko, rng.int(0, Math.ceil(wins * (style === 'BJJ_SPECIALIST' ? 0.7 : 0.3))));
  const id = newId(s, 'cs');
  const traits: FighterTrait[] = rng.chance(0.35) ? [rng.pick(STYLE_TRAITS[style])] : [];
  const fightMoney = rng.int(12, 25) * 1000;
  const height = wc === 'FEATHERWEIGHT' ? rng.int(165, 180) : wc === 'WELTERWEIGHT' ? rng.int(175, 191) : rng.int(170, 188);

  return {
    id,
    name,
    nameKo,
    nickname: rng.pick(NICKNAMES),
    nationality: nat,
    age,
    weightClass: wc,
    style,
    personality,
    origin: 'HOMEGROWN',
    stats: fighterStats,
    hiddenStats: {
      consistency: rng.int(6, 16),
      importantMatches: rng.int(6, 16),
      injuryProneness: rng.int(4, 14),
      dirtiness: rng.int(2, personality === 'VILLAIN' ? 15 : 9),
      mmaTranslation: rng.int(13, 18),
      ambition: rng.int(12, 19),
    },
    traits,
    potential: Math.min(18, Math.max(Math.ceil(ovr) + 1, Math.round(ovr + rng.float(2.5, 6.5) + quality))),
    physical: { heightCm: height, reachCm: height + rng.int(-2, 8), stance: rng.weighted([['ORTHODOX', 7], ['SOUTHPAW', 2.5], ['SWITCH', 0.5]] as const) },
    popularity: rng.int(5, 22),
    morale: rng.int(70, 90),
    rank: null,
    record: { wins, losses, draws: 0, koWins: ko, submissionWins: sub, decisionWins: wins - ko - sub, streak: rng.int(1, Math.max(1, wins - 2)) },
    rivalries: {},
    contract: { fightMoney, winBonus: fightMoney, ppvSharePercent: 0, fightsRemaining: 4, signingBonus: rng.int(15, 50) * 1000 },
    status: 'FREE_AGENT',
    injury: null,
    scouting: { isScouted: false, scoutingCost: 15_000 },
    lastFightWeek: null,
    bio: `${s.promotion.shortName} 컨텐더 시리즈 출신. ${rng.pick(STYLE_BIO[style])}`,
    personaTags: ['신예', '배고픈 도전자'],
    titles: [],
    weightCutMisses: 0,
  };
}

/** 은퇴 확률 (38세 이상) */
export function retirementChance(f: Fighter): number {
  if (f.age < 38) return 0;
  const nf = getStat(f.stats, 'naturalFitness');
  let p = 0.28 + (f.age - 38) * 0.15 - (f.hiddenStats.ambition - 10) * 0.025 + (10 - nf) * 0.02;
  if (f.record.streak < 0) p += 0.08 * Math.min(3, -f.record.streak);
  if (f.rank === 0) p -= 0.25;
  else if (f.rank !== null && f.rank <= 5) p -= 0.1;
  if (f.status === 'FREE_AGENT') p += 0.15;
  return clamp(p, 0.05, 0.92);
}

/** 12주마다: 유망주 충원 + 은퇴 */
export function seasonCycle(s: GameState) {
  if (s.currentWeek % SEASON_CYCLE_WEEKS !== 0) return;
  const rng = weekRng(s, 'season-cycle');
  const season = s.currentWeek / SEASON_CYCLE_WEEKS;

  // 1. 컨텐더 시리즈 (수석 스카우트가 있으면 유망주 퀄리티↑, 스카우팅 15+면 1명 추가)
  const eff = staffEffects(s);
  const scout = staffOf(s, 'HEAD_SCOUT');
  const count = rng.int(2, 3) + (eff.extraProspect ? 1 : 0);
  const prospects: Fighter[] = [];
  for (let i = 0; i < count; i++) {
    const p = generateProspect(s, rng, eff.prospectBonus);
    s.fighters[p.id] = p;
    s.freeAgentIds.push(p.id);
    prospects.push(p);
  }
  pushInbox(s, {
    category: 'CONTENDER_SERIES',
    sender: `${s.promotion.shortName} 컨텐더 시리즈`,
    priority: 'NORMAL',
    title: `${s.promotion.shortName} 컨텐더 시리즈 시즌 ${season}: 유망주 ${count}명 FA 시장 합류`,
    body:
      '이번 시즌 컨텐더 시리즈에서 계약을 따낸 신예들이 FA 시장에 올라왔습니다. 스카우팅으로 잠재력과 히든 능력치를 확인해 보세요.\n' +
      (scout ? `수석 스카우트 ${scout.nameKo}의 네트워크로 발굴 퀄리티가 올라갔습니다${eff.extraProspect ? ' (유망주 1명 추가)' : ''}.\n` : '') +
      prospects
        .map((p) => `• ${p.nameKo} "${p.nickname}" (${p.age}세, ${p.nationality}) ${p.record.wins}-${p.record.losses} · 서명 보너스 ${usd(p.contract.signingBonus)}`)
        .join('\n'),
    relatedFighterIds: prospects.map((p) => p.id),
  });

  // 2. FA 시장 노장 은퇴 (소속 선수는 retirementWatch에서 성향 기반으로 처리)
  const booked = new Set(s.upcomingEvents.flatMap((e) => e.bouts.flatMap((b) => [b.fighterAId, b.fighterBId])));
  const retired: Fighter[] = [];
  const vacated: Fighter[] = [];
  for (const f of Object.values(s.fighters)) {
    if (f.status !== 'FREE_AGENT' || booked.has(f.id)) continue;
    if (!rng.chance(retirementChance(f))) continue;
    if (f.rank === 0) vacated.push(f);
    f.status = 'RETIRED';
    f.rank = null;
    s.freeAgentIds = s.freeAgentIds.filter((id) => id !== f.id);
    retired.push(f);
  }
  if (!retired.length) return;
  for (const wc of new Set(retired.map((f) => f.weightClass))) refillRankings(s, wc);
  pushInbox(s, {
    category: 'MEDIA',
    sender: '홍보팀',
    priority: retired.some((f) => f.popularity >= 60) ? 'URGENT' : 'NORMAL',
    title: `은퇴 발표 ${retired.length}명: ${retired.map((f) => f.nameKo).join(', ')}`,
    body: retired.map((f) => `• ${f.nameKo} (${f.age}세, ${f.record.wins}-${f.record.losses}-${f.record.draws}) "${retireQuote(f, rng)}"`).join('\n'),
    relatedFighterIds: retired.map((f) => f.id),
  });
  for (const old of vacated) {
    const champ = Object.values(s.fighters).find((x) => x.rank === 0 && x.weightClass === old.weightClass && x.status !== 'RETIRED' && x.status !== 'FREE_AGENT');
    if (champ) {
      pushInbox(s, {
        category: 'MEDIA',
        sender: '홍보팀',
        priority: 'URGENT',
        title: `챔피언 ${old.nameKo} 은퇴, ${champ.nameKo} 승계`,
        body: `${josa(old.nameKo, '이/가')} 벨트를 반납하고 은퇴했습니다. 1위였던 ${josa(champ.nameKo, '이/가')} 새 챔피언으로 인정됩니다. 첫 방어전 상대를 정해 주세요.`,
        relatedFighterIds: [champ.id, old.id],
      });
    }
  }
}

function retireQuote(f: Fighter, rng: Rng): string {
  const pool: Record<Personality, string[]> = {
    GENTLEMAN: ['팬 여러분 덕분에 행복한 커리어였습니다.', '이제 다음 세대에게 자리를 물려줄 때입니다.'],
    VETERAN: ['몸이 먼저 알더군. 이제 글러브를 벗는다.', '케이지에서 청춘을 다 보냈다. 후회는 없다.'],
    TRASH_TALKER: ['난 떠나도 내 하이라이트는 영원하다.', '이 바닥 재미없어지겠네. 내가 없으니까.'],
    VILLAIN: ['야유해라. 마지막까지 너희 야유가 좋았다.', '나를 이긴 놈은 없다. 시간 빼고.'],
  };
  return rng.pick(pool[f.personality]);
}
