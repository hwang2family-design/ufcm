"use client";

import { useMemo, useState } from "react";
import { Brain, Crown, RotateCcw, UserPlus } from "lucide-react";
import { FighterCreatorDialog } from "../fighter-editor";
import { isSandbox } from "@/game/sandbox";
import type { Fighter, FightEvent, GameState, WeightClass } from "@/types/game";
import {
  activeClasses,
  championOf,
  p4pScore,
  reignsOf,
  WEIGHT_CLASS_INFO,
  weightClassKo,
  weightClassLabel,
} from "@/game/weightClass";
import { useGameStore } from "@/store/gameStore";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/input";
import { areaAverage, overallRating } from "@/engine/stats";
import {
  getNextAvailableWeek,
  REST_CONFIG,
  weeksIdle,
} from "@/engine/readiness";
import { bookedElsewhere } from "@/game/eventPlanner";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { rankedList, rankLabel, recordText, usd } from "@/game/core";
import { cn } from "@/lib/utils";
import {
  AreaSummary,
  OriginBadge,
  SpecialistBadge,
  RankChip,
  Stat20,
  StyleBadge,
  TraitBadges,
  WeightClassBadge,
} from "../fighter-bits";

type SortKey =
  | "rank"
  | "ovr"
  | "potential"
  | "striking"
  | "grappling"
  | "mental"
  | "physical"
  | "streak"
  | "idle"
  | "age"
  | "popularity"
  | "fightMoney";
type DivisionTab = WeightClass | "P4P" | "ALL";

type QuickFilter =
  | "ALL"
  | "AVAILABLE"
  | "IDLE"
  | "RESTING"
  | "STREAK"
  | "UNRANKED"
  | "EXPIRING"
  | "RETURNING";

const SORT_KO: Record<SortKey, string> = {
  rank: "랭킹",
  ovr: "종합 능력치",
  potential: "잠재력",
  striking: "타격 평균",
  grappling: "그래플링 평균",
  mental: "멘탈 평균",
  physical: "피지컬 평균",
  streak: "연승/연패",
  idle: "미출전 경과",
  age: "나이",
  popularity: "인기도",
  fightMoney: "파이트머니",
};
const FILTER_KO: Record<QuickFilter, string> = {
  ALL: "전체",
  AVAILABLE: "출전 가능",
  IDLE: "18주+ 장기 미출전",
  RESTING: "회복/부상 중",
  STREAK: "3연승 이상",
  UNRANKED: "언랭커",
  EXPIRING: "계약 만료 임박",
  RETURNING: "캠프 복귀 임박",
};
const QUICK: QuickFilter[] = [
  "ALL",
  "AVAILABLE",
  "IDLE",
  "RESTING",
  "STREAK",
  "UNRANKED",
];

interface Row {
  f: Fighter;
  ovr: number;
  areas: Record<"striking" | "grappling" | "mental" | "physical", number>;
  idle: number;
  /** 정상 출전까지 남은 주 (0 = 지금 가능) */
  restLeft: number;
  injuryLeft: number;
  booked: FightEvent | undefined;
}

