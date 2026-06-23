import assert from "node:assert/strict";
import test from "node:test";
import { calculatePartialSell } from "./positionMath";

test("own 50, sell 10, remain 40", () => assert.deepEqual(calculatePartialSell(50, 10), { executedSellQuantity: 10, remainingQuantity: 40 }));
test("own 50, sell 25, remain 25", () => assert.deepEqual(calculatePartialSell(50, 25), { executedSellQuantity: 25, remainingQuantity: 25 }));
test("own 50, sell 50, position closes", () => assert.deepEqual(calculatePartialSell(50, 50), { executedSellQuantity: 50, remainingQuantity: 0 }));
test("own 50, sell 60, validation error", () => assert.throws(() => calculatePartialSell(50, 60), /only 50 owned/));
