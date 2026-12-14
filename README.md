# Auro planning prototype

Yarn dyeing vessel planner plus the Stage 1 and Stage 3 reverse schedule for Vardhman Auro.

**Plan order** on Weaving takes the customer date, K5 lead time, loom rate, grey-yarn stock, loom grid, and reed stock, then writes the dyed-yarn date onto the Stage 2 lines.

**Live demo:** https://ascentialabs.github.io/AuroDyeingPrototype/

**Flow:** New Line → Auto-Plan Vessels → clubbing / vessels / capacity → Summary 1.

## Open locally

```bash
python3 -m http.server 8765
# http://localhost:8765
```

Or open `index.html`.

## Use

1. **Load Example2 Demo** or **Load Multi-Creel Example** (or New Line) to get dyeing lines.
2. Edit norms/cones on the line table; edit Masters as needed.
3. **Auto-Plan Vessels** — pack lines into vessels and assign capacities.
4. Inspect clubbing, vessel fill, capacity heat map; **Copy Vessel Plan**.

Multi-creel orders (No. of Creels > 1) keep each warp creel whole, club whole creels into a lot, and pick the fewest lots that still fill a Master1 vessel to at least 90%. The CLC 10-creel workbook is the check for that rule. Its DK NAVY row tags vessel 200 for 221 packages; that vessel cannot hold the lot, so the plan uses V117 × 2 lots.

Editable Master1/2/3 persist in `localStorage`. Verify example2 under Settings.

No CSV ingest in the UI — lines and masters are form/table driven.
