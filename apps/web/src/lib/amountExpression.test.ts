import { describe, expect, it } from "vitest";
import { evaluateAmount } from "./amountExpression";

describe("evaluateAmount", () => {
  it.each([
    ["12,50", 1250],
    ["12", 1200],
    [",5", 50],
    ["1.234,56", 123456],
    ["1.234", 123400],
    ["12.5", 1250],
    ["12,50 €", 1250],
    ["-20", -2000],
    ["12,50+3", 1550],
    ["10-25", -1500],
    ["3*4,20", 1260],
    ["3x4,20", 1260],
    ["(10+5)/3", 500],
    ["10/3", 333],
    ["0,1+0,2", 30],
    ["-(5+5)", -1000],
    ["2+3*4", 1400],
  ])("%s is %i cents", (input, cents) => {
    expect(evaluateAmount(input)).toBe(cents);
  });

  it.each(["", "  ", "abc", "1+", "(1", "1)", "5/0", "1.2.3", "12.34,5", "1,2,3"])(
    "rejects %j",
    (input) => {
      expect(evaluateAmount(input)).toBeNull();
    }
  );
});
