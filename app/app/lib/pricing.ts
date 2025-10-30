import { BPS_DENOMINATOR, MAX_PRICE_LAMPORTS, MIN_PRICE_LAMPORTS, PRICE_STEP_CHANGE_COUNT, TREASURY_BPS } from "./constants";

const PRICE_STEP_CHANGE_COUNT_BIGINT = BigInt(PRICE_STEP_CHANGE_COUNT);
const MAX_TIER = BigInt(9);

export function pricePerChange(changeIndex: number): bigint {
  const tier = Math.min(Math.floor(changeIndex / PRICE_STEP_CHANGE_COUNT), 9);
  const tierFactor = BigInt(tier + 1);
  const price = MIN_PRICE_LAMPORTS * tierFactor;
  return price > MAX_PRICE_LAMPORTS ? MAX_PRICE_LAMPORTS : price;
}

export function pricePerChangeBig(changeIndex: bigint): bigint {
  const tier = changeIndex / PRICE_STEP_CHANGE_COUNT_BIGINT;
  const cappedTier = tier > MAX_TIER ? MAX_TIER : tier;
  const price = MIN_PRICE_LAMPORTS * (cappedTier + BigInt(1));
  return price > MAX_PRICE_LAMPORTS ? MAX_PRICE_LAMPORTS : price;
}

export function computeTotalPrice(startChange: number, pixelCount: number): bigint {
  let total = BigInt(0);
  for (let i = 0; i < pixelCount; i += 1) {
    total += pricePerChange(startChange + i);
  }
  return total;
}

export function splitPayment(total: bigint): { treasury: bigint; influencer: bigint } {
  const treasury = (total * TREASURY_BPS) / BPS_DENOMINATOR;
  const influencer = total - treasury;
  return { treasury, influencer };
}
