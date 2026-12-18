import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  EnergyCustomGraphCalculationConfig,
  EnergyCustomGraphCalculationTerm,
  EnergyCustomGraphCardConfig,
} from "../src/types";

if (typeof customElements === "undefined") {
  Object.defineProperty(globalThis, "customElements", {
    value: { define() {}, get() {} },
    configurable: true,
  });
}

interface EditorState {
  _config: EnergyCustomGraphCardConfig;
  _expandedTermKeys: Set<string>;
  _removeCalculationTerm(seriesIndex: number, termPath: number[]): void;
  _moveCalculationTerm(seriesIndex: number, groupPath: number[], oldIndex: number, newIndex: number): void;
}

const stat = (statistic_id: string): EnergyCustomGraphCalculationTerm => ({
  statistic_id,
  operation: "add",
});

const createEditor = async (
  calculation: EnergyCustomGraphCalculationConfig,
  expanded: string[] = []
): Promise<EditorState> => {
  const { EnergyCustomGraphCardEditor } = await import("../src/energy-custom-graph-card-editor");
  const editor = new EnergyCustomGraphCardEditor() as unknown as EditorState;
  editor._config = {
    type: "custom:energy-custom-graph-card",
    series: [{ id: "main", source: "calculation", calculation }],
  };
  editor._expandedTermKeys = new Set(expanded);
  (editor as unknown as { _updateConfig: (key: string, value: unknown) => void })._updateConfig = (key, value) => {
    editor._config = { ...editor._config, [key]: value } as EnergyCustomGraphCardConfig;
  };
  return editor;
};

const groupTermIds = (editor: EditorState, groupIndex: number): Array<string | undefined> =>
  (editor._config.series[0].calculation!.terms[groupIndex].calculation!.terms).map((term) => term.statistic_id);

const nestedCalculation = (): EnergyCustomGraphCalculationConfig => ({
  terms: [
    stat("sensor.a"),
    {
      operation: "divide",
      calculation: {
        terms: [stat("sensor.b"), stat("sensor.c"), stat("sensor.d")],
      },
    },
  ],
});

test("removing a nested term keeps siblings and shifts their expanded state", async () => {
  const editor = await createEditor(nestedCalculation(), ["0-1", "0-1.0", "0-1.1", "0-1.2"]);
  editor._removeCalculationTerm(0, [1, 1]);
  assert.deepEqual(groupTermIds(editor, 1), ["sensor.b", "sensor.d"]);
  assert.deepEqual(
    [...editor._expandedTermKeys].sort(),
    ["0-1", "0-1.0", "0-1.1"]
  );
});

test("removing a nested term does not touch top-level terms", async () => {
  const editor = await createEditor(nestedCalculation());
  editor._removeCalculationTerm(0, [1, 0]);
  assert.equal(editor._config.series[0].calculation!.terms.length, 2);
  assert.equal(editor._config.series[0].calculation!.terms[0].statistic_id, "sensor.a");
  assert.deepEqual(groupTermIds(editor, 1), ["sensor.c", "sensor.d"]);
});

test("moving a nested term reorders only its group and remaps its expanded key", async () => {
  const editor = await createEditor(nestedCalculation(), ["0-0", "0-1.0"]);
  editor._moveCalculationTerm(0, [1], 0, 2);
  assert.deepEqual(groupTermIds(editor, 1), ["sensor.c", "sensor.d", "sensor.b"]);
  assert.equal(editor._config.series[0].calculation!.terms[0].statistic_id, "sensor.a");
  assert.deepEqual([...editor._expandedTermKeys].sort(), ["0-0", "0-1.2"]);
});

test("moving a top-level term keeps nested groups intact", async () => {
  const editor = await createEditor(nestedCalculation());
  editor._moveCalculationTerm(0, [], 0, 1);
  assert.equal(editor._config.series[0].calculation!.terms[0].operation, "divide");
  assert.deepEqual(groupTermIds(editor, 0), ["sensor.b", "sensor.c", "sensor.d"]);
});
