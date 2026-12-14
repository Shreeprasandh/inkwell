/**
 * Pure, deterministic state engine & 24-tile economy for METRO BUSINESS.
 * Designed for 8–15 minute 2P–4P parlor matches with zero-deadlock auctions,
 * guided liquidation, multiple city maps, and compact <2.6 KB P2P snapshots.
 */

import { hashSeed, mulberry32 } from "./rng";

export type MetroPreset = "blitz" | "classic";

export type MetroBoardId = "metropolis" | "neotokyo" | "sovereign" | "shuffled";

export type MetroPhase =
  | "SETUP"
  | "ROLL_OR_BAIL"
  | "MOVING"
  | "BUY_OR_AUCTION"
  | "AUCTION"
  | "DEBT_SETTLE"
  | "MANAGE"
  | "TRADE_RESPONSE"
  | "GAME_OVER";

export type MetroTileKind =
  | "payday"
  | "street"
  | "transit"
  | "utility"
  | "tax"
  | "lockup"
  | "plaza"
  | "warrant"
  | "wire"
  | "audit";

export type MetroDistrict = "copper" | "sky" | "rose" | "emerald" | "violet" | "gold";

export interface MetroTileSpec {
  idx: number;
  row: number;
  col: number;
  kind: MetroTileKind;
  name: string;
  short: string;
  district?: MetroDistrict;
  colorHex: string;
  price: number;
  buildCost: number;
  mortgage: number;
  rents: readonly [number, number, number, number, number, number]; // [base, mono, 1H, 2H, 3H, tower]
  taxAmount?: number;
}

export interface MetroCardSpec {
  id: number;
  deck: "wire" | "audit";
  title: string;
  text: string;
  effect:
    | { kind: "cash"; delta: number }
    | { kind: "advance"; targetIdx: number; paydayBonus: boolean }
    | { kind: "nearest-transit" }
    | { kind: "lockup" }
    | { kind: "bail-pass" }
    | { kind: "repairs"; perHouse: number; perTower: number }
    | { kind: "collect-each"; perRival: number };
}

export interface MetroPlayerState {
  seat: 1 | 2 | 3 | 4;
  pos: number;
  cash: number;
  inLockup: boolean;
  jailTurns: number;
  bailPasses: number;
  bankrupt: boolean;
}

export interface MetroAuctionState {
  tileIdx: number;
  minBid: number;
  highBid: number;
  highIdx: number | null;
  turnIdx: number;
  passed: boolean[];
}

export interface MetroDebtState {
  debtorIdx: number;
  creditorIdx: number | "BANK";
  amount: number;
  reason: string;
  afterDebtMode: "end-or-doubles" | "jail-roll-move";
  pendingRollSum?: number;
  pendingWasDoubles?: boolean;
}

export interface MetroTradeOffer {
  fromIdx: number;
  toIdx: number;
  offerCash: number;
  offerDeeds: number[];
  askCash: number;
  askDeeds: number[];
}

export interface MetroSnapshot {
  v: 1;
  preset: MetroPreset;
  boardId?: MetroBoardId;
  boardSeed?: string;
  seatCount: 2 | 3 | 4;
  round: number;
  maxRounds: number | null;
  turnIdx: number;
  doublesStreak: number;
  rolledDoublesThisTurn: boolean;
  hasStarted: boolean;
  phase: MetroPhase;
  dice: [number, number] | null;
  rolling: boolean;
  players: MetroPlayerState[];
  // 24-element parallel arrays (-1 = unowned, 0..3 = player idx)
  owners: number[];
  houses: number[]; // 0..3 houses, 4 = Tower
  mortgaged: number[]; // 0 or 1
  auction: MetroAuctionState | null;
  debt: MetroDebtState | null;
  trade: MetroTradeOffer | null;
  lastCard: { deck: "wire" | "audit"; id: number; title: string; text: string } | null;
  lastCallout: string;
  logs: string[];
  winnerIdx: number | null;
  isDraw: boolean;
  phaseDeadlineAt: number | null;
  tradeUsedThisTurn: boolean;
}

export interface MetroHostCheckpoint {
  snapshot: MetroSnapshot;
  seed: string;
  rngStep: number;
  wireOrder: number[];
  auditOrder: number[];
  wireCursor: number;
  auditCursor: number;
}

export type MetroIntent =
  | { type: "SET_SEATS"; seatCount: 2 | 3 | 4 }
  | { type: "SET_PRESET"; preset: MetroPreset }
  | { type: "SET_BOARD"; boardId: MetroBoardId }
  | { type: "ROLL" }
  | { type: "PAY_BAIL" }
  | { type: "USE_BAIL_PASS" }
  | { type: "BUY_DEED" }
  | { type: "START_AUCTION" }
  | { type: "AUCTION_BID"; amount: number }
  | { type: "AUCTION_PASS" }
  | { type: "BUILD_HOUSE"; tileIdx: number }
  | { type: "BUILD_PAIR"; district: MetroDistrict }
  | { type: "SELL_HOUSE"; tileIdx: number }
  | { type: "MORTGAGE"; tileIdx: number }
  | { type: "UNMORTGAGE"; tileIdx: number }
  | { type: "PAY_DEBT" }
  | { type: "AUTO_LIQUIDATE" }
  | { type: "DECLARE_BANKRUPTCY" }
  | { type: "PROPOSE_TRADE"; offer: Omit<MetroTradeOffer, "fromIdx"> }
  | { type: "RESPOND_TRADE"; accept: boolean }
  | { type: "END_TURN" };

export const METRO_SEAT_META = [
  { name: "AMBER", hex: "#f5c451", bot: "YOU", emblem: "1" },
  { name: "EMERALD", hex: "#34d399", bot: "LUNA", emblem: "2" },
  { name: "SKY", hex: "#38bdf8", bot: "NOVA", emblem: "3" },
  { name: "CORAL", hex: "#fb7185", bot: "KAI", emblem: "4" },
] as const;

export const BANK_HOUSE_CAP = 24;
export const BANK_TOWER_CAP = 8;
export const PAYDAY_PASS_BONUS = 150;
export const PAYDAY_LAND_BONUS = 200;
export const BAIL_FEE = 50;

export const DISTRICT_LABELS: Record<MetroDistrict, string> = {
  copper: "COPPER",
  sky: "SKYLINE",
  rose: "FOUNDRY",
  emerald: "EMERALD",
  violet: "OPERA",
  gold: "SOVEREIGN",
};

export interface MetroBoardMeta {
  id: MetroBoardId;
  label: string;
  short: string;
  tagline: string;
  accent: string;
  wireLabel: string;
  auditLabel: string;
  districtLabels: Record<MetroDistrict, string>;
}

export const METRO_BOARD_META: Record<MetroBoardId, MetroBoardMeta> = {
  metropolis: {
    id: "metropolis",
    label: "METROPOLIS NOIR",
    short: "METROPOLIS",
    tagline: "Press Row & Obsidian Skyscrapers",
    accent: "#f5c451",
    wireLabel: "PRESS WIRE",
    auditLabel: "CITY AUDIT",
    districtLabels: {
      copper: "COPPER",
      sky: "SKYLINE",
      rose: "FOUNDRY",
      emerald: "EMERALD",
      violet: "OPERA",
      gold: "SOVEREIGN",
    },
  },
  neotokyo: {
    id: "neotokyo",
    label: "NEO TOKYO",
    short: "NEO TOKYO",
    tagline: "Maglev Wards & Lantern Towers",
    accent: "#f43f5e",
    wireLabel: "AKIBA FEED",
    auditLabel: "MINISTRY AUDIT",
    districtLabels: {
      copper: "SHITAMACHI",
      sky: "ASAKUSA",
      rose: "SHIBUYA",
      emerald: "UENO GREEN",
      violet: "KABUKI",
      gold: "IMPERIAL",
    },
  },
  sovereign: {
    id: "sovereign",
    label: "SOVEREIGN BAY",
    short: "SOV. BAY",
    tagline: "Harbor Docks & Vault Quays",
    accent: "#38bdf8",
    wireLabel: "HARBOR LOG",
    auditLabel: "PORT CUSTOMS",
    districtLabels: {
      copper: "DRYDOCK",
      sky: "BEACON",
      rose: "WHARF",
      emerald: "ORCHID COVE",
      violet: "LIGHTHOUSE",
      gold: "VAULT BAY",
    },
  },
  shuffled: {
    id: "shuffled",
    label: "WILD ARCHIVE",
    short: "SHUFFLED",
    tagline: "Seeded Cross-City Remix Every Match",
    accent: "#34d399",
    wireLabel: "SYNDICATE WIRE",
    auditLabel: "GLOBAL AUDIT",
    districtLabels: {
      copper: "BRONZE",
      sky: "AZURE",
      rose: "CRIMSON",
      emerald: "VERDANT",
      violet: "VELVET",
      gold: "APEX GOLD",
    },
  },
};

