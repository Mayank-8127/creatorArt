const PRICE_STEP_CHANGE_COUNT = 100_000;
const MIN_PRICE_LAMPORTS = BigInt(10_000_000);
const MAX_PRICE_LAMPORTS = BigInt(100_000_000);
const TREASURY_BPS = BigInt(2_000);
const BPS_DENOMINATOR = BigInt(10_000);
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

export function computeTotalPriceBig(startChange: bigint, pixelCount: number): bigint {
  let total = BigInt(0);
  for (let i = 0; i < pixelCount; i += 1) {
    total += pricePerChangeBig(startChange + BigInt(i));
  }
  return total;
}

export function splitPayment(total: bigint): { treasury: bigint; influencer: bigint } {
  const treasury = (total * TREASURY_BPS) / BPS_DENOMINATOR;
  const influencer = total - treasury;
  return { treasury, influencer };
}
