import { ConvexError, v } from "convex/values";
import { mutation } from "./_generated/server";
import { requireAdmin } from "./lib/auth";
import { activeFieldDefs, derivedFields, insertLeads, logActivity, type NewLead } from "./lib/leads";
import { coerceFieldValue, slugify } from "./lib/shared";

const OPTION_COLORS = ["#3B82F6", "#16A34A", "#8B5CF6", "#F59E0B", "#E11D48", "#0891B2", "#4F46E5", "#A1A1AA"];
const MAX_NEW_OPTIONS = 50;

// DECISION: import is admin-only (it's a team-setup task); everyone can export.

/**
 * Import one batch (≤ 200 rows). The client sends rows already mapped to
 * field keys. Each batch is its own transaction, so later batches see the
 * leads inserted by earlier ones (duplicates inside a file are caught too).
 */
export const importBatch = mutation({
  args: {
    rows: v.array(v.object({ rowNumber: v.number(), fields: v.record(v.string(), v.any()) })),
    statusId: v.id("statuses"),
    assignTo: v.optional(v.id("users")),
    skipDuplicates: v.boolean(),
  },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    if (args.rows.length > 200) throw new ConvexError("Batch too large");
    const status = await ctx.db.get(args.statusId);
    if (!status) throw new ConvexError("Status not found");
    if (status.kind === "won") throw new ConvexError("Imported leads can't start as Won");
    if (args.assignTo) {
      const u = await ctx.db.get(args.assignTo);
      if (!u || !u.active) throw new ConvexError("Pick an active member");
    }
    const defs = await activeFieldDefs(ctx);

    // Values a select field doesn't know yet become new options, so a "Source"
    // column full of e.g. "Instagram" imports instead of failing every row.
    // DECISION: capped per field per batch so a mis-mapped free-text column can't flood the options.
    for (const d of defs) {
      if (d.type !== "single_select" && d.type !== "multi_select") continue;
      const options = [...(d.options ?? [])];
      const known = (s: string) => options.some((o) => o.value === s || o.label.toLowerCase() === s.toLowerCase());
      const fresh = new Map<string, string>();
      for (const row of args.rows) {
        const raw = row.fields[d.key];
        if (raw === undefined || raw === null || raw === "") continue;
        const parts = d.type === "multi_select" ? (Array.isArray(raw) ? raw.map(String) : String(raw).split(/[,;]/)) : [String(raw)];
        for (const p of parts.map((x) => x.trim()).filter(Boolean)) {
          if (!known(p) && p.length <= 60 && !fresh.has(p.toLowerCase())) fresh.set(p.toLowerCase(), p);
        }
      }
      if (!fresh.size || fresh.size > MAX_NEW_OPTIONS) continue;
      for (const label of fresh.values()) {
        let value = slugify(label) || `option_${options.length + 1}`;
        for (let i = 2; options.some((o) => o.value === value); i++) value = `${slugify(label) || "option"}_${i}`;
        options.push({ value, label, color: OPTION_COLORS[options.length % OPTION_COLORS.length] });
      }
      await ctx.db.patch(d._id, { options });
      d.options = options;
    }
    const errors: { rowNumber: number; message: string }[] = [];
    let skipped = 0;
    const toInsert: NewLead[] = [];
    const seenEmail = new Set<string>();
    const seenPhone = new Set<string>();
    const now = Date.now();

    for (const row of args.rows) {
      const values: Record<string, unknown> = {};
      try {
        for (const d of defs) {
          const val = coerceFieldValue(d, row.fields[d.key]);
          if (val !== undefined) values[d.key] = val;
        }
      } catch (e) {
        errors.push({ rowNumber: row.rowNumber, message: (e as Error).message });
        continue;
      }
      if (args.skipDuplicates) {
        const { emailKey, phoneKey } = derivedFields(defs, values);
        let dup = (emailKey && seenEmail.has(emailKey)) || (phoneKey && seenPhone.has(phoneKey));
        if (!dup && emailKey) dup = !!(await ctx.db.query("leads").withIndex("by_emailKey", (q) => q.eq("emailKey", emailKey)).first());
        if (!dup && phoneKey) dup = !!(await ctx.db.query("leads").withIndex("by_phoneKey", (q) => q.eq("phoneKey", phoneKey)).first());
        if (dup) {
          skipped++;
          continue;
        }
        if (emailKey) seenEmail.add(emailKey);
        if (phoneKey) seenPhone.add(phoneKey);
      }
      toInsert.push({ fields: values, statusId: args.statusId, assignedTo: args.assignTo, lastActivityAt: now, createdBy: admin._id, createdAt: now });
    }
    const ids = await insertLeads(ctx, defs, toInsert);
    for (const id of ids) {
      await logActivity(ctx, id, admin._id, "field", { created: true, imported: true });
      if (args.assignTo) await logActivity(ctx, id, admin._id, "assign", { from: null, to: args.assignTo });
    }
    return { imported: ids.length, skipped, errors };
  },
});
