import { internalMutation } from "./_generated/server";
import { activeFieldDefs, derivedFields } from "./lib/leads";

/**
 * One-off: turn the Source field from a dropdown into plain text.
 * Each lead's stored option value (e.g. "cold_email") becomes its label ("Cold email").
 * Safe to run more than once. Run with: npx convex run migrations:sourceToText
 */
export const sourceToText = internalMutation({
  args: {},
  handler: async (ctx) => {
    const def = (await ctx.db.query("fieldDefinitions").collect()).find((d) => d.key === "source");
    if (!def) return "No Source field";
    const labelOf = new Map((def.options ?? []).map((o) => [o.value, o.label]));
    if (def.type !== "text") await ctx.db.patch(def._id, { type: "text", options: undefined });

    const defs = await activeFieldDefs(ctx);
    let changed = 0;
    for await (const lead of ctx.db.query("leads")) {
      const raw = lead.fields.source;
      if (raw === undefined || raw === null) continue;
      const text = Array.isArray(raw) ? raw.map((v) => labelOf.get(String(v)) ?? String(v)).join(", ") : (labelOf.get(String(raw)) ?? String(raw));
      if (text === raw) continue; // already plain text
      const fields = { ...lead.fields, source: text };
      await ctx.db.patch(lead._id, { fields, ...derivedFields(defs, fields) });
      changed++;
    }
    return `Source is now a text field; ${changed} lead(s) updated`;
  },
});
