import { createHash } from "crypto";

const DEFAULT_SIDE = 64;
const DEFAULT_DEPTH = 12;
const LEAF_COUNT = 2 ** DEFAULT_DEPTH;

function hashLeaf(x, y) {
  const xBuf = Buffer.alloc(4);
  xBuf.writeUInt32LE(x);
  const yBuf = Buffer.alloc(4);
  yBuf.writeUInt32LE(y);
  const changeBuf = Buffer.alloc(8);
  changeBuf.writeBigUInt64LE(0n);
  const color = Buffer.from([0, 0, 0, 0]);

  const hasher = createHash("sha256");
  hasher.update(xBuf);
  hasher.update(yBuf);
  hasher.update(changeBuf);
  hasher.update(color);
  return hasher.digest();
}

function hashInternal(left, right) {
  const hasher = createHash("sha256");
  hasher.update(left);
  hasher.update(right);
  return hasher.digest();
}

function buildLeaves() {
  const leaves = new Array(LEAF_COUNT);
  for (let index = 0; index < LEAF_COUNT; index += 1) {
    const x = index % DEFAULT_SIDE;
    const y = Math.floor(index / DEFAULT_SIDE);
    leaves[index] = hashLeaf(x, y);
  }
  return leaves;
}

function computeRoot() {
  let level = buildLeaves();
  let depth = 0;
  while (level.length > 1) {
    if (level.length % 2 !== 0) {
      throw new Error(`level ${depth} has non-even node count ${level.length}`);
    }
    const next = new Array(level.length / 2);
    for (let i = 0; i < level.length; i += 2) {
      next[i / 2] = hashInternal(level[i], level[i + 1]);
    }
    level = next;
    depth += 1;
  }
  if (depth !== DEFAULT_DEPTH) {
    throw new Error(`expected depth ${DEFAULT_DEPTH}, got ${depth}`);
  }
  return level[0];
}

const root = computeRoot();
console.log(`Blank canvas root (side=${DEFAULT_SIDE}, depth=${DEFAULT_DEPTH}): ${root.toString("hex")}`);
