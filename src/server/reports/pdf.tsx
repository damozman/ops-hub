import "server-only";
import { Document, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { longDate, type ReportModel, type Section } from "./model";

// Lays out a ReportModel as a PDF. Built-in fonts only (no downloads, no outbound calls), no images, no tracking.
// All text is passed as plain strings; nothing in a finding or draft is interpreted as markup.

/** Before/after pairs up to this many characters per side sit side by side; longer ones are stacked. */
export const SIDE_BY_SIDE_MAX = 1200;

function styles(accent: string) {
  return StyleSheet.create({
    page: {
      paddingTop: 0,
      paddingBottom: 56,
      paddingHorizontal: 0,
      fontFamily: "Helvetica",
      fontSize: 10,
      color: "#1f2328",
    },
    band: { backgroundColor: accent, paddingVertical: 18, paddingHorizontal: 40, marginBottom: 18 },
    brand: { color: "#ffffff", fontSize: 11, fontFamily: "Helvetica-Bold", letterSpacing: 1 },
    title: { color: "#ffffff", fontSize: 20, fontFamily: "Helvetica-Bold", marginTop: 4 },
    body: { paddingHorizontal: 40 },
    meta: { flexDirection: "row", justifyContent: "space-between", marginBottom: 14 },
    metaLabel: { fontSize: 8, color: "#6b7280", textTransform: "uppercase" },
    metaValue: { fontSize: 11, marginTop: 2 },
    scoreBox: {
      borderWidth: 1,
      borderColor: accent,
      borderRadius: 4,
      padding: 10,
      alignItems: "center",
      minWidth: 110,
    },
    score: { fontSize: 26, fontFamily: "Helvetica-Bold", color: accent },
    section: { marginTop: 14 },
    heading: { fontSize: 13, fontFamily: "Helvetica-Bold", color: accent, marginBottom: 6 },
    para: { marginBottom: 5, lineHeight: 1.4 },
    bulletRow: { flexDirection: "row", marginBottom: 3 },
    bulletDot: { width: 12 },
    bulletText: { flex: 1, lineHeight: 1.35 },
    table: { borderWidth: 1, borderColor: "#d0d7de", marginTop: 4, marginBottom: 4 },
    tr: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: "#d0d7de" },
    th: { flex: 1, padding: 4, fontFamily: "Helvetica-Bold", backgroundColor: "#f6f8fa", fontSize: 9 },
    td: { flex: 1, padding: 4, fontSize: 9 },
    baRow: { flexDirection: "row", marginBottom: 8 },
    baCol: { flex: 1, borderWidth: 1, borderColor: "#d0d7de", padding: 6, marginRight: 6 },
    baLabel: { fontFamily: "Helvetica-Bold", marginBottom: 4 },
    baTag: { fontSize: 8, color: "#6b7280", textTransform: "uppercase", marginBottom: 2 },
    baStacked: { borderLeftWidth: 2, borderLeftColor: "#d0d7de", paddingLeft: 6, marginBottom: 8, lineHeight: 1.35 },
    note: { fontSize: 8.5, color: "#57606a", fontFamily: "Helvetica-Oblique", marginTop: 3, lineHeight: 1.35 },
    footer: {
      position: "absolute",
      bottom: 20,
      left: 40,
      right: 40,
      flexDirection: "row",
      justifyContent: "space-between",
      fontSize: 8,
      color: "#6b7280",
    },
  });
}