type BoardNameMap = Partial<Record<number, { name: string; short: string }>>;

const NEO_TOKYO_NAMES: BoardNameMap = {
  0: { name: "SHINKANSEN", short: "PAYDAY" },
  1: { name: "KOENJI ALLEY", short: "KOENJI" },
  2: { name: "NAKANO ARCADE", short: "NAKANO" },
  3: { name: "YAMANOTE RAIL", short: "YMNOTE" },
  4: { name: "WARD LEVY", short: "WARD" },
  5: { name: "AKIBA FEED", short: "AKIBA" },
  6: { name: "SHINJUKU 7", short: "LOCK" },
  7: { name: "ASAKUSA GATE", short: "ASAKSA" },
  8: { name: "YANAKA LANE", short: "YANAKA" },
  9: { name: "SHINAGAWA GRID", short: "GRID" },
  10: { name: "SHIBUYA CROSS", short: "SHIBYA" },
  11: { name: "HARAJUKU PIER", short: "HARAJK" },
  12: { name: "GINZA PLAZA", short: "GINZA" },
  13: { name: "UENO GARDEN", short: "UENO" },
  14: { name: "OMOTESANDO", short: "OMOTE" },
  15: { name: "TOKYO FERRY", short: "FERRY" },
  16: { name: "KABUKI HALL", short: "KABUKI" },
  17: { name: "ROPPONGI LOFT", short: "ROPPNG" },
  18: { name: "SUBPOENA", short: "WARRNT" },
  19: { name: "MINISTRY AUDIT", short: "AUDIT" },
  20: { name: "GEISHA HYDRO", short: "HYDRO" },
  21: { name: "MINATO TAX", short: "MINATO" },
  22: { name: "AOYAMA CREST", short: "AOYAMA" },
  23: { name: "IMPERIAL CROWN", short: "CROWN" },
};

const SOVEREIGN_BAY_NAMES: BoardNameMap = {
  0: { name: "HARBOR PAY", short: "PAYDAY" },
  1: { name: "DRYDOCK ST", short: "DRYDOCK" },
  2: { name: "CANNERY ROW", short: "CANNRY" },
  3: { name: "CAUSEWAY LINE", short: "CAUSWY" },
  4: { name: "PORT TARIFF", short: "TARIFF" },
  5: { name: "HARBOR WIRE", short: "H.WIRE" },
  6: { name: "COAST BRIG 4", short: "LOCK" },
  7: { name: "SALT BASIN", short: "SALT" },
  8: { name: "BEACON AVE", short: "BEACON" },
  9: { name: "TIDAL TURBINE", short: "TIDAL" },
  10: { name: "MARINER WHARF", short: "WHARF" },
  11: { name: "GUILD QUAYS", short: "QUAYS" },
  12: { name: "MARINA PLAZA", short: "MARINA" },
  13: { name: "ORCHID COVE", short: "ORCHID" },
  14: { name: "EMERALD PIER", short: "E.PIER" },
  15: { name: "CLIPPER FERRY", short: "CLIPPR" },
  16: { name: "CAPTAIN OPERA", short: "CAPTN" },
  17: { name: "LIGHTHOUSE PT", short: "LIGHT" },
  18: { name: "WRIT OF SEIZURE", short: "WARRNT" },
  19: { name: "PORT CUSTOMS", short: "CUSTMS" },
  20: { name: "OFFSHORE WIND", short: "WIND" },
  21: { name: "HARBOR DUTY", short: "DUTY" },
  22: { name: "PLATINUM BAY", short: "PLATNM" },
  23: { name: "SOVEREIGN SPIRE", short: "SPIRE" },
};

const RENTS_EMPTY: readonly [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];

/**
 * Complete 24-tile 7x7 clockwise board starting at bottom-right Payday [6,6].
 * Every 2-deed color district sits side-by-side unbroken on one street edge.
 */
export const METRO_TILES: readonly MetroTileSpec[] = [
  { idx: 0, row: 6, col: 6, kind: "payday", name: "PAYDAY", short: "PAYDAY", colorHex: "#f5c451", price: 0, buildCost: 0, mortgage: 0, rents: RENTS_EMPTY },
  { idx: 1, row: 6, col: 5, kind: "street", name: "INK ALLEY", short: "INK", district: "copper", colorHex: "#d97706", price: 60, buildCost: 50, mortgage: 30, rents: [6, 12, 25, 65, 140, 260] },
  { idx: 2, row: 6, col: 4, kind: "street", name: "PRESS ROW", short: "PRSS", district: "copper", colorHex: "#d97706", price: 70, buildCost: 50, mortgage: 35, rents: [8, 16, 32, 80, 170, 300] },
  { idx: 3, row: 6, col: 3, kind: "transit", name: "CENTRAL RAIL", short: "RAIL", colorHex: "#a3a3a3", price: 160, buildCost: 0, mortgage: 80, rents: [35, 90, 90, 90, 90, 90] },
  { idx: 4, row: 6, col: 2, kind: "tax", name: "CITY LEVY", short: "LEVY", colorHex: "#f87171", price: 0, buildCost: 0, mortgage: 0, rents: RENTS_EMPTY, taxAmount: 80 },
  { idx: 5, row: 6, col: 1, kind: "wire", name: "PRESS WIRE", short: "WIRE", colorHex: "#fbbf24", price: 0, buildCost: 0, mortgage: 0, rents: RENTS_EMPTY },
  { idx: 6, row: 6, col: 0, kind: "lockup", name: "PRECINCT 7", short: "LOCK", colorHex: "#94a3b8", price: 0, buildCost: 0, mortgage: 0, rents: RENTS_EMPTY },
  { idx: 7, row: 5, col: 0, kind: "street", name: "GASLIGHT LN", short: "GAS", district: "sky", colorHex: "#38bdf8", price: 90, buildCost: 50, mortgage: 45, rents: [10, 20, 45, 110, 220, 380] },
  { idx: 8, row: 4, col: 0, kind: "street", name: "VELVET ARCADE", short: "VLVT", district: "sky", colorHex: "#38bdf8", price: 100, buildCost: 50, mortgage: 50, rents: [12, 24, 55, 130, 250, 420] },
  { idx: 9, row: 3, col: 0, kind: "utility", name: "METRO GRID", short: "GRID", colorHex: "#facc15", price: 140, buildCost: 0, mortgage: 70, rents: [4, 10, 10, 10, 10, 10] },
  { idx: 10, row: 2, col: 0, kind: "street", name: "BRASS FOUNDRY", short: "BRSS", district: "rose", colorHex: "#fb7185", price: 130, buildCost: 75, mortgage: 65, rents: [14, 28, 65, 155, 310, 520] },
  { idx: 11, row: 1, col: 0, kind: "street", name: "CLOCKWORK PIER", short: "PIER", district: "rose", colorHex: "#fb7185", price: 140, buildCost: 75, mortgage: 70, rents: [16, 32, 75, 175, 340, 560] },
  { idx: 12, row: 0, col: 0, kind: "plaza", name: "UNION PLAZA", short: "PLZA", colorHex: "#4ade80", price: 0, buildCost: 0, mortgage: 0, rents: RENTS_EMPTY },
  { idx: 13, row: 0, col: 1, kind: "street", name: "JADE EXCHANGE", short: "JADE", district: "emerald", colorHex: "#34d399", price: 170, buildCost: 100, mortgage: 85, rents: [18, 36, 85, 200, 390, 640] },
  { idx: 14, row: 0, col: 2, kind: "street", name: "NEON GARDEN", short: "NEON", district: "emerald", colorHex: "#34d399", price: 180, buildCost: 100, mortgage: 90, rents: [20, 40, 95, 220, 420, 680] },
  { idx: 15, row: 0, col: 3, kind: "transit", name: "HARBOR FERRY", short: "FERRY", colorHex: "#a3a3a3", price: 160, buildCost: 0, mortgage: 80, rents: [35, 90, 90, 90, 90, 90] },
  { idx: 16, row: 0, col: 4, kind: "street", name: "CRIMSON OPERA", short: "OPRA", district: "violet", colorHex: "#c084fc", price: 210, buildCost: 125, mortgage: 105, rents: [22, 44, 105, 245, 470, 760] },
  { idx: 17, row: 0, col: 5, kind: "street", name: "MIDNIGHT LOFT", short: "LOFT", district: "violet", colorHex: "#c084fc", price: 220, buildCost: 125, mortgage: 110, rents: [24, 48, 115, 265, 500, 800] },
  { idx: 18, row: 0, col: 6, kind: "warrant", name: "WARRANT", short: "WRNT", colorHex: "#f43f5e", price: 0, buildCost: 0, mortgage: 0, rents: RENTS_EMPTY },
  { idx: 19, row: 1, col: 6, kind: "audit", name: "CITY AUDIT", short: "AUDT", colorHex: "#38bdf8", price: 0, buildCost: 0, mortgage: 0, rents: RENTS_EMPTY },
  { idx: 20, row: 2, col: 6, kind: "utility", name: "STEAMWORKS", short: "STEM", colorHex: "#facc15", price: 140, buildCost: 0, mortgage: 70, rents: [4, 10, 10, 10, 10, 10] },
  { idx: 21, row: 3, col: 6, kind: "tax", name: "SYNDICATE TAX", short: "TAX", colorHex: "#f87171", price: 0, buildCost: 0, mortgage: 0, rents: RENTS_EMPTY, taxAmount: 120 },
  { idx: 22, row: 4, col: 6, kind: "street", name: "SILVER SUITES", short: "SLVR", district: "gold", colorHex: "#f5c451", price: 260, buildCost: 150, mortgage: 130, rents: [28, 56, 130, 300, 560, 900] },
  { idx: 23, row: 5, col: 6, kind: "street", name: "SOVEREIGN TWR", short: "SOVR", district: "gold", colorHex: "#f5c451", price: 300, buildCost: 150, mortgage: 150, rents: [35, 70, 160, 360, 650, 1000] },
];

