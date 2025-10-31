#!/usr/bin/env node

import { createHash } from "crypto";

const WIDTH = 64;
const HEIGHT = 64;
const CHANGE_COUNT = 0n;
const COLOR = [0, 0, 0, 0];

function hashLeaf(x, y, color, changeCount) {
	const xBuf = Buffer.allocUnsafe(4);
	xBuf.writeUInt32LE(x);
	const yBuf = Buffer.allocUnsafe(4);
	yBuf.writeUInt32LE(y);
	const changeBuf = Buffer.allocUnsafe(8);
	changeBuf.writeBigUInt64LE(changeCount);

	const hasher = createHash("sha256");
	hasher.update(xBuf);
	hasher.update(yBuf);
	hasher.update(changeBuf);
	hasher.update(Buffer.from(color));
	return hasher.digest();
}

function hashInternal(left, right) {
	const hasher = createHash("sha256");
	hasher.update(left);
	hasher.update(right);
	return hasher.digest();
}

function buildLeaves(width, height) {
	const leaves = [];
	for (let y = 0; y < height; y += 1) {
		for (let x = 0; x < width; x += 1) {
			leaves.push(hashLeaf(x, y, COLOR, CHANGE_COUNT));
		}
	}
	return leaves;
}

function buildTree(leaves) {
	let level = leaves.slice();
	const levels = [level];
	while (level.length > 1) {
		const next = [];
		for (let i = 0; i < level.length; i += 2) {
			const left = level[i];
			const right = level[i + 1];
			if (!right) {
				throw new Error("Leaf count must be a power of two");
			}
			next.push(hashInternal(left, right));
		}
		level = next;
		levels.push(level);
	}
	return { root: level[0], levels };
}

function main() {
	const leaves = buildLeaves(WIDTH, HEIGHT);
	const { root, levels } = buildTree(leaves);
	const depth = levels.length - 1;
	console.log(JSON.stringify({
		width: WIDTH,
		height: HEIGHT,
		leafCount: leaves.length,
		depth,
		rootHex: root.toString("hex"),
	}, null, 2));
}

main();
