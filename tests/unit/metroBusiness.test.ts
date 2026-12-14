import { describe, expect, it } from "vitest";
import {
  applyAuctionAction,
  applyAutoLiquidate,
  applyBuildHouse,
  applySellHouse,
  applyTradeResponse,
  BANK_HOUSE_CAP,
  calculateTileRent,
  canBuildHouse,
  canMortgageTile,
  canSellHouse,
  computeMaxLiquidation,
  createInitialMetroState,
  getBoardTiles,
  getDistrictTiles,
  getUnmortgageCost,
  METRO_BOARD_META,
  METRO_TILES,
  ownsFullDistrict,
  pickNextEvenBuildTile,
  playerNetWorth,
  resolveArrivalOnTile,
  settleOrBankrupt,
  startTileAuction,
  WIRE_CARDS,
} from "@/lib/games/metroBusinessEngine";
import { hashSeed, mulberry32 } from "@/lib/games/rng";

const labelSeat = (idx: number) => `P${idx + 1}`;

describe("Metro Business 24-tile board & economy", () => {
  it("maps all 24 tiles uniquely around a 7x7 perimeter with paired unbroken districts", () => {
    expect(METRO_TILES).toHaveLength(24);
    const coords = new Set<string>();
    for (const tile of METRO_TILES) {
      const onPerimeter = tile.row === 0 || tile.row === 6 || tile.col === 0 || tile.col === 6;
      expect(onPerimeter).toBe(true);
      coords.add(`${tile.row},${tile.col}`);
    }
    expect(coords.size).toBe(24);

    for (const district of ["copper", "sky", "rose", "emerald", "violet", "gold"] as const) {
      const pair = getDistrictTiles(district);
      expect(pair).toHaveLength(2);
      expect(Math.abs(pair[0] - pair[1])).toBe(1);
    }
  });

  it("deals 2 non-monopoly starter deeds per player in Blitz mode", () => {
    const rng = mulberry32(hashSeed("BLITZ-CHECK-1"));
    const cp = createInitialMetroState(4, "blitz", rng);
    const s = cp.snapshot;
    expect(s.players).toHaveLength(4);
    expect(s.maxRounds).toBe(20);
    for (let pIdx = 0; pIdx < 4; pIdx++) {
      expect(s.players[pIdx].cash).toBe(1000);
      expect(s.owners.filter((o) => o === pIdx)).toHaveLength(2);
      for (const d of ["copper", "sky", "rose", "emerald", "violet", "gold"] as const) {
        expect(ownsFullDistrict(s, pIdx, d)).toBe(false);
      }
    }
  });

  it("enforces monopoly pair doubling, even builds, houses/tower caps, and mortgage math", () => {
    const rng = mulberry32(hashSeed("BUILD-RULES"));
    const s = createInitialMetroState(2, "classic", rng).snapshot;
    s.players[0].cash = 5000;
    s.owners[1] = 0; // INK ALLEY (Copper)

    // Base rent with 1 tile
    expect(calculateTileRent(s, 1, 7)).toBe(6);
    expect(canBuildHouse(s, 0, 1).ok).toBe(false);

    // Complete Copper monopoly
    s.owners[2] = 0; // PRESS ROW
    expect(calculateTileRent(s, 1, 7)).toBe(12);
    expect(canBuildHouse(s, 0, 1).ok).toBe(true);

    // Build 1 house on tile 1; must build tile 2 before tile 1 gets 2nd house
    s.houses[1] = 1;
    expect(calculateTileRent(s, 1, 7)).toBe(25);
    expect(canBuildHouse(s, 0, 1).ok).toBe(false);
    expect(canBuildHouse(s, 0, 2).ok).toBe(true);

    s.houses[2] = 1;
    // Cannot mortgage when district has houses
    expect(canMortgageTile(s, 0, 1).ok).toBe(false);
    // Even sell
    s.houses[1] = 2;
    expect(canSellHouse(s, 0, 2).ok).toBe(false);
    expect(canSellHouse(s, 0, 1).ok).toBe(true);

    // Unmortgage rounds 10% up to nearest $5
    expect(getUnmortgageCost(METRO_TILES[1])).toBe(35); // 30 * 1.1 = 33 -> 35
    expect(BANK_HOUSE_CAP).toBe(24);
  });

  it("resolves auctions cleanly when all other contenders pass or no bids are placed", () => {
    const rng = mulberry32(hashSeed("AUCTION-TEST"));
    let s = createInitialMetroState(3, "classic", rng).snapshot;
    s = startTileAuction(s, 13, labelSeat); // JADE EXCHANGE ($170, minBid $85)
    expect(s.phase).toBe("AUCTION");
    expect(s.auction?.minBid).toBe(85);
    expect(s.auction?.turnIdx).toBe(1);

    // P2 bids $85, P3 passes, P1 passes -> P2 wins immediately as sole non-passed high bidder
    s = applyAuctionAction(s, 1, { type: "BID", amount: 85 }, labelSeat);
    s = applyAuctionAction(s, 2, { type: "PASS" }, labelSeat);
    s = applyAuctionAction(s, 0, { type: "PASS" }, labelSeat);

    expect(s.phase).toBe("MANAGE");
    expect(s.owners[13]).toBe(1);
    expect(s.players[1].cash).toBe(1200 - 85);

    // No-bid auction returns deed to bank
    s.turnIdx = 0;
    let s2 = startTileAuction(s, 23, labelSeat);
    s2 = applyAuctionAction(s2, 1, { type: "PASS" }, labelSeat);
    s2 = applyAuctionAction(s2, 2, { type: "PASS" }, labelSeat);
    s2 = applyAuctionAction(s2, 0, { type: "PASS" }, labelSeat);
    expect(s2.phase).toBe("MANAGE");
    expect(s2.owners[23]).toBe(-1);
  });

  it("handles debt settlement, rival bankruptcy cascade, and trade swaps accurately", () => {
    const rng = mulberry32(hashSeed("DEBT-BANKRUPT"));
    let s = createInitialMetroState(2, "classic", rng).snapshot;
    // Give P2 Sovereign Tower with a Tower ($1000 rent)
    s.owners[22] = 1;
    s.owners[23] = 1;
    s.houses[22] = 4;
    s.houses[23] = 4;
    s.owners[1] = 0; // P1 holds INK ALLEY
    s.players[0].cash = 50;
    s.players[0].pos = 23;
    s.turnIdx = 0;

    s = resolveArrivalOnTile(s, labelSeat, () => WIRE_CARDS[0], 8);
    expect(s.phase).toBe("DEBT_SETTLE");
    expect(s.debt?.amount).toBe(1000);
    expect(computeMaxLiquidation(s, 0)).toBe(80); // $50 + $30 mortgage < $1000

    const { snapshot: ended } = settleOrBankrupt(s, 0, true, labelSeat);
    expect(ended.phase).toBe("GAME_OVER");
    expect(ended.winnerIdx).toBe(1);
    expect(ended.owners[1]).toBe(1); // transferred to creditor P2
    expect(ended.players[1].cash).toBe(1250);

    // Verify trade settlement keeps net worth conserved
    let tSnap = createInitialMetroState(2, "classic", rng).snapshot;
    tSnap.owners[1] = 0;
    tSnap.owners[2] = 1;
    tSnap.phase = "TRADE_RESPONSE";
    tSnap.trade = {
      fromIdx: 0,
      toIdx: 1,
      offerCash: 100,
      offerDeeds: [],
      askCash: 0,
      askDeeds: [2],
    };
    const totalBefore = playerNetWorth(tSnap, 0) + playerNetWorth(tSnap, 1);
    tSnap = applyTradeResponse(tSnap, 1, true, labelSeat);
    expect(tSnap.owners[2]).toBe(0);
    expect(playerNetWorth(tSnap, 0) + playerNetWorth(tSnap, 1)).toBe(totalBefore);
  });

  it("serializes compactly well within Cloudflare relay packet size caps", () => {
    const rng = mulberry32(hashSeed("SIZE-CHECK"));
    const s = createInitialMetroState(4, "blitz", rng).snapshot;
    s.logs = Array.from({ length: 6 }, (_, i) => `LOG ENTRY ${i}: P1 BOUGHT SOVEREIGN TWR FOR $300`);
    const bytes = new TextEncoder().encode(JSON.stringify({ kind: "GAME_STATE", gameId: "metro-business", seq: 42, state: s })).length;
    expect(bytes).toBeLessThan(3000);
  });

  it("supports multiple distinct city maps and deterministic seeded shuffled boards", () => {
    const metro = getBoardTiles("metropolis");
    const tokyo = getBoardTiles("neotokyo");
    const bay = getBoardTiles("sovereign");
    expect(metro).toHaveLength(24);
    expect(tokyo).toHaveLength(24);
    expect(bay).toHaveLength(24);

    // Every map keeps distinct city flavor and identical fair 24-tile economic tiers
    expect(tokyo[23].name).toBe("IMPERIAL CROWN");
    expect(bay[23].name).toBe("SOVEREIGN SPIRE");
    expect(tokyo[23].price).toBe(metro[23].price);
    expect(bay[10].rents).toEqual(metro[10].rents);
    expect(Object.keys(METRO_BOARD_META)).toEqual(["metropolis", "neotokyo", "sovereign", "shuffled"]);

    // Seeded shuffle is deterministic across peers and distinct across seeds
    const shufA = getBoardTiles("shuffled", "SEED-ALPHA");
    const shufA2 = getBoardTiles("shuffled", "SEED-ALPHA");
    expect(shufA.map((t) => t.name)).toEqual(shufA2.map((t) => t.name));

    const rng = mulberry32(hashSeed("SHUF-PLAY"));
    const shufState = createInitialMetroState(3, "classic", rng, "shuffled", "ROOM-999").snapshot;
    expect(shufState.boardId).toBe("shuffled");
    expect(shufState.boardSeed).toBe("ROOM-999");
  });

  it("builds evenly across monopolies and auto-liquidates payable debts cleanly", () => {
    const rng = mulberry32(hashSeed("EVEN-LIQ"));
    let s = createInitialMetroState(2, "classic", rng).snapshot;
    s.players[0].cash = 500;
    s.owners[1] = 0;
    s.owners[2] = 0;

    // Even build alternates tiles 1 and 2 automatically
    const t1 = pickNextEvenBuildTile(s, 0, "copper");
    expect(t1).toBe(1);
    s = applyBuildHouse(s, 0, t1!, labelSeat)!.snapshot;
    const t2 = pickNextEvenBuildTile(s, 0, "copper");
    expect(t2).toBe(2);
    s = applyBuildHouse(s, 0, t2!, labelSeat)!.snapshot;
    expect(s.houses[1]).toBe(1);
    expect(s.houses[2]).toBe(1);

    // Trigger payable $65 debt when cash is low ($10) -> Auto-liquidate raises cash via houses/deeds and settles
    s.owners[3] = 0; // CENTRAL RAIL (mortgage $80)
    s.players[0].cash = 10;
    s.phase = "DEBT_SETTLE";
    s.debt = {
      debtorIdx: 0,
      creditorIdx: 1,
      amount: 65,
      reason: "RENT",
      afterDebtMode: "end-or-doubles",
    };
    const { snapshot: settled } = applyAutoLiquidate(s, 0, labelSeat);
    expect(settled.phase).toBe("MANAGE");
    expect(settled.debt).toBeNull();
    expect(settled.players[1].cash).toBe(1200 + 65);

    // Safe house downgrade
    const sold = applySellHouse(settled, 0, 1, labelSeat);
    expect(sold).not.toBeNull();
    expect(sold!.houses[1]).toBe(0);
  });
});
