import type * as d3 from "d3";

/**
 * Chart colours plus helpers for rounded bars, tidied axes and rounded tooltips,
 * shared by the report charts.
 */
export const chartColors = {
  // Values of the tokens in globals.css, which SVG attributes can't reference
  green: "#2f9e66", // positive / inflow / net worth
  blue: "#3e78d6",
  coral: "#d9473f", // negative / outflow
  axis: "#676c73",
  grid: "#e7e5df",
  zero: "#d9d6ce",
  tooltipBg: "#23262b",
  tooltipText: "#ffffff",
} as const;

type SvgGroup = d3.Selection<SVGGElement, unknown, null, undefined>;

/** Path for a rectangle with only its top two corners rounded. */
export function topRoundedRect(x: number, y: number, w: number, h: number, r: number): string {
  if (h <= 0 || w <= 0) return "";
  const radius = Math.max(0, Math.min(r, w / 2, h));
  return [
    `M${x},${y + h}`,
    `L${x},${y + radius}`,
    `Q${x},${y} ${x + radius},${y}`,
    `L${x + w - radius},${y}`,
    `Q${x + w},${y} ${x + w},${y + radius}`,
    `L${x + w},${y + h}`,
    "Z",
  ].join(" ");
}

/** Drop the heavy domain line + tick marks and use soft grey labels. */
export function tidyAxis(group: SvgGroup) {
  group.select(".domain").remove();
  group.selectAll(".tick line").remove();
  group
    .selectAll("text")
    .style("font-size", "12px")
    .style("fill", chartColors.axis)
    .style("font-family", "inherit");
}

/** Same as `tidyAxis`, but for axes whose labels are currency amounts. */
export function tidyCurrencyAxis(group: SvgGroup) {
  tidyAxis(group);
  group.selectAll("text").classed("amount", true).style("font-variant-numeric", "tabular-nums");
}

const compactCurrency = new Intl.NumberFormat("de-DE", {
  style: "currency",
  currency: "EUR",
  notation: "compact",
  maximumFractionDigits: 1,
});

/** Axis label for an amount in cents, short enough for the margin */
export const currencyTick = (cents: d3.NumberValue) =>
  compactCurrency.format(cents.valueOf() / 100);

/** Axis label for a month */
export const monthTick = (date: Date | d3.NumberValue) =>
  (date instanceof Date ? date : new Date(date.valueOf())).toLocaleDateString("de-DE", {
    month: "short",
  });

/** A rounded dark tooltip with a little pointer, sized to its label. */
export function drawTooltip(svg: SvgGroup, x: number, y: number, label: string) {
  const tooltip = svg
    .append("g")
    .attr("class", "tooltip")
    .attr("transform", `translate(${x},${y})`)
    .style("pointer-events", "none");

  const text = tooltip
    .append("text")
    .attr("class", "amount")
    .attr("text-anchor", "middle")
    .attr("y", -16)
    .attr("fill", chartColors.tooltipText)
    .style("font-size", "12px")
    .style("font-weight", "600")
    .style("font-variant-numeric", "tabular-nums")
    .text(label);

  const textWidth = (text.node() as SVGTextElement).getBBox().width;
  const w = textWidth + 20;
  const h = 24;

  tooltip
    .insert("path", "text")
    .attr("d", `M${-5},${-8} L0,${-2} L5,${-8} Z`)
    .attr("fill", chartColors.tooltipBg);

  tooltip
    .insert("rect", "text")
    .attr("x", -w / 2)
    .attr("y", -8 - h)
    .attr("width", w)
    .attr("height", h)
    .attr("rx", 7)
    .attr("fill", chartColors.tooltipBg);
}