export function RosterScreen() {
  const game = useGameStore((s) => s.game)!;
  const select = useGameStore((s) => s.selectFighter);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({
    key: "rank",
    desc: false,
  });
  const [filter, setFilter] = useState<QuickFilter>("ALL");
  const [creating, setCreating] = useState(false);
  const sandboxReset = useGameStore((s) => s.sandboxReset);
  const classes = activeClasses(game);
  const [divisionPick, setDivision] = useState<DivisionTab>(
    classes.includes("LIGHTWEIGHT") ? "LIGHTWEIGHT" : (classes[0] ?? "LIGHTWEIGHT"),
  );
  const multi = classes.length > 1;
  const tab: DivisionTab =
    divisionPick === "ALL" || (divisionPick === "P4P" && multi) || classes.includes(divisionPick as WeightClass)
      ? divisionPick
      : (classes[0] ?? "LIGHTWEIGHT");
  const division: WeightClass | "ALL" = tab === "P4P" ? "ALL" : tab;
  const roster = rankedList(game, division === "ALL" ? undefined : division);
  const champ = division === "ALL" ? null : championOf(game, division);
  const lastEventId = game.pastEvents[0]?.id;
  const changes = lastEventId
    ? game.rankingChanges.filter(
        (c) =>
          c.eventId === lastEventId &&
          c.previousRank !== c.newRank &&
          (division === "ALL" || game.fighters[c.fighterId]?.weightClass === division),
      )
    : [];
  const p4p = (game.p4pRankings ?? [])
    .map((id) => game.fighters[id])
    .filter(Boolean)
    .slice(0, 15);

  const rows: Row[] = useMemo(
    () =>
      roster.map((f) => ({
        f,
        ovr: overallRating(f.stats),
        areas: {
          striking: areaAverage(f.stats, "striking"),
          grappling: areaAverage(f.stats, "grappling"),
          mental: areaAverage(f.stats, "mental"),
          physical: areaAverage(f.stats, "physical"),
        },
        idle: weeksIdle(f, game.currentWeek),
        restLeft: Math.max(
          0,
          getNextAvailableWeek(f, game.fightHistory) - game.currentWeek,
        ),
        injuryLeft:
          f.status === "INJURED" && f.injury
            ? Math.max(
                0,
                f.injury.sinceWeek + f.injury.weeksOut - game.currentWeek,
              )
            : 0,
        booked: bookedElsewhere(game, "", f.id),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [game, division],
  );

  const isAvail = (r: Row) => r.f.status === "ACTIVE" && r.restLeft === 0;
  const match: Record<QuickFilter, (r: Row) => boolean> = {
    ALL: () => true,
    AVAILABLE: (r) => isAvail(r) && !r.booked,
    IDLE: (r) => r.idle >= REST_CONFIG.idleWarningWeeks && !r.booked,
    RESTING: (r) => r.f.status === "INJURED" || r.restLeft > 0,
    STREAK: (r) => r.f.record.streak >= 3,
    UNRANKED: (r) => r.f.rank === null,
    EXPIRING: (r) => r.f.contract.fightsRemaining <= 1,
    RETURNING: (r) =>
      !r.booked &&
      Math.max(r.restLeft, r.injuryLeft) > 0 &&
      Math.max(r.restLeft, r.injuryLeft) <= 2,
  };

  const value = (r: Row): number => {
    switch (sort.key) {
      case "rank":
        return r.f.rank ?? 99 + (100 - r.f.popularity) / 1000;
      case "ovr":
        return r.ovr;
      case "potential":
        return r.f.potential;
      case "striking":
      case "grappling":
      case "mental":
      case "physical":
        return r.areas[sort.key];
      case "streak":
        return r.f.record.streak;
      case "idle":
        return r.idle;
      case "age":
        return r.f.age;
      case "popularity":
        return r.f.popularity;
      case "fightMoney":
        return r.f.contract.fightMoney;
    }
  };
  const shown = rows
    .filter(match[filter])
    .sort((a, b) => (sort.desc ? value(b) - value(a) : value(a) - value(b)));
  const toggleSort = (key: SortKey) =>
    setSort((cur) =>
      cur.key === key
        ? { key, desc: !cur.desc }
        : { key, desc: key !== "rank" && key !== "age" },
    );
  // 수석 매치메이커 어시스턴트
  const keyFighter = (r: Row) => r.f.rank !== null || r.f.popularity >= 40;
  const idleList = rows
    .filter((r) => r.f.status === "ACTIVE" && match.IDLE(r))
    .sort((a, b) => b.idle - a.idle);
  const streakList = rows
    .filter(
      (r) =>
        r.f.record.streak >= 3 && !r.booked && r.f.status !== "NEGOTIATING",
    )
    .sort((a, b) => b.f.record.streak - a.f.record.streak);
  const expiringList = rows
    .filter((r) => match.EXPIRING(r))
    .sort(
      (a, b) => a.f.contract.fightsRemaining - b.f.contract.fightsRemaining,
    );
  const returningList = rows
    .filter((r) => match.RETURNING(r) && keyFighter(r))
    .sort(
      (a, b) =>
        Math.max(a.restLeft, a.injuryLeft) - Math.max(b.restLeft, b.injuryLeft),
    );

  const header = (
    <div className="flex flex-wrap items-center gap-2">
      <h1 className="text-lg font-bold">
        로스터 & 랭킹 ·{" "}
        {tab === "P4P"
          ? "P4P 통합 랭킹"
          : division === "ALL"
            ? "전체 로스터"
            : weightClassLabel(division)}
      </h1>
      {multi && (
        <div className="flex flex-wrap gap-1">
          {classes.map((wc) => (
            <Button
              key={wc}
              size="sm"
              variant={tab === wc ? "default" : "outline"}
              onClick={() => setDivision(wc)}
            >
              {weightClassKo(wc)} {WEIGHT_CLASS_INFO[wc].lbs}
            </Button>
          ))}
          <Button
            size="sm"
            variant={tab === "P4P" ? "default" : "outline"}
            onClick={() => setDivision("P4P")}
          >
            P4P 통합 랭킹
          </Button>
          <Button
            size="sm"
            variant={tab === "ALL" ? "default" : "outline"}
            onClick={() => setDivision("ALL")}
          >
            전체 로스터
          </Button>
        </div>
      )}
    </div>
  );

  if (tab === "P4P")
    return (
      <div className="space-y-4">
        {header}
        <P4PBoard game={game} onPick={select} />
      </div>
    );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {header}
        <div className="ml-auto flex gap-2">
          {isSandbox(game) && (
            <Button variant="outline" size="sm" onClick={sandboxReset} title="샌드박스: 소속 선수 전원의 회복 기간과 부상을 즉시 초기화">
              <RotateCcw /> 쿨다운·부상 초기화
            </Button>
          )}
          <Button size="sm" onClick={() => setCreating(true)}>
            <UserPlus /> 신규 파이터 생성
          </Button>
        </div>
      </div>
      <FighterCreatorDialog open={creating} onOpenChange={setCreating} />
      {multi && division !== "ALL" && (
        <ChampionBanner game={game} wc={division} onPick={select} />
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2">
            <Brain className="size-4" /> 수석 매치메이커 어시스턴트
            <span className="text-xs font-normal text-muted-foreground">
              제목을 누르면 해당 선수만 표에 표시, 이름을 누르면 상세 정보
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <AssistItem
            title="장기 미출전 경고"
            hint={`마지막 경기 후 ${REST_CONFIG.idleWarningWeeks}주 이상`}
            tone="warning"
            active={filter === "IDLE"}
            onTitle={() => setFilter("IDLE")}
            rows={idleList}
            detail={(r) => `${r.idle}주`}
            onPick={select}
          />
          <AssistItem
            title="연승 상승세"
            hint="3연승 이상 · 다음 경기 미정"
            tone="success"
            active={filter === "STREAK"}
            onTitle={() => setFilter("STREAK")}
            rows={streakList}
            detail={(r) => `${r.f.record.streak}연승`}
            onPick={select}
          />
          <AssistItem
            title="계약 만료 임박"
            hint="잔여 경기 1경기 이하"
            tone="destructive"
            active={filter === "EXPIRING"}
            onTitle={() => setFilter("EXPIRING")}
            rows={expiringList}
            detail={(r) =>
              r.f.status === "NEGOTIATING"
                ? "협상 중"
                : `${r.f.contract.fightsRemaining}경기`
            }
            onPick={select}
          />
          <AssistItem
            title="캠프 복귀 임박"
            hint="2주 안에 출전 가능 (랭커·인기 선수)"
            tone="info"
            active={filter === "RETURNING"}
            onTitle={() => setFilter("RETURNING")}
            rows={returningList}
            detail={(r) => `${Math.max(r.restLeft, r.injuryLeft)}주 후`}
            onPick={select}
          />
        </CardContent>
      </Card>

      <div className="grid gap-4 2xl:grid-cols-[1fr_320px]">
        <Card>
          <div className="flex flex-wrap items-center gap-1.5 border-b p-2">
            {QUICK.map((q) => (
              <Button
                key={q}
                size="sm"
                variant={filter === q ? "secondary" : "ghost"}
                onClick={() => setFilter(q)}
              >
                {FILTER_KO[q]}{" "}
                <span className="text-muted-foreground tabular">
                  {rows.filter(match[q]).length}
                </span>
              </Button>
            ))}
            {!QUICK.includes(filter) && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setFilter("ALL")}
              >
                {FILTER_KO[filter]} ✕
              </Button>
            )}
            <label className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
              정렬
              <NativeSelect
                value={sort.key}
                onChange={(e) =>
                  setSort((c) => ({ ...c, key: e.target.value as SortKey }))
                }
                className="h-8 w-36"
              >
                {(Object.keys(SORT_KO) as SortKey[]).map((k) => (
                  <option key={k} value={k}>
                    {SORT_KO[k]}
                  </option>
                ))}
              </NativeSelect>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setSort((c) => ({ ...c, desc: !c.desc }))}
              >
                {sort.desc ? "내림차순 ▼" : "오름차순 ▲"}
              </Button>
            </label>
          </div>
          <div className="overflow-x-auto">
            <Table className="whitespace-nowrap">
              <THead>
                <TR className="hover:bg-transparent">
                  <SortTH
                    sort={sort}
                    onSort={toggleSort}
                    k="rank"
                    className="w-12"
                  >
                    랭킹
                  </SortTH>
                  <TH>선수</TH>
                  <TH>스타일</TH>
                  <SortTH
                    sort={sort}
                    onSort={toggleSort}
                    k="ovr"
                    className="text-right"
                  >
                    종합
                  </SortTH>
                  <SortTH
                    sort={sort}
                    onSort={toggleSort}
                    k="potential"
                    className="text-right"
                  >
                    잠재
                  </SortTH>
                  <TH className="text-right">타·그·멘·피</TH>
                  <TH className="text-right">전적</TH>
                  <SortTH
                    sort={sort}
                    onSort={toggleSort}
                    k="streak"
                    className="text-right"
                  >
                    연승
                  </SortTH>
                  <SortTH
                    sort={sort}
                    onSort={toggleSort}
                    k="idle"
                    className="text-right"
                  >
                    미출전
                  </SortTH>
                  <SortTH
                    sort={sort}
                    onSort={toggleSort}
                    k="age"
                    className="text-right"
                  >
                    나이
                  </SortTH>
                  <SortTH
                    sort={sort}
                    onSort={toggleSort}
                    k="popularity"
                    className="text-right"
                  >
                    인기
                  </SortTH>
                  <TH className="text-right">사기</TH>
                  <SortTH
                    sort={sort}
                    onSort={toggleSort}
                    k="fightMoney"
                    className="text-right"
                  >
                    파이트머니
                  </SortTH>
                  <TH className="text-right">잔여</TH>
                  <TH>상태</TH>
                </TR>
              </THead>
              <TBody>
                {shown.map((r) => {
                  const f = r.f;
                  return (
                    <TR
                      key={f.id}
                      className={cn(
                        "cursor-pointer",
                        f.rank === 0 && "bg-amber-400/5",
                      )}
                      onClick={() => select(f.id)}
                    >
                      <TD>
                        <RankChip rank={f.rank} id={f.id} />
                      </TD>
                      <TD>
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{f.nameKo}</span>
                          {multi && (division === "ALL" || (f.titles ?? []).length > 1) && (
                            <WeightClassBadge f={f} short />
                          )}
                          <OriginBadge origin={f.origin} />
                          <SpecialistBadge tag={f.specialistTag} />
                        </div>
                      </TD>
                      <TD>
                        <StyleBadge style={f.style} />
                      </TD>
                      <TD className="text-right">
                        <Stat20 v={r.ovr} />
                      </TD>
                      <TD className="text-right">
                        <Stat20 v={f.potential} />
                      </TD>
                      <TD className="text-right text-xs tabular text-muted-foreground">
                        {(
                          [
                            "striking",
                            "grappling",
                            "mental",
                            "physical",
                          ] as const
                        )
                          .map((a) => r.areas[a].toFixed(0))
                          .join("·")}
                      </TD>
                      <TD className="text-right tabular">{recordText(f)}</TD>
                      <TD
                        className={cn(
                          "text-right tabular",
                          f.record.streak > 0
                            ? "text-success"
                            : f.record.streak < 0
                              ? "text-destructive"
                              : "",
                        )}
                      >
                        {f.record.streak > 0
                          ? `W${f.record.streak}`
                          : f.record.streak < 0
                            ? `L${-f.record.streak}`
                            : "-"}
                      </TD>
                      <TD
                        className={cn(
                          "text-right tabular",
                          r.idle >= REST_CONFIG.ringRustWeeks
                            ? "text-destructive"
                            : r.idle >= REST_CONFIG.idleWarningWeeks
                              ? "text-warning"
                              : "",
                        )}
                      >
                        {r.idle}주
                      </TD>
                      <TD className="text-right tabular">{f.age}</TD>
                      <TD className="text-right tabular">{f.popularity}</TD>
                      <TD
                        className={cn(
                          "text-right tabular",
                          f.morale < 40 && "text-destructive",
                        )}
                      >
                        {Math.round(f.morale)}
                      </TD>
                      <TD className="text-right tabular">
                        {usd(f.contract.fightMoney)}
                      </TD>
                      <TD
                        className={cn(
                          "text-right tabular",
                          f.contract.fightsRemaining <= 1 && "text-warning",
                        )}
                      >
                        {f.contract.fightsRemaining}
                      </TD>
                      <TD>
                        <StatusBadge r={r} />
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          </div>
          {shown.length === 0 && (
            <p className="p-4 text-sm text-muted-foreground">
              조건에 맞는 선수가 없습니다.
            </p>
          )}
        </Card>

        <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-1 2xl:content-start">
          {multi && division !== "ALL" && (
            <Top15Board game={game} wc={division} onPick={select} />
          )}
          {!multi && champ && (
            <Card className="border-amber-400/40">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-amber-300">
                  <Crown className="size-4" /> {division === "ALL" ? "" : weightClassKo(division)} 챔피언
                  {(champ.titles ?? []).length > 1 && (
                    <Badge variant="warning">
                      더블 챔피언 ·{" "}
                      {(champ.titles ?? []).map((t) => WEIGHT_CLASS_INFO[t].short).join(" / ")}
                    </Badge>
                  )}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <button className="text-left" onClick={() => select(champ.id)}>
                  <div className="text-lg font-bold hover:underline">
                    {champ.nameKo}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    “{champ.nickname}” · {recordText(champ)} ·{" "}
                    {champ.record.streak}연승
                    {division !== "ALL" && game.titleReigns?.[division] && (
                      <> · 방어 {game.titleReigns[division]!.defenses}회</>
                    )}
                  </div>
                </button>
                <AreaSummary f={champ} />
                <TraitBadges traits={champ.traits} />
              </CardContent>
            </Card>
          )}
          {multi && division === "ALL" && p4p.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>P4P 랭킹 Top 15</CardTitle>
              </CardHeader>
              <CardContent>
                <ol className="space-y-1 text-sm">
                  {p4p.map((f, i) => (
                    <li key={f.id}>
                      <button
                        className="flex w-full items-center gap-2 text-left hover:underline"
                        onClick={() => select(f.id)}
                      >
                        <span className="w-5 text-right tabular text-muted-foreground">
                          {i + 1}
                        </span>
                        <span className="truncate font-medium">{f.nameKo}</span>
                        <span className="ml-auto flex items-center gap-1">
                          <RankChip rank={f.rank} id={f.id} />
                          <WeightClassBadge f={f} short />
                        </span>
                      </button>
                    </li>
                  ))}
                </ol>
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle>최근 랭킹 변동</CardTitle>
            </CardHeader>
            <CardContent>
              {changes.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  {lastEventId
                    ? "지난 대회 후 랭킹 변동이 없습니다."
                    : "아직 대회가 열리지 않았습니다."}
                </p>
              ) : (
                <ul className="space-y-1 text-sm">
                  {changes.map((c) => {
                    const f = game.fighters[c.fighterId];
                    const up = (c.newRank ?? 99) < (c.previousRank ?? 99);
                    const down = (c.newRank ?? 99) > (c.previousRank ?? 99);
                    return (
                      <li key={c.fighterId} className="flex items-center gap-2">
                        <span className="w-24 truncate">{f.nameKo}</span>
                        <span className="tabular text-muted-foreground">
                          {rankLabel(c.previousRank)} → {rankLabel(c.newRank)}
                        </span>
                        <span
                          className={cn(
                            "ml-auto text-xs",
                            up
                              ? "text-success"
                              : down
                                ? "text-destructive"
                                : "text-muted-foreground",
                          )}
                        >
                          {up ? "▲" : down ? "▼" : "="}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function SortTH({
  k,
  sort,
  onSort,
  children,
  className,
}: {
  k: SortKey;
  sort: { key: SortKey; desc: boolean };
  onSort: (k: SortKey) => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <TH
      className={cn(
        "cursor-pointer select-none hover:text-foreground",
        className,
      )}
      onClick={() => onSort(k)}
    >
      {children}
      {sort.key === k && (
        <span className="ml-0.5">{sort.desc ? "▼" : "▲"}</span>
      )}
    </TH>
  );
}

function StatusBadge({ r }: { r: Row }) {
  const f = r.f;
  if (f.status === "NEGOTIATING")
    return <Badge variant="warning">재계약 협상</Badge>;
  if (f.status === "INJURED")
    return <Badge variant="destructive">부상 {r.injuryLeft}주</Badge>;
  if (r.booked) return <Badge variant="info">{r.booked.name} 출전</Badge>;
  if (r.restLeft > 0)
    return <Badge variant="secondary">회복/캠프 {r.restLeft}주</Badge>;
  return <Badge variant="success">출전 가능</Badge>;
}

function AssistItem({
  title,
  hint,
  tone,
  rows,
  detail,
  onTitle,
  onPick,
  active,
}: {
  title: string;
  hint: string;
  tone: "warning" | "success" | "destructive" | "info";
  rows: Row[];
  detail: (r: Row) => string;
  onTitle: () => void;
  onPick: (id: string) => void;
  active: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-md border bg-background/40 p-2.5",
        active && "border-primary",
      )}
    >
      <button
        type="button"
        onClick={onTitle}
        className="flex w-full items-center gap-2 text-left"
      >
        <span className="text-sm font-semibold hover:underline">{title}</span>
        <Badge variant={tone} className="ml-auto">
          {rows.length}명
        </Badge>
      </button>
      <p className="text-[11px] text-muted-foreground">{hint}</p>
      <ul className="mt-1.5 space-y-0.5 text-xs">
        {rows.slice(0, 5).map((r) => (
          <li key={r.f.id} className="flex items-center gap-1.5">
            <RankChip rank={r.f.rank} id={r.f.id} />
            <button
              type="button"
              className="truncate hover:underline"
              onClick={() => onPick(r.f.id)}
            >
              {r.f.nameKo}
            </button>
            <span className="ml-auto shrink-0 tabular text-muted-foreground">
              {detail(r)}
            </span>
          </li>
        ))}
        {rows.length === 0 && (
          <li className="text-muted-foreground">해당 없음</li>
        )}
        {rows.length > 5 && (
          <li className="text-muted-foreground">
            외 {rows.length - 5}명 (제목 클릭)
          </li>
        )}
      </ul>
    </div>
  );
}

/** 체급 챔피언 배너 (더블 챔피언이면 2체급 챔피언 배지) */
function ChampionBanner({
  game,
  wc,
  onPick,
}: {
  game: GameState;
  wc: WeightClass;
  onPick: (id: string) => void;
}) {
  const champ = championOf(game, wc);
  const reign = game.titleReigns?.[wc];
  if (!champ)
    return (
      <Card className="border-dashed">
        <CardContent className="flex items-center gap-3 py-4 text-sm text-muted-foreground">
          <Crown className="size-5" /> {weightClassLabel(wc)} 챔피언 공석: 상위 랭커끼리 타이틀전을 잡으세요.
        </CardContent>
      </Card>
    );
  const belts = champ.titles ?? [];
  return (
    <Card className="border-amber-400/40 bg-gradient-to-r from-amber-400/10 to-transparent">
      <CardContent className="flex flex-wrap items-center gap-4 py-4">
        <Crown className="size-8 text-amber-300" />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-amber-300">
            {weightClassLabel(wc)} 챔피언
            {belts.length > 1 && (
              <Badge variant="warning">
                2체급 챔피언 · {belts.map((t) => WEIGHT_CLASS_INFO[t].short).join(" + ")}
              </Badge>
            )}
            {champ.weightClass !== wc && (
              <Badge variant="outline">주 체급 {weightClassKo(champ.weightClass)}</Badge>
            )}
          </div>
          <button className="text-left" onClick={() => onPick(champ.id)}>
            <div className="text-2xl font-bold hover:underline">{champ.nameKo}</div>
          </button>
          <div className="text-xs text-muted-foreground">
            “{champ.nickname}” · {recordText(champ)} ·{" "}
            {champ.record.streak > 0 ? `${champ.record.streak}연승` : "연승 없음"}
            {reign && (
              <>
                {" "}· {reign.sinceWeek}주차 등극 · 방어 {reign.defenses}회 · 마지막 타이틀전{" "}
                {game.currentWeek - reign.lastTitleFightWeek}주 전
              </>
            )}
          </div>
          {game.interimChampions?.[wc] && game.fighters[game.interimChampions[wc]!] && (
            <button className="mt-1 flex items-center gap-2 text-left text-xs" onClick={() => onPick(game.interimChampions[wc]!)}>
              <span className="rounded bg-orange-400 px-1 font-bold text-black">IC</span>
              <span className="font-semibold text-orange-300 hover:underline">잠정 챔피언 {game.fighters[game.interimChampions[wc]!].nameKo}</span>
              <span className="text-muted-foreground">· 정규 챔피언과 붙이면 통합 타이틀전 (Hype +18 · PPV +20%)</span>
            </button>
          )}
        </div>
        <div className="ml-auto flex items-center gap-4">
          <AreaSummary f={champ} />
          <TraitBadges traits={champ.traits} />
        </div>
      </CardContent>
    </Card>
  );
}

/** 체급 Top 15 랭킹 보드 */
function Top15Board({
  game,
  wc,
  onPick,
}: {
  game: GameState;
  wc: WeightClass;
  onPick: (id: string) => void;
}) {
  const icId = game.interimChampions?.[wc] ?? null;
  // 잠정 챔피언은 정규 챔피언 바로 아래 (IC)
  const ids = [...(icId ? [icId] : []), ...(game.rankings?.[wc] ?? []).filter((x) => x !== icId)];
  const champ = championOf(game, wc);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{weightClassKo(wc)} Top 15</CardTitle>
      </CardHeader>
      <CardContent>
        <ol className="space-y-1 text-sm">
          {champ && (
            <li>
              <button
                className="flex w-full items-center gap-2 text-left hover:underline"
                onClick={() => onPick(champ.id)}
              >
                <RankChip rank={0} />
                <span className="truncate font-semibold">{champ.nameKo}</span>
                <span className="ml-auto text-xs tabular text-muted-foreground">
                  {recordText(champ)}
                </span>
              </button>
            </li>
          )}
          {ids.map((id) => {
            const f = game.fighters[id];
            if (!f) return null;
            return (
              <li key={id}>
                <button
                  className="flex w-full items-center gap-2 text-left hover:underline"
                  onClick={() => onPick(id)}
                >
                  <RankChip rank={f.rank} id={f.id} />
                  <span className="truncate">{f.nameKo}</span>
                  <span className="ml-auto text-xs tabular text-muted-foreground">
                    {recordText(f)}
                    {f.record.streak >= 2 ? ` · ${f.record.streak}연승` : ""}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </CardContent>
    </Card>
  );
}

/** P4P 통합 랭킹 보드: 3체급 통합 1~15위, 보유 벨트·체급 */
function P4PBoard({
  game,
  onPick,
}: {
  game: GameState;
  onPick: (id: string) => void;
}) {
  const list = (game.p4pRankings ?? []).map((id) => game.fighters[id]).filter(Boolean);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          P4P 통합 랭킹 Top 15
          <span className="text-xs font-normal text-muted-foreground">
            매주 갱신 · 보유 벨트, 방어 횟수, 이긴 상대의 랭킹, 연승, 종합 능력치 반영
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table className="whitespace-nowrap">
          <THead>
            <TR className="hover:bg-transparent">
              <TH className="w-12">P4P</TH>
              <TH>선수</TH>
              <TH>체급</TH>
              <TH>체급 랭킹</TH>
              <TH>보유 벨트</TH>
              <TH className="text-right">방어</TH>
              <TH className="text-right">전적</TH>
              <TH className="text-right">연승</TH>
              <TH className="text-right">종합</TH>
              <TH className="text-right">P4P 점수</TH>
            </TR>
          </THead>
          <TBody>
            {list.map((f, i) => {
              const reigns = reignsOf(game, f.id);
              return (
                <TR key={f.id} className={cn("cursor-pointer", (f.titles ?? []).length > 0 && "bg-amber-400/5")} onClick={() => onPick(f.id)}>
                  <TD className="text-lg font-bold tabular">{i + 1}</TD>
                  <TD>
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{f.nameKo}</span>
                      {(f.titles ?? []).length > 1 && <Badge variant="warning">2체급 챔피언</Badge>}
                    </div>
                  </TD>
                  <TD>
                    <Badge variant="outline">{weightClassLabel(f.weightClass)}</Badge>
                  </TD>
                  <TD>
                    <RankChip rank={f.rank} id={f.id} />
                  </TD>
                  <TD>
                    {(f.titles ?? []).length ? (
                      <span className="flex gap-1">
                        {(f.titles ?? []).map((t) => (
                          <Badge key={t} className="bg-amber-400/20 text-amber-300">
                            {WEIGHT_CLASS_INFO[t].short} 벨트
                          </Badge>
                        ))}
                      </span>
                    ) : (
                      <span className="text-xs text-muted-foreground">-</span>
                    )}
                  </TD>
                  <TD className="text-right tabular">{reigns.reduce((n, r) => n + r.defenses, 0)}</TD>
                  <TD className="text-right tabular">{recordText(f)}</TD>
                  <TD className="text-right tabular">{f.record.streak > 0 ? `W${f.record.streak}` : f.record.streak < 0 ? `L${-f.record.streak}` : "-"}</TD>
                  <TD className="text-right">
                    <Stat20 v={overallRating(f.stats)} />
                  </TD>
                  <TD className="text-right tabular text-muted-foreground">{Math.round(p4pScore(game, f))}</TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
        {list.length === 0 && <p className="p-4 text-sm text-muted-foreground">아직 P4P 랭킹이 없습니다.</p>}
      </CardContent>
    </Card>
  );
}
