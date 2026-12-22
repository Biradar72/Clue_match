export default function HomePage() {
  return (
    <main style={{ maxWidth: 720, margin: "0 auto" }}>
      <h1>ClueMatch</h1>
      <p>
        Security-first, storage-optimized business matching and enrichment
        platform.
      </p>
      <ul>
        <li>Row Level Security (RLS) enforced on all organization tables</li>
        <li>SHA-256 upload deduplication &amp; magic-byte validation</li>
        <li>Spreadsheet formula-injection sanitization</li>
        <li>Idempotent enrichment via Supabase Edge Functions</li>
      </ul>
    </main>
  );
}