function mapNamedBoard(map: BoardNameMap): MetroTileSpec[] {
  return METRO_TILES.map((t) => {
    const ov = map[t.idx];
    return ov ? { ...t, name: ov.name, short: ov.short } : t;
  });
}

const NEO_TOKYO_TILES: readonly MetroTileSpec[] = mapNamedBoard(NEO_TOKYO_NAMES);
const SOVEREIGN_BAY_TILES: readonly MetroTileSpec[] = mapNamedBoard(SOVEREIGN_BAY_NAMES);

export function getBoardTiles(boardId: MetroBoardId = "metropolis", boardSeed?: string): readonly MetroTileSpec[] {
  if (boardId === "neotokyo") return NEO_TOKYO_TILES;
  if (boardId === "sovereign") return SOVEREIGN_BAY_TILES;
  if (boardId === "shuffled") {
    const prng = mulberry32(hashSeed(boardSeed || "WILD-METRO"));
    const sourceBoards = [METRO_TILES, NEO_TOKYO_TILES, SOVEREIGN_BAY_TILES];
    const streetSlots: Array<[number, number]> = [
      [1, 2],
      [7, 8],
      [10, 11],
      [13, 14],
      [16, 17],
      [22, 23],
    ];
    const poolPairs = streetSlots.map((pair, slotIdx) => {
      const pick = sourceBoards[Math.floor(prng() * sourceBoards.length)];
      return {
        a: pick[pair[0]],
        b: pick[pair[1]],
        rank: slotIdx,
      };
    });
    const transitSrcA = sourceBoards[Math.floor(prng() * sourceBoards.length)][3];
    const transitSrcB = sourceBoards[Math.floor(prng() * sourceBoards.length)][15];
    const utilSrcA = sourceBoards[Math.floor(prng() * sourceBoards.length)][9];
    const utilSrcB = sourceBoards[Math.floor(prng() * sourceBoards.length)][20];

    const out = METRO_TILES.map((t) => ({ ...t }));
    streetSlots.forEach(([iA, iB], slotIdx) => {
      const picked = poolPairs[slotIdx];
      out[iA].name = picked.a.name;
      out[iA].short = picked.a.short;
      out[iB].name = picked.b.name;
      out[iB].short = picked.b.short;
    });
    out[3].name = transitSrcA.name;
    out[3].short = transitSrcA.short;
    out[15].name = transitSrcB.name;
    out[15].short = transitSrcB.short;
    out[9].name = utilSrcA.name;
    out[9].short = utilSrcA.short;
    out[20].name = utilSrcB.name;
    out[20].short = utilSrcB.short;
    return out;
  }
  return METRO_TILES;
}

export const WIRE_CARDS: readonly MetroCardSpec[] = [
  { id: 0, deck: "wire", title: "SYNDICATE DIVIDEND", text: "Front-page stock surge. Collect $100.", effect: { kind: "cash", delta: 100 } },
  { id: 1, deck: "wire", title: "EXPRESS DISPATCH", text: "Advance to PAYDAY. Collect $200.", effect: { kind: "advance", targetIdx: 0, paydayBonus: false } },
  { id: 2, deck: "wire", title: "OFF-THE-RECORD PASS", text: "Keep this Bail Pass to exit Precinct 7 free.", effect: { kind: "bail-pass" } },
  { id: 3, deck: "wire", title: "TRANSIT REROUTE", text: "Advance to nearest Transit Hub. Double rent if owned!", effect: { kind: "nearest-transit" } },
  { id: 4, deck: "wire", title: "PRESS EXCLUSIVES", text: "Syndication royalties! Collect $35 from each rival.", effect: { kind: "collect-each", perRival: 35 } },
  { id: 5, deck: "wire", title: "DISTRICT UPKEEP", text: "Civic inspectors call: pay $25/House & $75/Tower.", effect: { kind: "repairs", perHouse: 25, perTower: 75 } },
  { id: 6, deck: "wire", title: "SUBPOENA SERVED", text: "Go directly to Precinct 7 Lockup. Do not pass Payday.", effect: { kind: "lockup" } },
  { id: 7, deck: "wire", title: "CIVIC EXCISE", text: "Pay $45 press clearance levy to the Treasury.", effect: { kind: "cash", delta: -45 } },
];

export const AUDIT_CARDS: readonly MetroCardSpec[] = [
  { id: 0, deck: "audit", title: "TREASURY REBATE", text: "Overpayment refunded by City Hall. Collect $120.", effect: { kind: "cash", delta: 120 } },
  { id: 1, deck: "audit", title: "MUNICIPAL BOND", text: "Noir bond matures at par. Collect $75.", effect: { kind: "cash", delta: 75 } },
  { id: 2, deck: "audit", title: "FINE LEVIED", text: "Midnight noise citation. Pay $40.", effect: { kind: "cash", delta: -40 } },
  { id: 3, deck: "audit", title: "FACADE GRANT", text: "Urban renewal stipend awarded. Collect $50.", effect: { kind: "cash", delta: 50 } },
  { id: 4, deck: "audit", title: "WARDEN PARDON", text: "Keep this Bail Pass for instant Precinct 7 release.", effect: { kind: "bail-pass" } },
  { id: 5, deck: "audit", title: "STREET ASSESSMENT", text: "Pay $20 per House and $60 per Tower owned.", effect: { kind: "repairs", perHouse: 20, perTower: 60 } },
  { id: 6, deck: "audit", title: "COMPLIANCE FREEZE", text: "Pay $60 licensing audit fee.", effect: { kind: "cash", delta: -60 } },
  { id: 7, deck: "audit", title: "ARREST WARRANT", text: "Report directly to Precinct 7 Lockup.", effect: { kind: "lockup" } },
];

export function isOwnableTile(tile: MetroTileSpec): boolean {
  return tile.kind === "street" || tile.kind === "transit" || tile.kind === "utility";
}

export function getDistrictTiles(
  district: MetroDistrict,
  tiles: readonly MetroTileSpec[] = METRO_TILES,
): number[] {
  return tiles.filter((t) => t.district === district).map((t) => t.idx);
}

export function getDistrictSibling(
  tileIdx: number,
  tiles: readonly MetroTileSpec[] = METRO_TILES,
): number | null {
  const tile = tiles[tileIdx];
  if (!tile?.district) return null;
  const pair = getDistrictTiles(tile.district, tiles);
  return pair.find((idx) => idx !== tileIdx) ?? null;
}

export function ownsFullDistrict(snap: MetroSnapshot, pIdx: number, district: MetroDistrict): boolean {
  const tiles = getBoardTiles(snap.boardId, snap.boardSeed);
  const pair = getDistrictTiles(district, tiles);
  return pair.length === 2 && pair.every((idx) => snap.owners[idx] === pIdx);
}

export function districtHasAnyUnmortgagedFullSet(
  snap: MetroSnapshot,
  pIdx: number,
  district: MetroDistrict,
): boolean {
  const tiles = getBoardTiles(snap.boardId, snap.boardSeed);
  const pair = getDistrictTiles(district, tiles);
  return pair.length === 2 && pair.every((idx) => snap.owners[idx] === pIdx && snap.mortgaged[idx] === 0);
}

export function getUnmortgageCost(tile: MetroTileSpec): number {
  return Math.ceil((tile.mortgage * 1.1) / 5) * 5;
}

export function getBankSupply(snap: MetroSnapshot): { housesLeft: number; towersLeft: number } {
  let usedHouses = 0;
  let usedTowers = 0;
  for (let i = 0; i < 24; i++) {
    const h = snap.houses[i] ?? 0;
    if (h === 4) usedTowers += 1;
    else usedHouses += h;
  }
  return {
    housesLeft: Math.max(0, BANK_HOUSE_CAP - usedHouses),
    towersLeft: Math.max(0, BANK_TOWER_CAP - usedTowers),
  };
}

