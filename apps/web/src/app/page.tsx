export default function HomePage() {
  return (
    <main style={{ padding: "4rem 2rem", maxWidth: 720, margin: "0 auto" }}>
      <h1 style={{ fontSize: "2.5rem", margin: 0 }}>Lensight</h1>
      <p style={{ opacity: 0.7, marginTop: "0.5rem" }}>
        LLM observability platform — scaffolding only. Phase 1 PRs land the ingestion endpoint,
        worker, and SDK. Phase 2 wires auth and the trace viewer.
      </p>
      <p style={{ opacity: 0.5, marginTop: "2rem", fontSize: "0.875rem" }}>
        See <code>PROGRESS.md</code> for the current phase plan.
      </p>
    </main>
  );
}
