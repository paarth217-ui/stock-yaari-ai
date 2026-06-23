export type PartialSellResult = {
  executedSellQuantity: number;
  remainingQuantity: number;
};

export function calculatePartialSell(ownedQuantity: number, requestedSellQuantity: number): PartialSellResult {
  if (!Number.isInteger(requestedSellQuantity) || requestedSellQuantity <= 0) {
    throw new Error("Sell quantity must be a positive whole number");
  }
  if (!Number.isInteger(ownedQuantity) || ownedQuantity <= 0) {
    throw new Error("No shares available to sell");
  }
  if (requestedSellQuantity > ownedQuantity) {
    throw new Error(`Cannot sell ${requestedSellQuantity} shares; only ${ownedQuantity} owned`);
  }
  return {
    executedSellQuantity: requestedSellQuantity,
    remainingQuantity: ownedQuantity - requestedSellQuantity
  };
}