export function playerNetWorth(snap: MetroSnapshot, pIdx: number): number {
  const p = snap.players[pIdx];
  if (!p || p.bankrupt) return 0;
  const tiles = getBoardTiles(snap.boardId, snap.boardSeed);
  let worth = p.cash;
  for (let i = 0; i < 24; i++) {
    if (snap.owners[i] === pIdx) {
      const tile = tiles[i];
      worth += snap.mortgaged[i] ? tile.mortgage : tile.price;
      worth += (snap.houses[i] ?? 0) * Math.floor(tile.buildCost / 2);
    }
  }
  return worth;
}

export function computeMaxLiquidation(snap: MetroSnapshot, pIdx: number): number {
  const p = snap.players[pIdx];
  if (!p || p.bankrupt) return 0;
  const tiles = getBoardTiles(snap.boardId, snap.boardSeed);
  let cash = p.cash;
  for (let i = 0; i < 24; i++) {
    if (snap.owners[i] === pIdx) {
      const tile = tiles[i];
      cash += (snap.houses[i] ?? 0) * Math.floor(tile.buildCost / 2);
      if (snap.mortgaged[i] === 0) cash += tile.mortgage;
    }
  }
  return cash;
}

export function calculateTileRent(
  snap: MetroSnapshot,
  tileIdx: number,
  diceSum: number,
  transitMultiplier = 1,
): number {
  const tiles = getBoardTiles(snap.boardId, snap.boardSeed);
  const tile = tiles[tileIdx];
  const owner = snap.owners[tileIdx];
  if (owner < 0 || snap.mortgaged[tileIdx] === 1) return 0;

  if (tile.kind === "street") {
    const h = snap.houses[tileIdx] ?? 0;
    if (h > 0) return tile.rents[Math.min(5, h + 1)];
    const monopoly = tile.district ? ownsFullDistrict(snap, owner, tile.district) : false;
    return monopoly ? tile.rents[1] : tile.rents[0];
  }

  if (tile.kind === "transit") {
    const count = tiles.filter((t) => t.kind === "transit" && snap.owners[t.idx] === owner).length;
    const base = count >= 2 ? 90 : 35;
    return base * transitMultiplier;
  }

  if (tile.kind === "utility") {
    const count = tiles.filter((t) => t.kind === "utility" && snap.owners[t.idx] === owner).length;
    const mult = count >= 2 ? 10 : 4;
    return Math.max(2, diceSum) * mult;
  }

  return 0;
}

export function canBuildHouse(snap: MetroSnapshot, pIdx: number, tileIdx: number): { ok: boolean; reason?: string } {
  const tiles = getBoardTiles(snap.boardId, snap.boardSeed);
  const tile = tiles[tileIdx];
  const p = snap.players[pIdx];
  if (!tile || tile.kind !== "street" || !tile.district) return { ok: false, reason: "Not a street" };
  if (!p || p.bankrupt) return { ok: false, reason: "Out" };
  if (snap.owners[tileIdx] !== pIdx) return { ok: false, reason: "Not owned" };
  if (!districtHasAnyUnmortgagedFullSet(snap, pIdx, tile.district)) {
    return { ok: false, reason: "Own both unmortgaged" };
  }
  const cur = snap.houses[tileIdx] ?? 0;
  if (cur >= 4) return { ok: false, reason: "Max Tower built" };
  const sibIdx = getDistrictSibling(tileIdx, tiles);
  if (sibIdx !== null && cur > (snap.houses[sibIdx] ?? 0)) {
    return { ok: false, reason: "Build evenly on pair" };
  }
  const supply = getBankSupply(snap);
  if (cur < 3 && supply.housesLeft <= 0) return { ok: false, reason: "Bank out of Houses" };
  if (cur === 3 && supply.towersLeft <= 0) return { ok: false, reason: "Bank out of Towers" };
  if (p.cash < tile.buildCost) return { ok: false, reason: `Need $${tile.buildCost}` };
  return { ok: true };
}

export function canSellHouse(snap: MetroSnapshot, pIdx: number, tileIdx: number): { ok: boolean; reason?: string } {
  const tiles = getBoardTiles(snap.boardId, snap.boardSeed);
  const tile = tiles[tileIdx];
  if (!tile || tile.kind !== "street" || snap.owners[tileIdx] !== pIdx) return { ok: false };
  const cur = snap.houses[tileIdx] ?? 0;
  if (cur <= 0) return { ok: false };
  const sibIdx = getDistrictSibling(tileIdx, tiles);
  if (sibIdx !== null && cur < (snap.houses[sibIdx] ?? 0)) {
    return { ok: false, reason: "Sell evenly on pair" };
  }
  return { ok: true };
}

export function canMortgageTile(snap: MetroSnapshot, pIdx: number, tileIdx: number): { ok: boolean; reason?: string } {
  const tiles = getBoardTiles(snap.boardId, snap.boardSeed);
  const tile = tiles[tileIdx];
  if (!tile || !isOwnableTile(tile) || snap.owners[tileIdx] !== pIdx) return { ok: false };
  if (snap.mortgaged[tileIdx] === 1) return { ok: false, reason: "Already mortgaged" };
  if (tile.district) {
    const pair = getDistrictTiles(tile.district, tiles);
    if (pair.some((i) => (snap.houses[i] ?? 0) > 0)) {
      return { ok: false, reason: "Sell district houses first" };
    }
  }
  return { ok: true };
}

export function canUnmortgageTile(snap: MetroSnapshot, pIdx: number, tileIdx: number): { ok: boolean; reason?: string } {
  const tiles = getBoardTiles(snap.boardId, snap.boardSeed);
  const tile = tiles[tileIdx];
  const p = snap.players[pIdx];
  if (!tile || !p || snap.owners[tileIdx] !== pIdx || snap.mortgaged[tileIdx] === 0) return { ok: false };
  const cost = getUnmortgageCost(tile);
  if (p.cash < cost) return { ok: false, reason: `Need $${cost}` };
  return { ok: true };
}

export function canTradeTile(snap: MetroSnapshot, ownerIdx: number, tileIdx: number): boolean {
  const tiles = getBoardTiles(snap.boardId, snap.boardSeed);
  const tile = tiles[tileIdx];
  if (!tile || !isOwnableTile(tile)) return false;
  if (snap.owners[tileIdx] !== ownerIdx || snap.mortgaged[tileIdx] === 1) return false;
  if (tile.district) {
    const pair = getDistrictTiles(tile.district, tiles);
    if (pair.some((i) => (snap.houses[i] ?? 0) > 0)) return false;
  }
  return true;
}

/** Returns whichever deed in a completed monopoly should be built next for even progression. */
export function pickNextEvenBuildTile(snap: MetroSnapshot, pIdx: number, district: MetroDistrict): number | null {
  const tiles = getBoardTiles(snap.boardId, snap.boardSeed);
  const pair = getDistrictTiles(district, tiles);
  const sorted = [...pair].sort((a, b) => (snap.houses[a] ?? 0) - (snap.houses[b] ?? 0));
  for (const idx of sorted) {
    if (canBuildHouse(snap, pIdx, idx).ok) return idx;
  }
  return null;
}

export function applyBuildHouse(
  baseSnap: MetroSnapshot,
  actorIdx: number,
  tileIdx: number,
  seatLabelFn: (idx: number) => string,
): { snapshot: MetroSnapshot; builtTower: boolean } | null {
  if (!canBuildHouse(baseSnap, actorIdx, tileIdx).ok) return null;
  const next = cloneSnapshot(baseSnap);
  const tile = getBoardTiles(next.boardId, next.boardSeed)[tileIdx];
  next.players[actorIdx].cash -= tile.buildCost;
  next.houses[tileIdx] += 1;
  const level = next.houses[tileIdx];
  const tag = level === 4 ? "TOWER" : `HOUSE #${level}`;
  next.lastCallout = `${seatLabelFn(actorIdx)} BUILT ${tag} ON ${tile.short}`;
  next.logs = appendLog(next.logs, `${seatLabelFn(actorIdx)} BUILT ${tag} AT ${tile.name} (-$${tile.buildCost})`);
  return { snapshot: next, builtTower: level === 4 };
}

export function applySellHouse(
  baseSnap: MetroSnapshot,
  actorIdx: number,
  tileIdx: number,
  seatLabelFn: (idx: number) => string,
): MetroSnapshot | null {
  if (!canSellHouse(baseSnap, actorIdx, tileIdx).ok) return null;
  const next = cloneSnapshot(baseSnap);
  const tile = getBoardTiles(next.boardId, next.boardSeed)[tileIdx];
  const cur = next.houses[tileIdx] ?? 0;
  const halfCost = Math.floor(tile.buildCost / 2);
  let targetLevel = cur - 1;
  // Never exceed BANK_HOUSE_CAP when downgrading a Tower (4 -> 3 needs 3 houses in bank)
  if (cur === 4) {
    const supply = getBankSupply(next);
    targetLevel = Math.min(3, supply.housesLeft);
  }
  const soldLevels = cur - targetLevel;
  const refund = soldLevels * halfCost;
  next.houses[tileIdx] = targetLevel;
  next.players[actorIdx].cash += refund;
  next.lastCallout = `${seatLabelFn(actorIdx)} SOLD ${soldLevels > 1 ? "TOWER" : "UPGRADE"} ON ${tile.short} (+$${refund})`;
  next.logs = appendLog(next.logs, `${seatLabelFn(actorIdx)} SOLD ${soldLevels} LVL ON ${tile.name} (+$${refund})`);
  return next;
}