function SectionView({ s, st }: { s: Section; st: ReturnType<typeof styles> }) {
  return (
    <View style={st.section} wrap>
      <Text style={st.heading} minPresenceAhead={40}>
        {s.heading}
      </Text>
      {s.note && s.table ? <Text style={st.note}>{s.note}</Text> : null}
      {(s.paragraphs ?? []).map((p, i) => (
        <Text key={i} style={st.para}>
          {p}
        </Text>
      ))}
      {(s.bullets ?? []).map((b, i) => (
        <View key={i} style={st.bulletRow} wrap={false}>
          <Text style={st.bulletDot}>•</Text>
          <Text style={st.bulletText}>{b}</Text>
        </View>
      ))}
      {s.table && (
        <View style={st.table}>
          <View style={st.tr} wrap={false}>
            {s.table.columns.map((c, i) => (
              <Text key={i} style={st.th}>
                {c}
              </Text>
            ))}
          </View>
          {s.table.rows.map((r, i) => (
            <View key={i} style={st.tr} wrap={false}>
              {r.map((c, j) => (
                <Text key={j} style={st.td}>
                  {c}
                </Text>
              ))}
            </View>
          ))}
        </View>
      )}
      {(s.beforeAfter ?? []).map((b, i) =>
        // Short pairs sit side by side and stay together (they always fit on a page). Long ones are stacked, Before
        // then After, so the text can break across pages: a side-by-side row taller than a page is cut off, not split.
        Math.max(b.before.length, b.after.length) <= SIDE_BY_SIDE_MAX ? (
          <View key={i} wrap={false}>
            <Text style={st.baLabel}>{b.label}</Text>
            <View style={st.baRow}>
              <View style={st.baCol}>
                <Text style={st.baTag}>Before</Text>
                <Text>{b.before}</Text>
              </View>
              <View style={st.baCol}>
                <Text style={st.baTag}>After</Text>
                <Text>{b.after}</Text>
              </View>
            </View>
          </View>
        ) : (
          <View key={i}>
            <Text style={st.baLabel} minPresenceAhead={60}>
              {b.label}
            </Text>
            <Text style={st.baTag} minPresenceAhead={40}>
              Before
            </Text>
            <Text style={st.baStacked}>{b.before}</Text>
            <Text style={st.baTag} minPresenceAhead={40}>
              After
            </Text>
            <Text style={st.baStacked}>{b.after}</Text>
          </View>
        ),
      )}
      {s.note && !s.table ? <Text style={st.note}>{s.note}</Text> : null}
    </View>
  );
}

export function ReportDocument({ m }: { m: ReportModel }) {
  const st = styles(m.theme.accent);
  return (
    <Document
      title={`${m.title}: ${m.clientName}`}
      author={m.theme.brandName}
      creator={m.theme.brandName}
      producer="Ops Hub"
    >
      <Page size="LETTER" style={st.page}>
        <View style={st.band} fixed={false}>
          <Text style={st.brand}>{m.theme.brandName.toUpperCase()}</Text>
          <Text style={st.title}>{m.title}</Text>
        </View>
        <View style={st.body}>
          <View style={st.meta}>
            <View>
              <Text style={st.metaLabel}>Prepared for</Text>
              <Text style={st.metaValue}>{m.clientName}</Text>
              <Text style={[st.metaLabel, { marginTop: 8 }]}>Job</Text>
              <Text style={st.metaValue}>{m.jobTitle}</Text>
              <Text style={[st.metaLabel, { marginTop: 8 }]}>Date</Text>
              <Text style={st.metaValue}>{longDate(m.date)}</Text>
            </View>
            {m.score !== null && (
              <View style={st.scoreBox}>
                <Text style={st.metaLabel}>Score</Text>
                <Text style={st.score}>{m.score}/100</Text>
                {m.priorScore !== null && (
                  <Text style={{ fontSize: 9, marginTop: 2 }}>
                    Last month {m.priorScore}/100 ({m.score - m.priorScore >= 0 ? "+" : ""}
                    {m.score - m.priorScore})
                  </Text>
                )}
              </View>
            )}
          </View>
          {m.sections.map((s, i) => (
            <SectionView key={i} s={s} st={st} />
          ))}
        </View>
        <View style={st.footer} fixed>
          <Text>{m.theme.footer ?? m.theme.brandName}</Text>
          <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}

export async function renderReportPdf(m: ReportModel): Promise<Buffer> {
  return renderToBuffer(<ReportDocument m={m} />);
}
