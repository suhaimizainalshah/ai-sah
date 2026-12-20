// AI Sah — demo fixtures. In demo mode the page grades against these
// bundled source texts instead of fetching live pages, so the demo works
// offline and never pretends to have checked the real web. The grading
// code is the same grade.js the Worker runs.
window.AISAH_DEMO = {
  sampleAnswer:
    "The EU AI Act entered into force on 1 August 2024 [1]. " +
    "Most obligations for high-risk AI systems apply from 2 August 2026 [2]. " +
    "Maximum fines reach 35 million euro or 7 percent of worldwide annual turnover [1]. " +
    "AI tutors raise maths scores by 40 percent in primary schools. " +
    "The Act bans all facial recognition in schools from 2025 [3].",
  sources: {
    "https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=OJ:L_202401689": {
      status: "live",
      text:
        "The EU AI Act entered into force on 1 August 2024. Most obligations for high-risk AI systems apply from 2 August 2026. " +
        "Providers of general-purpose AI models must publish a summary of training content. The regulation sets maximum fines of " +
        "35 million euro or 7 percent of worldwide annual turnover for prohibited practices. Transparency duties require providers " +
        "to label AI-generated content in a machine-readable format.",
    },
    "https://example-blog.com/ai-act-explainer": {
      status: "live",
      text:
        "Europe is moving fast on AI rules. The new law phases in over several years, with the toughest duties landing around 2026. " +
        "Companies selling AI into Europe should start mapping their systems now, and fines for the worst breaches are described as steep.",
    },
    "https://paywalled.example.com/ai-act-analysis": { status: "blocked", text: "" },
  },
  citationMap: {
    1: "https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=OJ:L_202401689",
    2: "https://example-blog.com/ai-act-explainer",
    3: "https://paywalled.example.com/ai-act-analysis",
  },
};