export function applyAutoLiquidate(
  baseSnap: MetroSnapshot,
  debtorIdx: number,
  seatLabelFn: (idx: number) => string,
): { snapshot: MetroSnapshot; continueRollMove?: number } {
  const debt = baseSnap.debt;
  if (baseSnap.phase !== "DEBT_SETTLE" || !debt || debt.debtorIdx !== debtorIdx) {
    return { snapshot: baseSnap };
  }
  let s = cloneSnapshot(baseSnap);
  const tiles = getBoardTiles(s.boardId, s.boardSeed);
  let safety = 0;
  while (s.players[debtorIdx].cash < debt.amount && safety < 60) {
    safety++;
    const step = pickBotLiquidationAction(s, debtorIdx);
    if (!step) break;
    if (step.kind === "SELL_HOUSE") {
      const res = applySellHouse(s, debtorIdx, step.tileIdx, seatLabelFn);
      if (!res) break;
      s = res;
    } else {
      const tile = tiles[step.tileIdx];
      s.mortgaged[step.tileIdx] = 1;
      s.players[debtorIdx].cash += tile.mortgage;
      s.logs = appendLog(s.logs, `${seatLabelFn(debtorIdx)} AUTO-MORTGAGED ${tile.name} (+$${tile.mortgage})`);
    }
  }
  if (s.players[debtorIdx].cash >= debt.amount) {
    return settleOrBankrupt(s, debtorIdx, false, seatLabelFn);
  }
  return { snapshot: s };
}

export function createInitialMetroState(
  seatCount: 2 | 3 | 4,
  preset: MetroPreset,
  rng: () => number,
  boardId: MetroBoardId = "metropolis",
  boardSeed?: string,
): MetroHostCheckpoint {
  const startCash = preset === "blitz" ? 1000 : 1200;
  const players: MetroPlayerState[] = Array.from({ length: seatCount }, (_, i) => ({
    seat: (i + 1) as 1 | 2 | 3 | 4,
    pos: 0,
    cash: startCash,
    inLockup: false,
    jailTurns: 0,
    bailPasses: 0,
    bankrupt: false,
  }));

  const owners = Array.from({ length: 24 }, () => -1);
  const houses = Array.from({ length: 24 }, () => 0);
  const mortgaged = Array.from({ length: 24 }, () => 0);

  // Deal 2 random unmortgaged deeds per seat in BLITZ without ever completing a pair for one seat
  if (preset === "blitz") {
    const streetsByDistrict: Record<MetroDistrict, number[]> = {
      copper: [1, 2],
      sky: [7, 8],
      rose: [10, 11],
      emerald: [13, 14],
      violet: [16, 17],
      gold: [22, 23],
    };
    const singles: number[] = [3, 9, 15, 20];
    const pickedPool: number[] = [];

    // Pick 1 random deed from each district (6 deeds) + special tiles (up to 4) so no one starts with a monopoly
    const districts: MetroDistrict[] = ["copper", "sky", "rose", "emerald", "violet", "gold"];
    for (const d of districts) {
      const pair = streetsByDistrict[d];
      const pickFirst = rng() < 0.5 ? 0 : 1;
      pickedPool.push(pair[pickFirst]);
    }
    const pool = [...pickedPool, ...singles];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    for (let pIdx = 0; pIdx < seatCount; pIdx++) {
      for (let slot = 0; slot < 2; slot++) {
        const tileIdx = pool[pIdx * 2 + slot];
        if (tileIdx !== undefined) owners[tileIdx] = pIdx;
      }
    }
  }

  const wireOrder = [0, 1, 2, 3, 4, 5, 6, 7];
  const auditOrder = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 7; i > 0; i--) {
    const j1 = Math.floor(rng() * (i + 1));
    [wireOrder[i], wireOrder[j1]] = [wireOrder[j1], wireOrder[i]];
    const j2 = Math.floor(rng() * (i + 1));
    [auditOrder[i], auditOrder[j2]] = [auditOrder[j2], auditOrder[i]];
  }

  const boardMeta = METRO_BOARD_META[boardId];
  const resolvedBoardSeed = boardSeed || (boardId === "shuffled" ? `MIX-${Math.floor(rng() * 999999)}` : undefined);

  const snapshot: MetroSnapshot = {
    v: 1,
    preset,
    boardId,
    boardSeed: resolvedBoardSeed,
    seatCount,
    round: 1,
    maxRounds: preset === "blitz" ? 20 : null,
    turnIdx: 0,
    doublesStreak: 0,
    rolledDoublesThisTurn: false,
    hasStarted: false,
    phase: "ROLL_OR_BAIL",
    dice: null,
    rolling: false,
    players,
    owners,
    houses,
    mortgaged,
    auction: null,
    debt: null,
    trade: null,
    lastCard: null,
    lastCallout: `${boardMeta.short} · ${preset === "blitz" ? "BLITZ 20R" : "CLASSIC"} · ${seatCount}P`,
    logs: [
      preset === "blitz"
        ? `${boardMeta.short} BLITZ (${seatCount}P · $1,000 + 2 DEEDS · 20R)`
        : `${boardMeta.short} CLASSIC (${seatCount}P · $1,200 · LAST TYCOON)`,
    ],
    winnerIdx: null,
    isDraw: false,
    phaseDeadlineAt: null,
    tradeUsedThisTurn: false,
  };

  return {
    snapshot,
    seed: "",
    rngStep: 0,
    wireOrder,
    auditOrder,
    wireCursor: 0,
    auditCursor: 0,
  };
}

function appendLog(logs: string[], entry: string): string[] {
  return [entry, ...logs].slice(0, 24);
}

export function findNextActiveSeat(players: MetroPlayerState[], fromIdx: number): number {
  for (let offset = 1; offset <= players.length; offset++) {
    const idx = (fromIdx + offset) % players.length;
    if (!players[idx].bankrupt) return idx;
  }
  return fromIdx;
}

function activePlayerCount(players: MetroPlayerState[]): number {
  return players.filter((p) => !p.bankrupt).length;
}

function resolveBlitzOrSurvivorWin(snap: MetroSnapshot): MetroSnapshot {
  const alive = snap.players
    .map((p, idx) => ({ p, idx }))
    .filter((entry) => !entry.p.bankrupt);

  if (alive.length === 1) {
    const winnerIdx = alive[0].idx;
    return {
      ...snap,
      phase: "GAME_OVER",
      winnerIdx,
      isDraw: false,
      phaseDeadlineAt: null,
      lastCallout: `P${winnerIdx + 1} SOLE TYCOON`,
      logs: appendLog(snap.logs, `P${winnerIdx + 1} OUTLASTS ALL RIVALS`),
    };
  }

  // Max rounds reached in BLITZ
  const ranked = alive
    .map((entry) => ({
      idx: entry.idx,
      worth: playerNetWorth(snap, entry.idx),
      cash: entry.p.cash,
    }))
    .sort((a, b) => b.worth - a.worth || b.cash - a.cash);

  const top = ranked[0];
  const tie = ranked.length > 1 && ranked[1].worth === top.worth && ranked[1].cash === top.cash;
  return {
    ...snap,
    phase: "GAME_OVER",
    winnerIdx: tie ? null : top.idx,
    isDraw: tie,
    phaseDeadlineAt: null,
    lastCallout: tie ? "ROUND 20 DEADLOCK" : `P${top.idx + 1} NET WORTH $${top.worth}`,
    logs: appendLog(
      snap.logs,
      tie ? `ROUND 20 COMPLETE — EQUAL NET WORTH $${top.worth}` : `ROUND 20 COMPLETE — P${top.idx + 1} LEADS ($${top.worth})`,
    ),
  };
}

export function advanceTurn(snap: MetroSnapshot, deadlineMs: number | null = null): MetroSnapshot {
  if (activePlayerCount(snap.players) <= 1) {
    return resolveBlitzOrSurvivorWin(snap);
  }

  const cur = snap.turnIdx;
  const nextIdx = findNextActiveSeat(snap.players, cur);
  const wrapped = nextIdx <= cur;
  const nextRound = wrapped ? snap.round + 1 : snap.round;

  if (snap.maxRounds !== null && nextRound > snap.maxRounds) {
    return resolveBlitzOrSurvivorWin({ ...snap, round: snap.maxRounds });
  }

  return {
    ...snap,
    turnIdx: nextIdx,
    round: nextRound,
    doublesStreak: 0,
    rolledDoublesThisTurn: false,
    phase: "ROLL_OR_BAIL",
    dice: null,
    rolling: false,
    auction: null,
    debt: null,
    trade: null,
    tradeUsedThisTurn: false,
    phaseDeadlineAt: deadlineMs,
    lastCallout: `P${nextIdx + 1} TURN`,
  };
}

