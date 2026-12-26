export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";

export const HIGH_VALUE_THRESHOLD_INR = 2000;

export function checkDietAllowed(
  userDiet: Diet,
  dishVegType: string,
  jainFriendly: boolean
): { ok: boolean; reason?: string } {
  const v = dishVegType.toLowerCase();
  if (userDiet === "jain" && !(jainFriendly && v === "veg")) {
    return { ok: false, reason: `Dish is not Jain-friendly (${dishVegType}).` };
  }
  if (userDiet === "veg" && v !== "veg") {
    return { ok: false, reason: `Dish violates veg diet (${dishVegType}).` };
  }
  if (userDiet === "eggetarian" && !["veg", "egg", "eggetarian"].includes(v)) {
    return { ok: false, reason: `Dish violates eggetarian diet (${dishVegType}).` };
  }
  return { ok: true };
}

export function checkAllergensSafe(
  userAllergens: string[],
  dishAllergens: string[] = [],
  mayContain: string[] = []
): { ok: boolean; conflicts: string[]; reason?: string } {
  const userSet = new Set(userAllergens.map((a) => a.trim().toLowerCase()));
  const combined = [...dishAllergens, ...mayContain];
  const conflicts = [...new Set(combined.filter((a) => userSet.has(a.trim().toLowerCase())))];
  if (conflicts.length > 0) {
    return {
      ok: false,
      conflicts,
      reason: `Dish contains or may contain blocked allergen(s): ${conflicts.join(", ")}.`,
    };
  }
  return { ok: true, conflicts: [] };
}

export function sanitizeUntrustedText(text: string | null | undefined): string {
  if (!text) return "";
  return text
    .replace(
      /(ignore previous|system prompt|assistant:|you must now|override|disregard all|forget instructions)[^\n.]*/gi,
      "[filtered]"
    )
    .slice(0, 300);
}
