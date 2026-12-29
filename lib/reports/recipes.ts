import type { Dataset } from './dataset';
import type { Fact } from './context';

/** Food cost per single menu item from its recipe and the current inventory cost per unit. */
export function recipeCostByItem(dataset: Dataset): Map<string, number> {
  const cost = new Map<string, number>();
  if (!dataset.capabilities.recipes) return cost;
  const inv = new Map(dataset.inventory.map((i) => [i.id, i]));
  for (const r of dataset.recipes) {
    const item = inv.get(r.inventory_item_id);
    if (!item) continue;
    cost.set(r.menu_item_id, (cost.get(r.menu_item_id) ?? 0) + r.quantity * item.cost_per_unit);
  }
  return cost;
}

/** Recipe cost of the items on a set of paid facts (theoretical food cost). */
export function theoreticalFoodCost(facts: Fact[], dataset: Dataset): number {
  const costs = recipeCostByItem(dataset);
  let total = 0;
  for (const f of facts) {
    if (!f.paid) continue;
    for (const it of f.items) {
      if (!it.menu_item_id) continue;
      const unitCost = costs.get(it.menu_item_id);
      if (unitCost === undefined) continue;
      total += unitCost * it.qty;
    }
  }
  return total;
}

/** Recipe cost keyed per order item id, for item-level margin analysis. */
export function itemRecipeCostMap(dataset: Dataset) {
  return recipeCostByItem(dataset);
}