export function cloneSnapshot(snap: MetroSnapshot): MetroSnapshot {
  return {
    ...snap,
    players: snap.players.map((p) => ({ ...p })),
    owners: [...snap.owners],
    houses: [...snap.houses],
    mortgaged: [...snap.mortgaged],
    dice: snap.dice ? [snap.dice[0], snap.dice[1]] : null,
    auction: snap.auction ? { ...snap.auction, passed: [...snap.auction.passed] } : null,
    debt: snap.debt ? { ...snap.debt } : null,
    trade: snap.trade
      ? { ...snap.trade, offerDeeds: [...snap.trade.offerDeeds], askDeeds: [...snap.trade.askDeeds] }
      : null,
    lastCard: snap.lastCard ? { ...snap.lastCard } : null,
    logs: [...snap.logs],
  };
}

export function finishPostAction(snap: MetroSnapshot): MetroSnapshot {
  const p = snap.players[snap.turnIdx];
  if (activePlayerCount(snap.players) <= 1) {
    return resolveBlitzOrSurvivorWin(snap);
  }
  if (p && !p.bankrupt && snap.rolledDoublesThisTurn && !p.inLockup) {
    return {
      ...snap,
      phase: "MANAGE",
      lastCallout: "DOUBLES — BUILD OR ROLL AGAIN",
    };
  }
  return {
    ...snap,
    phase: "MANAGE",
  };
}

export function resolveArrivalOnTile(
  baseSnap: MetroSnapshot,
  seatLabelFn: (idx: number) => string,
  drawDeck: (deck: "wire" | "audit") => MetroCardSpec,
  rollSum: number,
  options?: { transitMultiplier?: number },
): MetroSnapshot {
  let s = cloneSnapshot(baseSnap);
  const pIdx = s.turnIdx;
  const p = s.players[pIdx];
  const tiles = getBoardTiles(s.boardId, s.boardSeed);
  const tile = tiles[p.pos];
  const who = seatLabelFn(pIdx);

  if (tile.kind === "payday") {
    // Already received pass bonus during hop, add exact-land delta (+50 so total +200)
    const bonus = PAYDAY_LAND_BONUS - PAYDAY_PASS_BONUS;
    p.cash += bonus;
    s.lastCallout = `${who} LANDED ON ${tile.name} (+$${PAYDAY_LAND_BONUS} TOTAL)`;
    s.logs = appendLog(s.logs, `${who} LANDED ON ${tile.name} (+$${PAYDAY_LAND_BONUS})`);
    return finishPostAction(s);
  }

  if (tile.kind === "plaza" || tile.kind === "lockup") {
    s.lastCallout = `${who} VISITING ${tile.name}`;
    s.logs = appendLog(s.logs, `${who} AT ${tile.name}`);
    return finishPostAction(s);
  }

  if (tile.kind === "warrant") {
    p.pos = 6;
    p.inLockup = true;
    p.jailTurns = 0;
    s.rolledDoublesThisTurn = false;
    s.doublesStreak = 0;
    s.lastCallout = `${who} ARRESTED — ${tiles[6].name}!`;
    s.logs = appendLog(s.logs, `${who} SENT TO ${tiles[6].name} LOCKUP`);
    return advanceTurn(s);
  }

  if (tile.kind === "tax") {
    const fee = tile.taxAmount ?? 80;
    if (p.cash >= fee) {
      p.cash -= fee;
      s.lastCallout = `${who} PAID $${fee} ${tile.name}`;
      s.logs = appendLog(s.logs, `${who} PAID $${fee} (${tile.name})`);
      return finishPostAction(s);
    }
    s.debt = {
      debtorIdx: pIdx,
      creditorIdx: "BANK",
      amount: fee,
      reason: tile.name,
      afterDebtMode: "end-or-doubles",
    };
    s.phase = "DEBT_SETTLE";
    s.lastCallout = `${who} OWES $${fee} — RAISE FUNDS`;
    s.logs = appendLog(s.logs, `${who} MUST RAISE $${fee} FOR ${tile.name}`);
    return s;
  }

  if (tile.kind === "wire" || tile.kind === "audit") {
    const card = drawDeck(tile.kind);
    s.lastCard = { deck: card.deck, id: card.id, title: card.title, text: card.text };
    s.logs = appendLog(s.logs, `${who} DREW ${card.deck.toUpperCase()}: ${card.title}`);
    const eff = card.effect;

    if (eff.kind === "bail-pass") {
      p.bailPasses += 1;
      s.lastCallout = `${who} WON A BAIL PASS`;
      return finishPostAction(s);
    }
    if (eff.kind === "lockup") {
      p.pos = 6;
      p.inLockup = true;
      p.jailTurns = 0;
      s.rolledDoublesThisTurn = false;
      s.doublesStreak = 0;
      s.lastCallout = `${who} ORDERED TO PRECINCT 7!`;
      return advanceTurn(s);
    }
    if (eff.kind === "cash") {
      if (eff.delta >= 0) {
        p.cash += eff.delta;
        s.lastCallout = `${who} +$${eff.delta} (${card.title})`;
        return finishPostAction(s);
      }
      const fee = -eff.delta;
      if (p.cash >= fee) {
        p.cash -= fee;
        s.lastCallout = `${who} PAID $${fee} (${card.title})`;
        return finishPostAction(s);
      }
      s.debt = { debtorIdx: pIdx, creditorIdx: "BANK", amount: fee, reason: card.title, afterDebtMode: "end-or-doubles" };
      s.phase = "DEBT_SETTLE";
      s.lastCallout = `${who} OWES $${fee} — RAISE FUNDS`;
      return s;
    }
    if (eff.kind === "repairs") {
      let fee = 0;
      for (let i = 0; i < 24; i++) {
        if (s.owners[i] === pIdx) {
          const h = s.houses[i] ?? 0;
          if (h === 4) fee += eff.perTower;
          else fee += h * eff.perHouse;
        }
      }
      if (fee === 0) {
        s.lastCallout = `${who} NO BUILDINGS — $0 DUE`;
        return finishPostAction(s);
      }
      if (p.cash >= fee) {
        p.cash -= fee;
        s.lastCallout = `${who} PAID $${fee} UPKEEP`;
        return finishPostAction(s);
      }
      s.debt = { debtorIdx: pIdx, creditorIdx: "BANK", amount: fee, reason: card.title, afterDebtMode: "end-or-doubles" };
      s.phase = "DEBT_SETTLE";
      s.lastCallout = `${who} OWES $${fee} — RAISE FUNDS`;
      return s;
    }
    if (eff.kind === "collect-each") {
      let total = 0;
      s.players.forEach((other, idx) => {
        if (idx === pIdx || other.bankrupt) return;
        const paid = Math.min(other.cash, eff.perRival);
        other.cash -= paid;
        total += paid;
      });
      p.cash += total;
      s.lastCallout = `${who} COLLECTED +$${total} FROM RIVALS`;
      return finishPostAction(s);
    }
    if (eff.kind === "advance") {
      if (eff.paydayBonus && eff.targetIdx < p.pos) p.cash += PAYDAY_PASS_BONUS;
      p.pos = eff.targetIdx;
      if (eff.targetIdx === 0) {
        p.cash += PAYDAY_LAND_BONUS;
        s.lastCallout = `${who} EXPRESS TO PAYDAY (+$${PAYDAY_LAND_BONUS})`;
        return finishPostAction(s);
      }
      return resolveArrivalOnTile(s, seatLabelFn, drawDeck, rollSum);
    }
    if (eff.kind === "nearest-transit") {
      const target = tiles.find((t) => t.idx > p.pos && t.kind === "transit")?.idx ?? 3;
      if (target < p.pos) p.cash += PAYDAY_PASS_BONUS;
      p.pos = target;
      return resolveArrivalOnTile(s, seatLabelFn, drawDeck, rollSum, { transitMultiplier: 2 });
    }
  }

  // Ownable deed: street / transit / utility
  const owner = s.owners[p.pos];
  if (owner === -1) {
    if (p.cash >= tile.price) {
      s.phase = "BUY_OR_AUCTION";
      s.lastCallout = `${tile.name} AVAILABLE ($${tile.price})`;
      return s;
    }
    s = startTileAuction(s, p.pos, seatLabelFn);
    s.logs = appendLog(s.logs, `${who} SHORT ON CASH — ${tile.name} TO AUCTION`);
    return s;
  }

  if (owner === pIdx) {
    s.lastCallout = `${who} ON OWN PROPERTY`;
    return finishPostAction(s);
  }

  if (s.mortgaged[p.pos] === 1) {
    s.lastCallout = `${tile.name} MORTGAGED ($0 RENT)`;
    return finishPostAction(s);
  }

  const rent = calculateTileRent(s, p.pos, rollSum, options?.transitMultiplier ?? 1);
  const ownerName = seatLabelFn(owner);
  if (p.cash >= rent) {
    p.cash -= rent;
    s.players[owner].cash += rent;
    s.lastCallout = `-$${rent} RENT -> ${ownerName}`;
    s.logs = appendLog(s.logs, `${who} PAID $${rent} RENT TO ${ownerName}`);
    return finishPostAction(s);
  }

  s.debt = {
    debtorIdx: pIdx,
    creditorIdx: owner,
    amount: rent,
    reason: `RENT ON ${tile.name}`,
    afterDebtMode: "end-or-doubles",
  };
  s.phase = "DEBT_SETTLE";
  s.lastCallout = `${who} OWES ${ownerName} $${rent}`;
  s.logs = appendLog(s.logs, `${who} SHORT ON $${rent} RENT -> LIQUIDATE`);
  return s;
}

