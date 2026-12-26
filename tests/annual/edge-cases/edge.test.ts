/**
 * @file Replay selected variations of a base practice and compare each stage against
 * its matching journal. See docs/tax-year-testing.md.
 */

import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { finance } from "../../../src/lib/ledger-validation";
import { taxOverview } from "../../../src/lib/tax-overview";
import type { WorkspaceBackup } from "../../../src/lib/workspace-backup";
import { yearChecks } from "../checks";
import { runScenario } from "../run-scenario";
import { execute } from "./actions";
import { loadEdges, selectEdges, type Edge } from "./suite";
import { adjustedChecks, verify } from "./verify";

async function runEdge(t: TestContext, edge: Edge, restore: boolean) {
  const { item, journal, changes } = edge;
  const { scenario } = item;
  const checks = journal.december ? adjustedChecks(item, journal.december).checks : yearChecks(item);
  const review = scenario.activities.at(-1)!;
  const earlier: Array<() => Promise<WorkspaceBackup>> = [];
  function close(data: WorkspaceBackup, month: number) {
    if (journal.loss && month < Number(journal.loss.from)) {
      const empty = taxOverview(finance(data), "", scenario.year);
      assert.equal(empty.income.totals, null);
      assert.equal(empty.annual, null);
      assert.equal(empty.period, null);
      assert.equal(data.transactions?.length ?? 0, 0);
      assert.equal(data.invoices.length, 0);
      return;
    }
    if (month === 12 && journal.december) return verify(data, item, journal.december);
    checks.checkMonth(data, month, journal.december?.absent);
    if (month === 12) {
      checks.checkYear(data);
      for (const [number, amounts] of Object.entries(journal.lines)) {
        const invoice = data.invoices.find((i) => i.issued?.number === number);
        assert.deepEqual(invoice?.lines.map((l) => l.amountMinor), amounts, number);
      }
    }
  }

  const book = await runScenario({ ...scenario, activities: scenario.activities.slice(0, -1) }, {
    advance: (utc) => t.mock.timers.setTime(utc),
    keepBackup: (reopen) => earlier.push(reopen),
    closeMonth: close,
  }, restore);
  const originals = book.data.invoices.map((bill) => ({ id: bill.id, issued: JSON.stringify(bill.issued),
    lines: JSON.stringify(bill.lines) }));
  function checkpoint(label: string) {
    for (const original of originals) {
      const current = book.data.invoices.find((bill) => bill.id === original.id);
      assert.ok(current && JSON.stringify(current.issued) === original.issued &&
        JSON.stringify(current.lines) === original.lines, label + " changed an issued invoice");
    }
    verify(book.data, item, journal.checks[label]);
  }
  for (const stage of changes.stages) {
    const expected = journal.checks[stage.check];
    t.mock.timers.setTime(stage.at);
    const skipped = [];
    for (const [i, action] of stage.actions.entries()) {
      const run = () => execute(book, scenario.business.bankAccount, action);
      if (expected.rejected && i === stage.actions.length - 1) {
        const before = book.data;
        await assert.rejects(run, { message: expected.rejected }, stage.check);
        assert.ok(book.data === before, "A rejected operation replaced the books");
      } else {
        const count = await run();
        if (count !== undefined) skipped.push(count);
      }
    }
    assert.deepEqual(skipped, expected.skipped, stage.check);
    checkpoint(stage.check);
    await book.restore();
    checkpoint(stage.check);
  }
  t.mock.timers.setTime(review.at);
  const last = changes.stages.at(-1);
  if (last) checkpoint(last.check);
  else close(book.data, 12);
  if (restore) {
    // Reopen both historical backups in isolation, even after later corrections.
    close(await earlier[0](), 6);
    close(await earlier[1](), 12);
  }
}

const edges = loadEdges();
for (const edge of selectEdges(edges, process.argv.slice(2))) {
  test([edge.item.expected.profile, edge.item.expected.year, edge.name].join(" "), async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    if (!edge.changes.stages.length) await runEdge(t, edge, false);
    await runEdge(t, edge, true);
  });
}
