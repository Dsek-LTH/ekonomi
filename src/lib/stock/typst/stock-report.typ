// The stock report: per product, what a stock held, what happened to it and
// what is left, over a period.
//
// Everything it says arrives through `sys.inputs`, built by
// lib/stock/report-document.ts. The look follows the intäktsräkning
// (lib/income/typst/intakt.typ). Landscape, since six figure columns and a
// product's name do not fit side by side on a standing page.

#let data = json(bytes(sys.inputs.at("data")))

#let label-size = 8.5pt
#let table-size = 9.5pt

#let muted = luma(92)
#let ink = luma(58)
#let rule-strong = 0.8pt + luma(45)
#let rule-hair = 0.5pt + luma(170)
#let group-fill = luma(244)

#set text(
  font: ("Inter", "Inter Display", "SF Pro Text", "Segoe UI", "Libertinus Serif"),
  size: 10.5pt,
  lang: "sv",
)

#set page(
  paper: "a4",
  flipped: true,
  margin: (x: 0.6in, y: 0.7in),
  footer: context {
    if counter(page).final().first() > 1 {
      set text(size: label-size, fill: muted)
      align(center)[#counter(page).display("1 / 1", both: true)]
    }
  },
)

#let figures(body) = text(number-width: "tabular", body)
#let caps(body) = text(size: label-size, tracking: 0.6pt, weight: "bold", upper(body))
#let field(label, value) = block(breakable: false)[
  #caps(label) \
  #text(fill: ink, value)
]

#grid(
  columns: (auto, 1fr, auto),
  column-gutter: 14pt,
  align: (left + top, left + top, right + top),
  image("/public/symbol_rosa.svg", width: 0.55in),
  stack(
    spacing: 7pt,
    text(size: label-size, tracking: 1pt, weight: "bold", fill: muted, upper("D-sektionen inom TLTH")),
    text(size: 22pt, weight: "bold", tracking: -0.4pt, data.title),
    text(size: 15pt, fill: ink, data.stock),
  ),
  field("Skapad", data.created),
)

#v(8pt)
#line(length: 100%, stroke: rule-strong)
#v(8pt)

#grid(
  columns: (1fr, 1fr, 1fr),
  column-gutter: 16pt,
  row-gutter: 12pt,
  field("Period", data.period),
  field("Visar", data.unit),
  ..data.filters.map(f => field(f.label, f.value)),
)

#v(10pt)

#let n = data.columns.len()
#set text(size: table-size)
#table(
  columns: (1fr, ..range(n).map(_ => 84pt)),
  align: (col, _) => if col == 0 { left + horizon } else { right + horizon },
  stroke: none,
  inset: (x: 6pt, y: 4.5pt),
  table.header(
    table.hline(stroke: rule-strong),
    caps("Produkt"),
    ..data.columns.map(c => text(size: 7.5pt, weight: "bold", c)),
    table.hline(stroke: rule-hair),
  ),
  ..data.groups
    .map(g => (
      table.cell(fill: group-fill, text(weight: "semibold", g.name)),
      ..g.figures.map(f => table.cell(fill: group-fill, figures(text(weight: "semibold", f)))),
      ..g
        .products
        .map(p => (
          table.cell(inset: (left: 16pt, rest: 4.5pt), text(fill: ink, p.name)),
          ..p.figures.map(f => figures(text(fill: ink, f))),
        ))
        .flatten(),
    ))
    .flatten(),
  table.hline(stroke: rule-strong),
  text(weight: "bold")[Totalt],
  ..data.total.map(f => figures(text(weight: "bold", f))),
)