export function startTileAuction(
  baseSnap: MetroSnapshot,
  tileIdx: number,
  seatLabelFn: (idx: number) => string,
): MetroSnapshot {
  const s = cloneSnapshot(baseSnap);
  const tile = getBoardTiles(s.boardId, s.boardSeed)[tileIdx];
  const minBid = Math.max(10, Math.floor((tile.price * 0.5) / 5) * 5);
  const passed = s.players.map((p) => p.bankrupt);
  const startTurn = findNextActiveSeat(s.players, s.turnIdx);
  s.phase = "AUCTION";
  s.auction = {
    tileIdx,
    minBid,
    highBid: 0,
    highIdx: null,
    turnIdx: startTurn,
    passed,
  };
  s.lastCallout = `AUCTION: ${tile.name} (START $${minBid})`;
  s.logs = appendLog(s.logs, `${seatLabelFn(s.turnIdx)} SENT ${tile.name} TO AUCTION ($${minBid}+)`);
  return s;
}

export function applyAuctionAction(
  baseSnap: MetroSnapshot,
  actorIdx: number,
  action: { type: "BID"; amount: number } | { type: "PASS" },
  seatLabelFn: (idx: number) => string,
): MetroSnapshot {
  const s = cloneSnapshot(baseSnap);
  if (s.phase !== "AUCTION" || !s.auction || s.auction.turnIdx !== actorIdx) return baseSnap;
  const a = s.auction;
  const actor = s.players[actorIdx];
  if (!actor || actor.bankrupt || a.passed[actorIdx]) return baseSnap;

  const tile = getBoardTiles(s.boardId, s.boardSeed)[a.tileIdx];

  if (action.type === "BID") {
    const minRequired = a.highIdx === null ? a.minBid : a.highBid + 5;
    const bidAmt = Math.floor(action.amount);
    if (bidAmt < minRequired || actor.cash < bidAmt) return baseSnap;
    a.highBid = bidAmt;
    a.highIdx = actorIdx;
    s.lastCallout = `${seatLabelFn(actorIdx)} BID $${bidAmt}`;
  } else {
    a.passed[actorIdx] = true;
    s.lastCallout = `${seatLabelFn(actorIdx)} PASSED AUCTION`;
  }

  // Determine remaining active bidders (non-bankrupt & not passed)
  const contenders = s.players
    .map((p, idx) => (!p.bankrupt && !a.passed[idx] ? idx : -1))
    .filter((idx) => idx !== -1);

  const highWinnerSoleContender =
    a.highIdx !== null && contenders.length === 1 && contenders[0] === a.highIdx;

  if (contenders.length === 0 || highWinnerSoleContender) {
    if (a.highIdx !== null && a.highBid > 0) {
      s.players[a.highIdx].cash -= a.highBid;
      s.owners[a.tileIdx] = a.highIdx;
      const winName = seatLabelFn(a.highIdx);
      s.lastCallout = `${winName} WON ${tile.short} FOR $${a.highBid}!`;
      s.logs = appendLog(s.logs, `${winName} BOUGHT ${tile.name} AT AUCTION ($${a.highBid})`);
    } else {
      s.lastCallout = `${tile.short} PASSED — STAYS WITH BANK`;
      s.logs = appendLog(s.logs, `NO BIDS ON ${tile.name} — RETURNED TO BANK`);
    }
    s.auction = null;
    return finishPostAction(s);
  }

  // Advance auction turn clockwise among contenders
  for (let offset = 1; offset <= s.players.length; offset++) {
    const candidate = (actorIdx + offset) % s.players.length;
    if (!s.players[candidate].bankrupt && !a.passed[candidate]) {
      a.turnIdx = candidate;
      break;
    }
  }
  return s;
}

export function settleOrBankrupt(
  baseSnap: MetroSnapshot,
  debtorIdx: number,
  declareBankrupt: boolean,
  seatLabelFn: (idx: number) => string,
): { snapshot: MetroSnapshot; continueRollMove?: number } {
  const s = cloneSnapshot(baseSnap);
  const debt = s.debt;
  if (s.phase !== "DEBT_SETTLE" || !debt || debt.debtorIdx !== debtorIdx) return { snapshot: baseSnap };
  const debtor = s.players[debtorIdx];
  if (!debtor || debtor.bankrupt) return { snapshot: baseSnap };

  if (!declareBankrupt && debtor.cash >= debt.amount) {
    debtor.cash -= debt.amount;
    if (debt.creditorIdx !== "BANK") {
      s.players[debt.creditorIdx].cash += debt.amount;
      s.logs = appendLog(s.logs, `${seatLabelFn(debtorIdx)} PAID $${debt.amount} TO ${seatLabelFn(debt.creditorIdx)}`);
    } else {
      s.logs = appendLog(s.logs, `${seatLabelFn(debtorIdx)} SETTLED $${debt.amount} DEBT`);
    }
    s.debt = null;
    s.lastCallout = `DEBT CLEARED (-$${debt.amount})`;
    if (debt.afterDebtMode === "jail-roll-move" && debt.pendingRollSum) {
      debtor.inLockup = false;
      debtor.jailTurns = 0;
      return { snapshot: s, continueRollMove: debt.pendingRollSum };
    }
    return { snapshot: finishPostAction(s) };
  }

  if (!declareBankrupt) return { snapshot: baseSnap };

  // Insolvency liquidation: auto-sell houses first, transfer remaining cash + deeds
  const tiles = getBoardTiles(s.boardId, s.boardSeed);
  let raisedCash = debtor.cash;
  for (let i = 0; i < 24; i++) {
    if (s.owners[i] === debtorIdx) {
      raisedCash += (s.houses[i] ?? 0) * Math.floor(tiles[i].buildCost / 2);
      s.houses[i] = 0;
    }
  }
  const transferPasses = debtor.bailPasses;
  debtor.cash = 0;
  debtor.bailPasses = 0;
  debtor.inLockup = false;
  debtor.bankrupt = true;

  if (debt.creditorIdx !== "BANK") {
    s.players[debt.creditorIdx].cash += raisedCash;
    s.players[debt.creditorIdx].bailPasses += transferPasses;
    for (let i = 0; i < 24; i++) {
      if (s.owners[i] === debtorIdx) s.owners[i] = debt.creditorIdx;
    }
    s.logs = appendLog(
      s.logs,
      `${seatLabelFn(debtorIdx)} BANKRUPT! ASSETS -> ${seatLabelFn(debt.creditorIdx)}`,
    );
  } else {
    for (let i = 0; i < 24; i++) {
      if (s.owners[i] === debtorIdx) {
        s.owners[i] = -1;
        s.mortgaged[i] = 0;
      }
    }
    s.logs = appendLog(s.logs, `${seatLabelFn(debtorIdx)} BANKRUPT TO BANK!`);
  }

  s.debt = null;
  s.lastCallout = `${seatLabelFn(debtorIdx)} INSOLVENT`;
  if (activePlayerCount(s.players) <= 1) {
    return { snapshot: resolveBlitzOrSurvivorWin(s) };
  }
  return { snapshot: advanceTurn(s) };
}

export function applyTradeResponse(
  baseSnap: MetroSnapshot,
  responderIdx: number,
  accept: boolean,
  seatLabelFn: (idx: number) => string,
): MetroSnapshot {
  const s = cloneSnapshot(baseSnap);
  const tr = s.trade;
  if (s.phase !== "TRADE_RESPONSE" || !tr || tr.toIdx !== responderIdx) return baseSnap;

  const fromP = s.players[tr.fromIdx];
  const toP = s.players[tr.toIdx];
  const returnPhase: MetroPhase = s.dice !== null ? "MANAGE" : "ROLL_OR_BAIL";

  if (!fromP || !toP || fromP.bankrupt || toP.bankrupt) {
    s.trade = null;
    s.phase = returnPhase;
    return s;
  }

  if (!accept) {
    s.trade = null;
    s.tradeUsedThisTurn = false;
    s.phase = returnPhase;
    s.lastCallout = `${seatLabelFn(responderIdx)} DECLINED TRADE`;
    s.logs = appendLog(s.logs, `${seatLabelFn(responderIdx)} DECLINED TRADE`);
    return s;
  }

  const valid =
    fromP.cash >= tr.offerCash &&
    toP.cash >= tr.askCash &&
    tr.offerDeeds.every((id) => canTradeTile(s, tr.fromIdx, id)) &&
    tr.askDeeds.every((id) => canTradeTile(s, tr.toIdx, id));

  if (!valid) {
    s.trade = null;
    s.phase = returnPhase;
    return s;
  }

  fromP.cash = fromP.cash - tr.offerCash + tr.askCash;
  toP.cash = toP.cash - tr.askCash + tr.offerCash;
  tr.offerDeeds.forEach((id) => {
    s.owners[id] = tr.toIdx;
  });
  tr.askDeeds.forEach((id) => {
    s.owners[id] = tr.fromIdx;
  });

  s.trade = null;
  s.phase = returnPhase;
  s.lastCallout = `DEAL CLOSED: ${seatLabelFn(tr.fromIdx)} <-> ${seatLabelFn(tr.toIdx)}`;
  s.logs = appendLog(s.logs, `TRADE COMPLETED (${seatLabelFn(tr.fromIdx)} <-> ${seatLabelFn(tr.toIdx)})`);
  return s;
}

// =============================================================================
// BOT INTELLIGENCE (Auction WTP, Buy/Build/Liquidate & Trade Evaluation)
// =============================================================================

export function computeBotBuyDecision(
  snap: MetroSnapshot,
  botIdx: number,
  tileIdx: number,
  difficulty: "casual" | "tactical" | "ruthless",
): boolean {
  const bot = snap.players[botIdx];
  const tiles = getBoardTiles(snap.boardId, snap.boardSeed);
  const tile = tiles[tileIdx];
  if (!bot || bot.cash < tile.price) return false;
  const reserve = difficulty === "casual" ? 120 : difficulty === "tactical" ? 70 : 40;
  if (tile.district) {
    const sib = getDistrictSibling(tileIdx, tiles);
    const completesMine = sib !== null && snap.owners[sib] === botIdx;
    const blocksRival = sib !== null && snap.owners[sib] !== -1 && snap.owners[sib] !== botIdx;
    if (completesMine || (difficulty !== "casual" && blocksRival)) {
      return bot.cash >= tile.price;
    }
  }
  return bot.cash - tile.price >= reserve || tile.kind === "transit";
}

export function computeBotAuctionBid(
  snap: MetroSnapshot,
  botIdx: number,
  difficulty: "casual" | "tactical" | "ruthless",
): { type: "BID"; amount: number } | { type: "PASS" } {
  const a = snap.auction;
  const bot = snap.players[botIdx];
  if (!a || !bot) return { type: "PASS" };
  const tiles = getBoardTiles(snap.boardId, snap.boardSeed);
  const tile = tiles[a.tileIdx];
  const minRequired = a.highIdx === null ? a.minBid : a.highBid + 5;

  let mult = difficulty === "casual" ? 0.85 : difficulty === "tactical" ? 1.05 : 1.15;
  if (tile.district) {
    const sib = getDistrictSibling(a.tileIdx, tiles);
    const completesMine = sib !== null && snap.owners[sib] === botIdx;
    const blocksRival = sib !== null && snap.owners[sib] !== -1 && snap.owners[sib] !== botIdx;
    if (completesMine) mult = difficulty === "casual" ? 1.15 : difficulty === "tactical" ? 1.45 : 1.7;
    else if (blocksRival && difficulty !== "casual") mult = difficulty === "tactical" ? 1.25 : 1.45;
  } else if (tile.kind === "transit") {
    const hasOtherTransit = tiles.some((t) => t.kind === "transit" && t.idx !== tile.idx && snap.owners[t.idx] === botIdx);
    if (hasOtherTransit) mult = difficulty === "casual" ? 1.1 : 1.4;
  } else if (tile.kind === "utility") {
    const hasOtherUtil = tiles.some((t) => t.kind === "utility" && t.idx !== tile.idx && snap.owners[t.idx] === botIdx);
    if (hasOtherUtil) mult = difficulty === "casual" ? 1.05 : 1.3;
  }

  const reserve = difficulty === "ruthless" ? 30 : 80;
  const maxWtp = Math.min(bot.cash - reserve, Math.round(tile.price * mult));
  if (minRequired <= maxWtp && bot.cash >= minRequired) {
    return { type: "BID", amount: minRequired };
  }
  return { type: "PASS" };
}

export function pickBotLiquidationAction(
  snap: MetroSnapshot,
  botIdx: number,
): { kind: "SELL_HOUSE" | "MORTGAGE"; tileIdx: number } | null {
  const tiles = getBoardTiles(snap.boardId, snap.boardSeed);
  const singletonMortgages: Array<{ idx: number; price: number }> = [];
  const monopolyMortgages: Array<{ idx: number; price: number }> = [];

  for (let i = 0; i < 24; i++) {
    if (canMortgageTile(snap, botIdx, i).ok) {
      const t = tiles[i];
      const hasPair = t.district ? ownsFullDistrict(snap, botIdx, t.district) : false;
      if (hasPair) monopolyMortgages.push({ idx: i, price: t.price });
      else singletonMortgages.push({ idx: i, price: t.price });
    }
  }
  // 1. Preserve monopoly houses by mortgaging loose non-monopoly deeds first
  singletonMortgages.sort((a, b) => a.price - b.price);
  if (singletonMortgages.length > 0) {
    return { kind: "MORTGAGE", tileIdx: singletonMortgages[0].idx };
  }
  // 2. Downgrade built houses/towers legally (even-sell enforced)
  for (let i = 0; i < 24; i++) {
    if (canSellHouse(snap, botIdx, i).ok) {
      return { kind: "SELL_HOUSE", tileIdx: i };
    }
  }
  // 3. Last resort: mortgage cleared monopoly deeds
  monopolyMortgages.sort((a, b) => a.price - b.price);
  if (monopolyMortgages.length > 0) {
    return { kind: "MORTGAGE", tileIdx: monopolyMortgages[0].idx };
  }
  return null;
}

export function pickBotManageAction(
  snap: MetroSnapshot,
  botIdx: number,
  difficulty: "casual" | "tactical" | "ruthless",
): { kind: "BUILD_HOUSE" | "UNMORTGAGE"; tileIdx: number } | null {
  const bot = snap.players[botIdx];
  if (!bot) return null;
  const tiles = getBoardTiles(snap.boardId, snap.boardSeed);
  const reserve = difficulty === "casual" ? 180 : difficulty === "tactical" ? 110 : 65;

  // Build highest-value legal street first while keeping cash reserve
  const buildOpts: number[] = [];
  for (let i = 23; i >= 0; i--) {
    if (canBuildHouse(snap, botIdx, i).ok && bot.cash - tiles[i].buildCost >= reserve) {
      buildOpts.push(i);
    }
  }
  if (buildOpts.length > 0) return { kind: "BUILD_HOUSE", tileIdx: buildOpts[0] };

  // Unmortgage valuable pairs if flush with cash
  for (let i = 23; i >= 0; i--) {
    if (canUnmortgageTile(snap, botIdx, i).ok && bot.cash - getUnmortgageCost(tiles[i]) >= reserve) {
      return { kind: "UNMORTGAGE", tileIdx: i };
    }
  }
  return null;
}

export function evaluateBotTradeOffer(
  snap: MetroSnapshot,
  offer: MetroTradeOffer,
  difficulty: "casual" | "tactical" | "ruthless",
): boolean {
  const tiles = getBoardTiles(snap.boardId, snap.boardSeed);
  const valueForSeat = (deeds: number[], cashDelta: number, perspectiveIdx: number): number => {
    let score = cashDelta;
    for (const id of deeds) {
      const t = tiles[id];
      let v = t.price;
      if (t.district) {
        const sib = getDistrictSibling(id, tiles);
        if (sib !== null && (snap.owners[sib] === perspectiveIdx || deeds.includes(sib))) {
          v *= 1.85;
        }
      }
      score += v;
    }
    return score;
  };

  const botIdx = offer.toIdx;
  const gained = valueForSeat(offer.offerDeeds, offer.offerCash, botIdx);
  // Protect against giving proposer a cheap monopoly without premium payment
  const lostVsProposer = Math.max(
    valueForSeat(offer.askDeeds, offer.askCash, botIdx),
    difficulty === "casual" ? 0 : valueForSeat(offer.askDeeds, offer.askCash, offer.fromIdx) * 0.92,
  );
  const factor = difficulty === "ruthless" ? 1.1 : difficulty === "tactical" ? 1.0 : 0.9;
  return gained >= lostVsProposer * factor;
}
